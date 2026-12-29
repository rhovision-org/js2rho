# rhocheck

Checks Rholang with [rholo](https://github.com/rhovision-org/rholo)'s own crates, pinned in
`Cargo.toml`.

```bash
rhocheck FILE.rho...       # parse and normalize each file
rhocheck --eval FILE.rho   # run it on a fresh in-memory runtime
rhocheck --eval A.rho B.rho   # run A, then B on the same runtime, as deploys on one chain
```

`--eval` replaces the `rho:io:stdout`, `rho:io:stderr` and `rho:rchain:deployId` names that
js2rho declares on the first line with private names, and forwards what is sent on them to
public channels. After the run it prints them, one per line, as `stdout: …`, `stderr: …` and
`deployId: …`.

`rho:rchain:deployerId` is the same for all the programs of a run, as if one key deployed them.
