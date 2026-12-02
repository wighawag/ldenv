# Code review of the 0.8 implementation (rust-port f4f76c6)

By a reviewer agent, simplicity first (the human: "keep ldenv simple"), 2026-12-02.

I reviewed the working tree at HEAD. `watchdog_diff` shows no uncommitted changes, so this covers the whole implementation, not a diff. I ran nothing: no cargo, no tests, no binary. The Windows findings come from reading the code and the API docs, not from running it on Windows.

**Merge verdict: OK with notes.** On Linux and macOS the code follows spec/ldenv.md, and the two implementations match line for line. The real risks are on Windows (A1, A2, A3) and in a few watch/sequence races. None of them block a Unix-first merge. A1 to A3 should be fixed, or Windows marked experimental, before release.

### (A) Bugs

**A1. P1 (Windows): Ctrl+C is disabled for every command ldenv starts.**

- Where: `process.rs:271` `ignore_ctrl_c()` calls `SetConsoleCtrlHandler(None, 1)`. It is used by `exec`, `windows::sequence` and `watch` `Plat::new`.
- Why: Microsoft's docs say the "ignore Ctrl+C" attribute set this way is inherited by child processes. This is the same mechanism behind the known "Ctrl+C dead under CREATE_NEW_PROCESS_GROUP" problem. A `vite` or `hardhat node` started by ldenv then ignores Ctrl+C.
- It gets worse with the npm launcher on Windows (`bin/launch.cjs:61`): Node receives SIGINT and calls `child.kill('SIGINT')`, which is a TerminateProcess of `ldenv.exe`. The command keeps running as an orphan and keeps its port.
- Fix:
  - Install a handler function that returns TRUE (`SetConsoleCtrlHandler(Some(h), 1)`). Handler functions are not inherited.
  - In `launch.cjs`, on win32, give SIGINT/SIGBREAK a no-op handler instead of calling `child.kill`. The console already delivers Ctrl+C to every process.

**A2. P1 (Windows): `std::fs::canonicalize` returns `\\?\C:\...` paths.**

- Where: `load.rs:165` `canonical_folder`, used for the starting folder and every declared folder.
- Consequences:
  - These paths end up in `LDENV_CONTEXT.folders`, in exported `ENV_EXTRA_FILES` (extras are joined onto the canonical folder) and in every error message.
  - The TypeScript library uses `realpathSync`, which has no prefix. So the CLI and the library disagree on folder identity in a mixed chain (CLI outer, `loadEnv` inner). The base-already-loaded check, the modeless check and the watch exclusion then never match.
- Fix: strip the verbatim prefix (`dunce::canonicalize`, or a few lines by hand).

**A3. P2 (Windows): the code does not match the spec for watch stop and `.cmd` escaping.**

- Spec 6 says "On Windows a job object". `process.rs:426` uses `taskkill /T /F`. That is not graceful, and it does not kill the command if ldenv itself dies (the Windows equivalent of PDEATHSIG).
- Smallest fix: change the spec to say taskkill. Then drop the unused `Win32_System_Threading` feature (`Cargo.toml:31`).
- `.cmd` escaping (`process.rs` `command`): the resolved path is passed through `escape_arg` (quoted plus `^`-escaped). cross-spawn instead passes the original command name with only `^` meta-escaping.
- The "node_modules shim" check only matches backslashes. cross-spawn's regex `node_modules[\\/].bin[\\/]` also accepts forward slashes.
- None of this is tested on Windows (see D1).

**A4. P2: a race in the watch terminal handoff can hang ldenv.**

- Where: `watch.rs:96-110`.
- How it happens:
  1. Rust's `spawn()` returns only after the child has called exec.
  2. ldenv calls `tcsetpgrp` after that.
  3. If the command reads the terminal, or calls `tcsetattr` (raw mode), before step 2, it gets SIGTTIN/SIGTTOU (its dispositions were reset to default) and stops.
  4. `try_wait` never reports a stopped child, so ldenv waits forever.
- Ctrl+Z (SIGTSTP) on the foreground command hangs the same way.
- Fix: also call `tcsetpgrp(fd, getpid())` in `pre_exec`, after `setpgid` and with SIGTTOU still ignored, as shells do. Document Ctrl+Z as unsupported.

**A5. P2: in a sequence, a SIGINT the command handled itself kills the rest of the sequence.**

- Where: `process.rs:181` stores every received signal, even the foreground SIGINT/SIGQUIT that the handler deliberately does not forward. `process.rs:250` then turns any stored signal into `Outcome::Signal` after a command that succeeded.
- Example: `ldenv node repl ~~ echo done`. The user presses Ctrl+C inside the REPL, exits it normally with 0, and ldenv dies of SIGINT without running `echo`.
- Fix: do not record signals that were skipped as "terminal already delivered it", or only honour `received` when it arrived while no child was running (pid 0).

**A6. P2: a signal can be lost between two commands of a sequence.**

- Where: `process.rs:239`.
- A SIGTERM that arrives after the `received` check and before `current.store(pid)` is dropped (pid is 0). The next command then runs to completion, which could be a server that never ends.
- Fix: after `current.store`, re-check `received` and kill the child if it is set.

**A7. P2: watch kills the group with SIGKILL as soon as the leader exits.**

- Where: `watch.rs:140` sends SIGKILL to the group right after the leader exits.
- Wrappers like pnpm, npm or turbo exit quickly on SIGTERM while their children are still shutting down cleanly, and those children get SIGKILLed. Spec 6 says "SIGKILL after 5 s".
- Fix: poll `kill(-pid, 0)` until it returns ESRCH or the grace period ends, then send SIGKILL.

**A8. P2: the watch set after an error is too small.**

- Where: `watch.rs:193` `fallback_paths` and `watch.rs:234`.
- If the first load fails (for example a cycle or bad file in the override folder), only `cwd/.env*` is watched, using only the `-m`/`-d` mode. Fixing the root file then never triggers a reload.
- Fix: have `load` return the watch paths it collected even when it fails, and delete `fallback_paths`.

**A9. P2: a panic on a non-UTF-8 folder path.**

- Where: `context.rs:26` `expect("context to json")`. serde refuses to serialize a `PathBuf` that is not valid UTF-8.
- Fix: serialize the paths as lossy strings.

**A10. P2: `ENV_OVERRIDE_FOLDER=` (empty) gives a confusing cycle error.**

- `absolute(dir, "")` resolves to the folder itself, so the user sees "cycle: pkg -> pkg". This happens in both Rust and TypeScript.
- With an empty value meaning "no declaration", `.env.local` could cancel the declaration in `.env`. This would match how an empty `ENV_EXTRA_FILES` already behaves.

**A11. P2: `nohup ldenv a ~~ b` and `ldenv -w` override signals the caller ignored.**

- signal-hook installs handlers for signals that were SIG_IGN at startup, and `configure` resets them to default in the children. Under `nohup`, a sequence dies on hangup, while a single command (exec) does not.
- Fix: skip any FORWARDED signal that was SIG_IGN at startup.

**A12. P2 (docs): two small mismatches.**

- `loadedFiles` is documented as "in precedence order" (`index.ts`), but the override folder's files, which have the higher precedence, are listed first.
- Spec 1.1 gives the error as `ldenv: unknown option: <arg>`. The code and the tests add ` (see --help)`, and the same applies to "no command given". Align the spec.

### (B) Simplifications, most valuable first

**B1. Stop exporting `ENV_EXTRA_FILES`.** Rule instead: "an `ENV_EXTRA_FILES` in the environment is a declaration only for a run outside a chain".

- This removes:
  - `Context.extra` and `extra_joined`;
  - the equality exception (`load.rs:289`, and its TypeScript twin);
  - the export-reordering code (`load.rs:380-397`, `export_mark`/`split_off`, and the TypeScript `splice`);
  - `extra_export` plumbing in `run.rs`, `index.ts` and the difftest;
  - one edge bug: a user-set `ENV_EXTRA_FILES=""` equals an empty `context.extra` and is wrongly ignored inside a chain.
- Nothing is lost:
  - The outer's values already reach inner runs as environment, which wins. XCLI-003 passes for that reason, not because of the export.
  - `loadEnvWithInfo().extraFiles` still tells the library which files were used.
  - The redesign survey counts 0 users of the exported value.

**B2. Make the modeless-outer check general, which also makes it simpler.**

- Today `check_modeless_outer` (`load.rs:462`) only covers override folders.
- The same silent problem exists when nesting in the same folder: outer `ldenv cmd` in `pkg`, inner `ldenv -m sepolia`. The outer's `.env` values are in the environment, so they beat `pkg/.env.sepolia`, and nothing reports it.
- Fix: one check inside `read_folder`. If the folder is in the outer's folders, the outer had no mode, and this run has mode M and finds `.env.M` or `.env.M.local`, raise the error. One place instead of a special case tied to overrides, and the spec rule shrinks to "any folder the outer read".

**B3. Build the new `LDENV_CONTEXT` in one place.** Today it is built three times: `run.rs:136-153`, `index.ts` `computeEnv`, and `crates/difftest/src/main.rs`. `load()` should return it.

**B4. Possibly drop spec 2.1 step 2 (chain mode).**

- The outer already writes MODE into the environment, so step 3 gives the same mode. Step 2 only matters when the outer and inner use different `-n` names.
- Step 2 also creates an inconsistency: inside a locked chain, `MODE=x ldenv ...` is silently ignored, while `-m x` is an error.
- Keep `context.mode` for the lock check. This is a design call for the owner; I lean towards removing it.

**B5. Pick one way to select the ldrun role.**

- Spec 1 says "Both are the same binary; the name it is called by selects the role". The build actually ships two binaries (`Cargo.toml` `[[bin]] ldrun`, and npm copies both) and also detects the role from argv0 (`args.rs` `from_argv0`).
- Keep the two binaries, delete `from_argv0`, and fix the spec sentence.

**B6. Dead or trivial code.**

- `dotenv.rs:103` `parse_lines` and `Parsed::entries` are unused (`entries` is only used by tests).
- `src/parse.ts` `entries` is unused.
- `cli.rs:78` `#[cfg(any(unix, windows))]`: `watch.rs` does not compile on any other platform anyway, so the cfg only risks silently ignoring `-w`.
- The `Running` wrapper struct in `watch.rs` adds nothing.

**B7. Packaging.** A static `x86_64/aarch64-unknown-linux-musl` build instead of `-gnu` would remove the `libc` field, and Alpine would work. Today on musl, npm skips the package and the launcher wrongly says "reinstall without --omit=optional".

**Not worth simplifying:**

- the exact dotenv-16 regex emulation;
- the `@@{...}` template grammar;
- self-reference and the `${...}` operators;
- the slot rules;
- the lock error;
- base chains;
- polling the watch files.

Each of these is either required for compatibility or already minimal for what it does.

### (C) Differences between Rust and TypeScript

- **Folder paths (A2):** on Windows Rust uses the `\\?\` form and TypeScript does not.
- **Parsing `LDENV_CONTEXT`:**
  - TypeScript (`load.ts` `parseContext`) is lenient: it drops non-string items and treats a non-array as `[]`.
  - Rust (serde) rejects the whole context in those cases, so for example `{"mode":"m","folders":"x"}` gives a chain mode in TypeScript and none in Rust.
  - This only matters for hand-written contexts. Make TypeScript reject them too.
- **Trimming declared folder values:** Rust `value.trim()` does not strip U+FEFF; JavaScript `trim` does. Negligible, but `js::trim` already exists for this.
- **Logic and error messages:** otherwise identical, including file order, the extra export, the checks and the error texts.

### (D) Test gaps

1. **Windows** has no acceptance run; CI only runs `cargo test --lib` there. There are no unit tests for `resolve`, `escape_arg`, the `.cmd` path, the launcher's spawn path, or Ctrl+C. A1 to A3 would all be caught by a small Windows acceptance subset.
2. **TTY handoff** (spec 6 "Terminal") is not tested. It needs a pty (`script -qc` or node-pty). A4 and A5 belong here.
3. **Sequence signal timing:**
   - a signal between two commands (A6);
   - a foreground SIGINT handled by the command, which then exits 0 (A5).
4. **Watch:**
   - a startup error in an override-folder file, fixed later (A8);
   - a grandchild that needs time to shut down cleanly (A7).
5. **Difftest:**
   - always uses `extra: []` in the context, so the `ENV_EXTRA_FILES` equality rule is never exercised;
   - has no `defaultEnvFile`;
   - has no non-UTF-8 or empty declarations.
6. **Stale names:** `test/unit/extraFiles.test.ts` EXTRA-015 and EXTRA-016 ("seeded", "come first") and acceptance EXTRA-014/015 still describe the removed 0.7 "extra keys first" rule. They now pass because of final-value expansion. Rename them and fix the comments.
7. **Same-folder modeless nesting (B2)** has no test.

### (E) Other notes

- The library writes `LDENV_CONTEXT` into its own `process.env`. A second `loadEnv({mode: other})` in the same process therefore throws the lock error, and a second `loadEnv({folder: X})` whose base folder the first call read throws "run the outer command with ldrun". This follows the spec, but it should be documented.
- In the launcher (`launch.cjs`), launcher failures exit with 1 while ldenv's own errors exit with 2, and the spawn fallback does not forward SIGQUIT. Minor.
- Root `script.sh`, `.env` and `.env.production` look like leftover scratch files. Please confirm they are intentional.

Commands to run before merging: `cargo test`, `cargo clippy --all-targets -- -D warnings`, `pnpm build && pnpm test`, `cargo build --release -p ldenv && pnpm test:acceptance`, `pnpm test:difftest`, and, on Linux x64, `pnpm test:npm`.
