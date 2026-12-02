# Differential tests: the Rust binary against the JavaScript library

ldenv ships twice: the `ldenv`/`ldrun` binary (Rust, `crates/ldenv`) and the `loadEnv` library (TypeScript, `src/`). Both implement the same parsing, expansion and file rules (spec/ldenv.md, sections 2 to 4), and must agree. `run.mjs` generates random input, runs it through both, and compares:

- `parse`: random `.env` sources (quotes, comments, `\r`, U+2028, odd keys): the assignments and the ignored lines;
- `load`: random folder layouts written to a temp dir (files in five folders, `LDENV_OVERRIDE_FOLDER` / `LDENV_BASE_FOLDER` / `LDENV_EXTRA_FILES` declarations, cycles, missing folders, `ENV_ROOT_FOLDER`, references with every operator, self references and cycles), a random environment, mode and `LDENV_CONTEXT`: the values, the errors, the exported context and extra files, the files read and the files to watch.

```sh
pnpm build && pnpm test:difftest                         # seed 1, 4000 cases (CI)
node difftest/run.mjs --cases 200000 --seed random       # a longer run
```

Options: `--seed N` (or `random`), `--cases N`, `--bin path` (default `target/debug/ldenv-difftest`), `--keep` (keep the temp layouts). `DIFFTEST_SEED`, `DIFFTEST_CASES`, `DIFFTEST_BIN` set the defaults.

The Rust side is `crates/difftest`, a JSON-lines filter over the `ldenv` crate; the JavaScript side is the built library (`dist/index.cjs`, internal exports `computeEnv` and `_parse`).
