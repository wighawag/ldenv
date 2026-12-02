# What the code review changed, in plain terms

The review is in [`code-review.md`](code-review.md). This page explains, for each change, what a user would have seen before, and what they see now. The changes are in commits `df5bd4f` and `74fb6f4` on `rust-port`.

## Bugs fixed

### Windows

**Ctrl+C did not stop the command.** To survive Ctrl+C itself, ldenv told Windows "ignore Ctrl+C". Windows passes that setting on to every program ldenv starts, so `ldenv vite dev` could not be stopped with Ctrl+C. Now ldenv installs its own small handler instead, which programs it starts do not inherit: Ctrl+C reaches the command, which stops.

**Ctrl+C through npm left the command running.** On Windows the npm launcher (`node_modules/.bin/ldenv`) cannot replace itself with ldenv, so it starts ldenv as a child. On Ctrl+C it killed ldenv, and the command ldenv had started kept running, holding its port. Now the launcher does nothing on Ctrl+C: Windows already sends it to every program in the console, the command stops, ldenv and the launcher follow.

**Folder paths looked like `\\?\C:\...`.** Rust's way of resolving a folder on Windows adds that prefix; Node's does not. The binary and the library then disagreed on "is this the same folder", which the nested-run rules depend on. Now the binary removes the prefix, like Node.

**Arguments through `.cmd` scripts.** On Windows, `pnpm`, `npx`, `hardhat`, `vite` are `.cmd` scripts run by cmd.exe, which gives `& | ^ " %` a meaning. ldenv now escapes exactly like cross-spawn (what npm tools use), and CI checks it: `ldenv npm exec -- node ... @@WEIRD` with `WEIRD=a&b|c^d"e` gets exactly `a&b|c^d"e`.

### Several commands (`a ~~ b`)

**Ctrl+C inside the first command stopped the whole sequence.** Example: `ldenv node repl ~~ echo done`. In the REPL, Ctrl+C clears the line; the user then quits normally. ldenv had remembered the Ctrl+C and, when the REPL ended, stopped as if killed, without running `echo done`. Now a Ctrl+C from the terminal is left to the command: if the command decides to go on and exits normally, the sequence goes on.

**A stop request between two commands was lost.** If `kill <ldenv>` arrived exactly between the end of one command and the start of the next, nobody received it, and the next command (maybe a server) ran forever. Now a command started after such a request receives it at once.

**`nohup ldenv a ~~ b` died when the terminal closed.** nohup tells programs to ignore the hang-up signal; ldenv was overriding that. Now signals ignored when ldenv starts stay ignored (as they always did for a single command).

### Watch mode (`ldenv -w`)

**It could hang at start.** A command that uses the terminal right away (raw mode, reading keys) could be frozen by the system for a split second's race: ldenv handed it the terminal just after it started. Now the terminal is handed over before the command starts. (Ctrl+Z to suspend is not supported in watch mode; this is now written down.)

**Restarts killed a wrapper's children too early.** `ldenv -w pnpm dev`: on a change ldenv asks pnpm to stop; pnpm exits at once, while the vite it started is still shutting down cleanly. ldenv then killed vite immediately. Now everything started by the command gets the full 5 seconds before being killed.

**After a startup error, fixing it did not restart.** Example: a cycle (`A=${B}`, `B=${A}`) in the root `.env` of a package declaring `ENV_OVERRIDE_FOLDER=..`. ldenv printed the error and waited, but watched only the package's own `.env`, not the root's: fixing the root file did nothing. Now it watches every file the failed attempt had reached.

### Smaller ones

- A folder path that is not valid UTF-8 could crash ldenv (`LDENV_CONTEXT` could not be written). Now it cannot.
- `ENV_OVERRIDE_FOLDER=` (empty) gave a confusing "cycle: pkg -> pkg" error. Now an empty value means "no declaration", so `.env.local` can cancel the declaration of `.env` (as an empty `ENV_EXTRA_FILES` already did).
- A malformed `LDENV_CONTEXT` written by hand was read differently by the binary and by the library. Now both ignore it.
- The npm launcher's own errors now exit 2, like ldenv's.

## Simplifications

**`ENV_EXTRA_FILES` is no longer passed on to the command.** In 0.7, ldenv gave the command `ENV_EXTRA_FILES` with absolute paths, so that a nested ldenv in another folder would read the same files. In 0.8 that is not needed: the outer ldenv's values reach the inner one as environment, and environment wins. Keeping the export cost a special rule ("an `ENV_EXTRA_FILES` in the environment is a declaration, unless it is exactly what an outer ldenv exported") and the code that maintained it. Now: `ENV_EXTRA_FILES` declared in a `.env` file is ldenv's business only; set in the shell, it declares extra files for a run that is not inside another ldenv. No surveyed project reads the exported value.

**One rule for "the outer ldenv had no mode".** The rule: when an outer ldenv ran without a mode and an inner one picks mode M, the outer did not load `.env.M`, and its values (in the environment) would hide that file's values, so ldenv stops with an error. It used to apply only to override folders. It now applies to any folder the outer read, which is one simpler rule and also catches `ldenv sh -c 'ldenv -m sepolia ...'` in the same folder, which was silently wrong.

**The library no longer writes `LDENV_CONTEXT`.** `LDENV_CONTEXT` tells an inner run "you are inside an ldenv chain" (mode, folders already loaded). When the library wrote it into its own process, a program calling `loadEnv()` twice (two folders, or two modes) tripped over its own first call ("mode conflicts", "base already loaded"). Now the library only reads it: inside a command started by ldenv it still follows the chain rules.

**`ldenv` and `ldrun` are two plain binaries.** Before, one binary looked at the name it was called by. Now there are two binaries built from the same code; nothing guesses.

**Internals.** The chain information is built in one place instead of three; unused functions are removed.

## Not changed

The reviewer listed what is not worth simplifying, and I agree: the exact dotenv syntax, the `@@{...}` syntax, self references, the slot rules, the mode lock, base folders, and file polling in watch mode.

## Decided by the human

- The reviewer's B4 (drop "an inner ldenv takes the outer's mode before `$MODE`", spec 2.1 step 2): kept, so a nested script using `-n` (for example `ldenv -n HARDHAT_NETWORK tsx @@` run in a terminal of a zellij session started by ldenv) inherits the session's mode.
- B7 (static musl Linux binaries instead of glibc): done.
- Later, from the human: the variables are renamed `LDENV_OVERRIDE_FOLDER`, `LDENV_BASE_FOLDER`, `LDENV_EXTRA_FILES`; `ldenv -w` prints a notice for folders an outer ldenv loaded; and the templates and the migration use `LDENV_BASE_FOLDER` with `ldrun` at the root (packages load their environment, so their watch mode sees root edits).
