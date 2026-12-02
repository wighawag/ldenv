# ldenv acceptance suite

Out-of-process tests of the `ldenv` command: each case writes `.env` files in a temp folder, runs ldenv as a process and checks stdout, stderr, the exit code or signal, the argv and environment the command received, signals, and watch restarts. The suite imports no ldenv code. It is the parity gate for the native (Rust) port. Each case refers to a section of [`spec/cli-spec.md`](../spec/cli-spec.md); a case tagged `[Qn]` checks the current behaviour behind an open question of the spec.

## Run

```sh
cargo build --release -p ldenv   # the binary under test
pnpm build                       # the JavaScript library (for the CLI/library parity cases)
pnpm test:acceptance             # from the repo root
```

`LDENV_CMD` selects the binary under test (default `target/release/ldenv`; a relative path is resolved from the repo root):

```sh
LDENV_CMD=target/debug/ldenv pnpm test:acceptance
```

A single file or case: `pnpm --filter ldenv-acceptance test cases/watch.test.ts -t WATCH-012`. The suite needs a POSIX shell (Linux, macOS).

## How it works

- `harness/ldenv.ts`: `sandbox()` makes a temp folder (removed when the test ends, with every process it started), with `.bin/` first on `PATH`: `.bin/ldenv` and `.bin/ldrun` are symlinks to the binary (the name selects the role; nested runs use them), `.bin/probe` runs `harness/probe.cjs`. ldenv runs with a controlled environment (`PATH`, `HOME`, plus what the case adds), in its own process group, killed as a group.
- `harness/probe.cjs`: the command most cases run. It prints one JSON line with its argv, its exact environment (`/proc/self/environ` where available: Node's `process.env` hides names like `1`), pid, ppid and cwd.
- `run()` waits for ldenv to exit; `start()` returns a handle for watch and signal cases (`waitFor(text, {stream})`, `kill(signal)`, `killGroup(signal)`, `wait()`). Watch cases wait for output rather than sleeping fixed times.
- `cases/library-parity.test.ts` compares the binary with the JavaScript library (`dist/index.cjs`) on the repo's fixture folders, jolly-roger's real `.env` files included.

## History

The suite was first written against the TypeScript CLI of ldenv 0.7 (247 cases, all green; spec/cli-spec.md), then rewritten to the 0.8 specification (spec/ldenv.md) when the redesign was accepted, and is the gate for the native binary. Case IDs from the 0.7 suite are kept where the behaviour is the same subject.
