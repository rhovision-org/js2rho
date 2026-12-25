//! rhocheck: check Rholang files with rholo's own front end, and optionally run them.
//!
//!   rhocheck FILE...         parse and normalize each file
//!   rhocheck --eval FILE...  also run it on a fresh in-memory rholo runtime and print what it
//!                            sent to stdout, stderr and deployId, as JSON-ish lines. Several
//!                            files are deploys that run one after the other, by one signer
//!
//! Options for --eval, given after FILE:
//!
//!   --relaxed    use rholo's relaxed scheduler. rholo uses it for off-chain (exploratory) runs
//!   --steps N    allow N reduction steps instead of the node's limit per deploy (100,000)
//!   --cost       also print the phlogiston cost
//!
//! For --eval, the system names `rho:io:stdout`, `rho:io:stderr` and `rho:rchain:deployId`
//! declared on the file's first line (as js2rho emits them) are replaced by private names whose
//! messages are forwarded to public channels the harness reads after the run. A deploy's
//! `rho:rchain:deployerId` is replaced by a string, the same for all files.
use rchain_crypto::hash::blake2b512_random::Blake2b512Random;
use rchain_models::par_ops::from_expr;
use rchain_models::sorted::SortedProc;
use rchain_models::ast::Expr;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--eval") {
        let files = args[1..].iter().take_while(|a| !a.starts_with("--")).count();
        assert!(files > 0, "usage: rhocheck --eval FILE... [--relaxed] [--steps N] [--cost]");
        let sources: Vec<String> =
            args[1..=files].iter().map(|p| std::fs::read_to_string(p).expect("read")).collect();
        let opts = Options::parse(&args[files + 1..]);
        let code = std::thread::Builder::new()
            .stack_size(64 << 20)
            .spawn(move || {
                tokio::runtime::Builder::new_multi_thread()
                    .thread_stack_size(64 << 20)
                    .enable_all()
                    .build()
                    .expect("tokio runtime")
                    .block_on(eval(&sources, &opts))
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

struct Options {
    relaxed: bool,
    steps: Option<i64>,
    cost: bool,
}

impl Options {
    fn parse(args: &[String]) -> Options {
        let mut opts = Options { relaxed: false, steps: None, cost: false };
        let mut it = args.iter();
        while let Some(arg) = it.next() {
            match arg.as_str() {
                "--relaxed" => opts.relaxed = true,
                "--cost" => opts.cost = true,
                "--steps" => {
                    opts.steps = Some(it.next().and_then(|n| n.parse().ok()).expect("--steps N"))
                }
                other => panic!("unknown option {other}"),
            }
        }
        opts
    }
}

const TAPS: &[(&str, &str)] = &[
    ("stdout", "rho:io:stdout"),
    ("stderr", "rho:io:stderr"),
    ("deployId", "rho:rchain:deployId"),
];

async fn eval(sources: &[String], opts: &Options) -> i32 {
    let rt = runtime().await;
    if opts.relaxed {
        rt.set_effect_mode(rchain_rholang::scheduler::EffectMode::Relaxed);
    }
    if let Some(steps) = opts.steps {
        rt.set_max_reduce_steps(steps);
    }
    let mut code = 0;
    let mut costs = Vec::new();
    let mut tapped = Vec::new();
    for (i, src) in sources.iter().enumerate() {
        let (term, taps) = tap(src);
        tapped.extend(taps);
        let rand = Blake2b512Random::from_init(&[i as u8; 32]);
        let res = match rt.evaluate(&term, &rand).await {
            Ok(r) => r,
            Err(e) => {
                println!("error: {e:?}");
                return 1;
            }
        };
        if !res.errors.is_empty() {
            println!("errors: {:?}", res.errors);
            code = 1;
        }
        costs.push(res.cost.value.to_string());
    }
    for (n, _) in TAPS.iter().filter(|(n, _)| tapped.contains(n)) {
        let chan = SortedProc::new(from_expr(Expr::GString(format!("tap:{n}"))));
        let data = rt.get_data_par(&chan).await.expect("get_data_par");
        for d in data {
            println!("{n}: {}", rchain_rholang::pretty_printer::PrettyPrinter::new().build_string(&d));
        }
    }
    if opts.cost {
        println!("cost: {}", costs.join(" "));
    }
    code
}

/// The term to run for a file, and the system names it declares that the harness reads.
fn tap(src: &str) -> (String, Vec<&'static str>) {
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
    let mut term = format!("{first}\n{forwards}{rest}");
    const DEPLOYER: &str = "(`rho:rchain:deployerId`)";
    while let Some(at) = term.find(DEPLOYER) {
        let start = term[..at].rfind(|c: char| !(c.is_alphanumeric() || c == '_')).map_or(0, |i| i + 1);
        let name = term[start..at].to_string();
        term.replace_range(at..at + DEPLOYER.len(), "");
        term = term.replace(&format!("*{name}"), "\"the signer\"");
    }
    (term, taps)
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
