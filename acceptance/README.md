# ldenv acceptance suite

Out-of-process tests of the `ldenv` command: each case writes `.env` files in a temp folder, runs ldenv as a process and checks stdout, stderr, the exit code or signal, the argv and environment the command received, signals, and watch restarts. The suite imports no ldenv code. It is the parity gate for the native (Rust) port. Each case refers to a section of [`spec/cli-spec.md`](../spec/cli-spec.md); a case tagged `[Qn]` checks the current behaviour behind an open question of the spec.

## Run

```sh
pnpm build             # the TypeScript CLI (dist/cli.cjs) and library (dist/index.cjs)
pnpm test:acceptance   # from the repo root
```

`LDENV_CMD` selects the command under test (default `node dist/cli.cjs`; split on whitespace, relative paths are resolved from the repo root):

```sh
LDENV_CMD=target/release/ldenv pnpm test:acceptance
```

`LDENV_IMPL` (`ts` or `native`) says which behaviour to expect where the two differ ON PURPOSE (the native binary replaces itself with the command, so the command has ldenv's PID and receives the signals directly). Default: `ts` without `LDENV_CMD`, `native` with it.

A single file or case: `pnpm --filter ldenv-acceptance test cases/watch.test.ts -t WATCH-012`.

## How it works

- `harness/ldenv.ts`: `sandbox()` makes a temp folder (removed when the test ends, with every process it started), with `.bin/` first on `PATH`: `.bin/ldenv` runs the command under test (for nested runs) and `.bin/probe` is `harness/probe.cjs`. ldenv runs with a controlled environment (`PATH`, `HOME`, plus what the case adds), in its own process group, killed as a group.
- `harness/probe.cjs`: the command most cases run. It prints one JSON line with its argv, its exact environment (`/proc/self/environ` where available: Node's `process.env` hides names like `1`), pid, ppid and cwd.
- `run()` waits for ldenv to exit; `start()` returns a handle for watch and signal cases (`waitFor(text)`, `kill(signal)`, `killGroup(signal)`, `wait()`). Watch cases wait for output rather than sleeping fixed times.
- `cases/library-parity.test.ts` compares the CLI with the JavaScript library (`dist/index.cjs`, which stays JS) on the repo's fixture folders, jolly-roger's real `.env` files included.

## Origin

It started from the 73 CLI cases of `test/integration/cli.test.ts` (same IDs: `CLI-`, `VAR-`, `SEQ-`, `EXIT-`, `GIT-`, `WATCH-`, `XCLI-`, `XWATCH-`) and the relevant library cases of `test/unit` (`LE-`, `EXTRA-`), and adds the cases the spec implies. Green against the TypeScript CLI (v0.7.0) first.
