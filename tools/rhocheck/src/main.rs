//! rhocheck: check Rholang files with rholo's own front end, and optionally run them.
//!
//!   rhocheck FILE...         parse and normalize each file
//!   rhocheck --eval FILE     also run it on a fresh in-memory rholo runtime and print what it
//!                            sent to stdout, stderr and deployId, as JSON-ish lines
//!
//! With more than one FILE, --eval runs them one after another on the same runtime, as the deploys
//! of one chain and one signer, and prints each one's lines under its name, also those that it only
//! sent when a later one had run.
//!
//! Options for --eval, given after FILE:
//!
//!   --relaxed    use rholo's relaxed scheduler. rholo uses it for off-chain (exploratory) runs
//!   --steps N    allow N reduction steps instead of the node's limit per deploy (100,000)
//!   --in-order   print what each name was sent from first to last; without it, the last comes first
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
        let count = args[1..].iter().take_while(|a| !a.starts_with("--")).count();
        assert!(count > 0, "usage: rhocheck --eval FILE... [--relaxed] [--steps N] [--in-order] [--cost]");
        let srcs: Vec<(String, String)> = args[1..=count]
            .iter()
            .map(|path| (path.clone(), std::fs::read_to_string(path).expect("read")))
            .collect();
        let opts = Options::parse(&args[count + 1..]);
        let code = std::thread::Builder::new()
            .stack_size(64 << 20)
            .spawn(move || {
                tokio::runtime::Builder::new_multi_thread()
                    .thread_stack_size(64 << 20)
                    .enable_all()
                    .build()
                    .expect("tokio runtime")
                    .block_on(eval_all(&srcs, &opts))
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
    in_order: bool,
}

impl Options {
    fn parse(args: &[String]) -> Options {
        let mut opts = Options { relaxed: false, steps: None, cost: false, in_order: false };
        let mut it = args.iter();
        while let Some(arg) = it.next() {
            match arg.as_str() {
                "--relaxed" => opts.relaxed = true,
                "--cost" => opts.cost = true,
                "--in-order" => opts.in_order = true,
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

async fn eval_all(srcs: &[(String, String)], opts: &Options) -> i32 {
    let rt = runtime().await;
    if opts.relaxed {
        rt.set_effect_mode(rchain_rholang::scheduler::EffectMode::Relaxed);
    }
    let mut runs = Vec::new();
    for (i, (_, src)) in srcs.iter().enumerate() {
        if let Some(steps) = opts.steps {
            rt.set_max_reduce_steps(steps);
        }
        runs.push(eval(&rt, i, src).await);
    }
    let mut code = 0;
    for (i, ((path, _), run)) in srcs.iter().zip(&runs).enumerate() {
        if srcs.len() > 1 {
            println!("== {path}");
        }
        if let Some(error) = &run.error {
            println!("{error}");
            code = 1;
        }
        for n in &run.taps {
            let chan = SortedProc::new(from_expr(Expr::GString(format!("tap:{i}:{n}"))));
            let mut data = rt.get_data_par(&chan).await.expect("get_data_par");
            if opts.in_order {
                data.reverse();
            }
            for d in data {
                println!("{n}: {}", rchain_rholang::pretty_printer::PrettyPrinter::new().build_string(&d));
            }
        }
        if let (true, Some(cost)) = (opts.cost, &run.cost) {
            println!("cost: {cost}");
        }
    }
    code
}

/// What came of running a file, but for the messages it sent.
struct Run {
    /// the system names it declares that the harness reads
    taps: Vec<&'static str>,
    error: Option<String>,
    cost: Option<String>,
}

/// Run the `nth` program. The nth decides the unforgeable names it makes, and so its registry URIs.
async fn eval(rt: &rchain_rholang::runtime::RhoRuntime, nth: usize, src: &str) -> Run {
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
        .map(|n| format!("for (@x <= {n}) {{ @\"tap:{nth}:{n}\"!(x) }} |\n"))
        .collect();
    let mut term = format!("{first}\n{forwards}{rest}");
    const DEPLOYER: &str = "(`rho:rchain:deployerId`)";
    while let Some(at) = term.find(DEPLOYER) {
        let start = term[..at].rfind(|c: char| !(c.is_alphanumeric() || c == '_')).map_or(0, |i| i + 1);
        let name = term[start..at].to_string();
        term.replace_range(at..at + DEPLOYER.len(), "");
        term = term.replace(&format!("*{name}"), "\"the signer\"");
    }

    let mut seed = [0u8; 32];
    seed[..8].copy_from_slice(&(nth as u64).to_le_bytes());
    let rand = Blake2b512Random::from_init(&seed);
    match rt.evaluate(&term, &rand).await {
        Ok(res) => Run {
            taps,
            error: (!res.errors.is_empty()).then(|| format!("errors: {:?}", res.errors)),
            cost: Some(res.cost.value.to_string()),
        },
        Err(e) => Run { taps, error: Some(format!("error: {e:?}")), cost: None },
    }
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
