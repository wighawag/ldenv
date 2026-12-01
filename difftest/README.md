# Differential tests: parser and expansion

ldenv's Rust port reimplements `parse` of dotenv 16.0.3 and `expand` of dotenv-expand 12.0.3 (Rust's `dotenvy` parses and expands differently). `run.mjs` generates random `.env` sources and random expansion inputs (biased toward the quirks: quotes, comments, `\r`, U+2028, `$$`, `$&`, `${AnullB}`, integer-like keys, `__proto__`), runs them through the real JavaScript packages and through `crates/difftest` (a JSON-lines filter over the Rust code), and compares the entries, order included.

```sh
pnpm test:difftest                                     # seed 1, 4000 cases (CI)
cargo build -p ldenv-difftest && node difftest/run.mjs --cases 200000 --seed random
node difftest/run.mjs --verify-skipped                 # also check the skipped cases
```

Options: `--seed N` (or `random`), `--cases N`, `--bin path` (default `target/debug/ldenv-difftest`), `--dump file` (write the cases and stop); `DIFFTEST_SEED`, `DIFFTEST_CASES`, `DIFFTEST_BIN` set the defaults.

Excluded on purpose (spec Q28): names of `Object.prototype` members (`constructor`, `toString`, ...) as keys or references, where JavaScript crashes or inserts `[object ...]`. Skipped (spec Q29): expansions the Rust code reports as non-terminating; dotenv-expand loops on them until Node runs out of memory, which `--verify-skipped` checks case by case.
