// Parse and normalize each Rholang file given on the command line with rholo's own front end.
fn main() {
    let mut bad = 0;
    for path in std::env::args().skip(1) {
        let src = std::fs::read_to_string(&path).expect("read");
        match rchain_rholang::normalizer::source_to_adt(&src) {
            Ok(_) => println!("ok   {path}"),
            Err(e) => { bad += 1; println!("FAIL {path}: {e:?}"); }
        }
    }
    std::process::exit(if bad > 0 { 1 } else { 0 });
}
