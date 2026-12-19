//! rhocheck: check Rholang files with rholo's own front end, and optionally run them.
//!
//!   rhocheck FILE...         parse and normalize each file
//!   rhocheck --eval FILE     also run it on a fresh in-memory rholo runtime and print what it
//!                            sent to stdout, stderr and deployId, as JSON-ish lines
//!
//! For --eval, the system names `rho:io:stdout`, `rho:io:stderr` and `rho:rchain:deployId`
//! declared on the file's first line (as js2rho emits them) are replaced by private names whose
//! messages are forwarded to public channels the harness reads after the run.
use rchain_crypto::hash::blake2b512_random::Blake2b512Random;
use rchain_models::par_ops::from_expr;
use rchain_models::sorted::SortedProc;
use rchain_models::ast::Expr;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--eval") {
        let path = args.get(1).expect("usage: rhocheck --eval FILE");
        let src = std::fs::read_to_string(path).expect("read");
        let code = std::thread::Builder::new()
            .stack_size(64 << 20)
            .spawn(move || {
                tokio::runtime::Builder::new_multi_thread()
                    .thread_stack_size(64 << 20)
                    .enable_all()
                    .build()
                    .expect("tokio runtime")
                    .block_on(eval(&src))
            })
            .expect("spawn")
            .join()
            .expect("eval thread");
        std::process::exit(code);
    }
    let mut bad = 0;
    for path in args {
        let src = std::fs::read_to_string(&path).expect("read");
        match rchain_rholang::normalizer::source_to_adt(&src) {
            Ok(_) => println!("ok   {path}"),
            Err(e) => {
                bad += 1;
                println!("FAIL {path}: {e:?}");
            }
        }
    }
    std::process::exit(if bad > 0 { 1 } else { 0 });
}

const TAPS: &[(&str, &str)] = &[
    ("stdout", "rho:io:stdout"),
    ("stderr", "rho:io:stderr"),
    ("deployId", "rho:rchain:deployId"),
];

async fn eval(src: &str) -> i32 {
    let (first, rest) = src.split_once('\n').unwrap_or((src, ""));
    let mut first = first.to_string();
    let mut taps = Vec::new();
    for (name, uri) in TAPS {
        let decl = format!("{name}(`{uri}`)");
        if first.contains(&decl) {
            first = first.replace(&decl, name);
            taps.push(*name);
        }
    }
    let forwards: String = taps
        .iter()
        .map(|n| format!("for (@x <= {n}) {{ @\"tap:{n}\"!(x) }} |\n"))
        .collect();
    let term = format!("{first}\n{forwards}{rest}");

    let rt = runtime().await;
    let rand = Blake2b512Random::from_init(&[0u8; 32]);
    let res = match rt.evaluate(&term, &rand).await {
        Ok(r) => r,
        Err(e) => {
            println!("error: {e:?}");
            return 1;
        }
    };
    if !res.errors.is_empty() {
        println!("errors: {:?}", res.errors);
    }
    for n in &taps {
        let chan = SortedProc::new(from_expr(Expr::GString(format!("tap:{n}"))));
        let data = rt.get_data_par(&chan).await.expect("get_data_par");
        for d in data {
            println!("{n}: {}", rchain_rholang::pretty_printer::PrettyPrinter::new().build_string(&d));
        }
    }
    if res.errors.is_empty() { 0 } else { 1 }
}

async fn runtime() -> rchain_rholang::runtime::RhoRuntime {
    use std::sync::Arc;
    use rchain_models::runtime::{BindPattern, ListParWithRandom, TaggedContinuation};
    use rchain_rholang::storage::RhoMatch;
    use rchain_rspace::factory::create_history_repository;
    use rchain_rspace::hot_store::InMemHotStore;
    use rchain_rspace::rspace::{JoinCleanupMode, RSpace};
    use rchain_shared::store_manager::InMemoryStoreManager;

    let manager = InMemoryStoreManager::default();
    let history = create_history_repository::<SortedProc, BindPattern, ListParWithRandom, TaggedContinuation>(
        &manager, "rspace",
    )
    .await
    .expect("history repository");
    let reader = history.get_history_reader(history.root()).await;
    let hot = Arc::new(InMemHotStore::new(reader.base()));
    let (play, _) = RSpace::create_with_replay(history.clone(), hot, Arc::new(RhoMatch));
    // rholo's default is the legacy join cleanup, which strands all but one of several peeks
    // woken by one send (rholo#765); RHOCHECK_JOIN_CLEANUP=preserve runs the corrected rule.
    let play = match std::env::var("RHOCHECK_JOIN_CLEANUP").as_deref() {
        Ok("preserve") => {
            let space = Arc::try_unwrap(play).ok().expect("the only reference to the new space");
            Arc::new(space.with_join_cleanup_mode(JoinCleanupMode::PreserveWaiting))
        }
        Ok("legacy") | Err(_) => play,
        Ok(other) => panic!("RHOCHECK_JOIN_CLEANUP: expected preserve or legacy, got {other}"),
    };
    rchain_rholang::runtime::RhoRuntime::create(play, history, SortedProc::default())
        .await
        .expect("rho runtime")
}
