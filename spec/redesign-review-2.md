# Review of spec/redesign.md, revision 3

By a reviewer agent briefed with the human's rule (breaking is fine if it improves ldenv and usage can be migrated), 2026-12-02. Revision 4 answers it.

I judged each breakage by the owner's rule: a breakage only matters if it is silent, can't be migrated, or isn't listed. Nothing was written and no commands were run. Everything below comes from reading `src/*.ts`, the spec documents and the files under `~/dev/github/wighawag/*`.

**Short answer:** D1 and D5 are the right direction, and neither needs a rethink. Each still has gaps in the spec that can make a run silently do the wrong thing. The worst is D5 with the library: a `loadEnv()` call running under `ldenv -n HARDHAT_NETWORK` can re-read the files with a different mode than the CLI used. Each gap has a small fix, listed below.

### Section 1 (D1): sequences, the slot and extra arguments. Verdict: good with changes

**What is right:**

- Making `~~` a plain separator, sending extra arguments to the last command, and having the slot ignore `-`, `--` and empty arguments are all more intuitive.
- The catacombs/stratagems chain still works. `catacombs/package.json:49` is a plain sh script ending in `$MODE ~~ pnpm run export ... ~~`. It reaches `contracts/package.json:70` (`ldenv hardhat --network @@MODE deploy @@`) as `@@ localhost ~~ pnpm run export ... ~~`, so the slot takes `localhost` as the mode and the `~~` splits the sequence, as today.
- The migration inventory is complete:
  - No script has a lone `@@` followed by more script tokens.
  - No script has an unclosed last segment.
  - No `.kdl` or `.sh` file contains `~~` or a lone `@@`.
  - The `.kdl` panes with `command="ldenv"` only pass `"@@MODE"` and flags, for example `bleeps/dev/zellij-remote-chain.kdl:18-19`.
- The callers of the multi-command scripts ending in `~~` pass no extra arguments: `fuzd/platforms/cf-worker/package.json:37`, mirror `package.json:59` (`pnpm contracts:build ~~`) and `subgraph/package.json:8` (`pnpm create:local;`). So moving extra arguments from the first command to the last changes nothing in practice.

**Changes needed:**

1. **"Inserted where the slot stands" describes something ldenv cannot do.** pnpm appends the caller's arguments at the end of argv, so ldenv cannot tell script tokens after a slot from caller tokens.
   - Today's mechanism is what actually happens: the token right after `@@` is the mode candidate (`args.ts`, `processModeFromCommandArgs`), and everything else stays where it is.
   - Say it that way, and say the slot must be the last word of the script.
2. **`~~` straight after the slot would be taken as the mode** (`.env.~~`). This happens today when a caller passes an empty `$MODE` into `_contracts:deploy`. Add `~~` to the "gives no mode" list.
3. **The error for a segment starting with `-` only partly catches scripts the migration missed.**
   - An unmigrated `... ~~ @@` run as `pnpm build sepolia extra` runs `extra` as a command. It is only caught when the argument starts with `-`.
   - Fix: make a slot that forms a segment on its own (`~~ @@`) a parse error ("put `@@` inside the last command"). It is never meaningful under the new grammar, and the error does not depend on what the caller passes.
4. **Migration wording.** The migration script cannot know which scripts "receive extra arguments". Say "drop every trailing `~~`". That is exact, since empty segments are ignored.
   - Also say whether it rewrites plain sh scripts that feed ldenv, such as `catacombs/package.json:48-49` and `stratagems/package.json:43-44`. Both forms work after D1, so leaving them alone is fine. Just state it.

### Section 2 (D2): mode resolution. Verdict: good

- The wording "now with `MODE` counting" should read "with the mode variable (`MODE`, or the `-n` name) counting". Otherwise the guard on `ldenv -n HARDHAT_NETWORK tsx @@` becomes unclear inside a zellij session that exports `MODE=localhost`.
- "`${MODE}` sees the resolved mode" (Q26) is a library change too. Section 6's "the library follows" covers it, but it should say so here.

### Section 3 (D3): `@@NAME` substitution. Verdict: good with changes

- **Parse before substituting.** `@@{NAME-default}` treats `-` as an operator, while built names may contain `-` (`ETH_NODE_URI_@@MODE` with `celo-sepolia-testnet`). State that the template is parsed on its source text before any `@@` inside it is substituted. Otherwise `@@{ETH_NODE_URI_@@MODE}` turns into a default of `sepolia-testnet`.
- Migration inventory confirmed: every non-identifier character that follows an `@@NAME` is in the `:NAME:` / `@:` forms already listed. Those are `catacombs/indexer/package.json:41-42`, `catacombs/package.json:64`, `stratagems/package.json:57` and `etherfold/packages/cli/package.json:67`, plus `stratagems/indexer/package.json:35`, which the new rule fixes.

### Section 4 (D4): `NAME=value` before the command. Verdict: good with changes

- **Say where assignments rank.** They should beat files and the process environment.
- **Keep assignments out of `LDENV_FILE_KEYS`.** If an assigned key is fingerprinted with its final value, an inner ldenv would treat it as file-derived and drop it.
- **Reserve the new variables.** Add `LDENV_FOLDERS` and `LDENV_FILE_KEYS` to the names an assignment may not set.
- The `@=` uses in the middle of a command (`stratagems/contracts/package.json:77`, `hardhat @=HARDHAT_FORK=@@MODE --network ...`) move to the front exactly.

### Section 5 (D5): nested runs. Verdict: good with changes (the rule is right; the mechanism is under-specified)

**Claims checked against the files:**

- **mirror is confirmed.** `.env.sepolia` sets `SUBGRAPH_NAME=conquest-sepolia`, a remote `IPFS_URL` and an empty `GRAPH_NODE_GRAPHQL=`. `subgraph/` has only `.env`. A mode file beats a base file, so the result is the same as today.
- **catacombs is confirmed.** `.env:2` has `http://localhost:8545`; `contracts/.env:11` has `"http://127.0.0.1:8545"`. stratagems is the same.
- **`BLOCK_TIME` is unchanged.** `stratagems/contracts/package.json:67` re-assigns `BLOCK_TIME=${BLOCK_TIME:-1}`. Through the root, that gives the same value, so the fingerprint still matches and the result stays 5.

**Holes, most serious first:**

1. **(P1, silent) The library and the CLI can use different modes.**
   - `stratagems/contracts/package.json:74` is `ldenv -n HARDHAT_NETWORK -m localhost tsx @@`. That run exports `HARDHAT_NETWORK` but not `MODE`.
   - `hardhat.config.ts:11` then calls `loadEnv()`, which takes its mode from `MODE`. That is unset, or `localhost` inside a session started with `ldenv -d localhost zellij`.
   - Under D5 the library drops the CLI's `.env.sepolia*` values (the fingerprints match) and re-reads the files in its own mode. Today the CLI's values win.
   - Fix: the outer passes its resolved mode (`LDENV_MODE`), and `loadEnv` or an inner ldenv with no explicit mode uses it. Alternatively, an inner whose mode differs from `LDENV_MODE` treats the outer values as plain environment.
2. **A key the outer set that the inner cannot re-derive.** Say that the inner _unsets_ it for its command. Otherwise a third level sees it with no `LDENV_FILE_KEYS` entry, treats it as user-set, and the old "outer wins" comes back at depth 3. Also say that each level re-emits `LDENV_FILE_KEYS` for its own final values.
3. **Control keys.**
   - If `ENV_EXTRA_FILES` from the outer's file counts as a file key, the inner ignores the exported absolute paths. It then resolves the variable only from its cwd's `.env` and `.env.local` (`index.ts`, `resolveExtraFiles`), so localup's extra files vanish in nested runs.
   - `ENV_ROOT_FOLDER` taken from the process environment beats the inner's own `.env` declaration (`_loadEnvInternal`).
   - Fix: exclude both from `LDENV_FILE_KEYS`; `LDENV_FOLDERS` makes exporting `ENV_ROOT_FOLDER` redundant. Specify how extra files declared at two levels combine (union? which order ranks higher?).
4. **Outer folders that are not ancestors of the inner's folder.**
   - "As farther folders than its own" is undefined for a sibling, such as `/repo/contracts` when the inner runs in `/repo/indexer`.
   - A pane of a session started with `ldenv -d localhost zellij` (mirror `package.json:82`) that is `cd`'d into another project would read mirror's `.env.*` files. Mirror's mode files would then beat that project's base files.
   - Suggest: outer folders count only if they are the inner's folder or one of its ancestors; otherwise they and their keys are dropped. This keeps every surveyed chain, since all of them go from the root into a sub-package.
5. **A value deliberately set equal to the file value is ignored.** This includes `export X=` when the file also has `X=`. The e2e scripts pin empty values this way (`jolly-roger/scripts/run-e2e-tests.sh:54-55`). They are not run under ldenv today, so nothing breaks now, but document it and give an opt-out, for example unsetting `LDENV_FILE_KEYS`.
6. **Sanitising tools.** If a tool such as `env -i`, sudo or turbo's strict env mode strips `LDENV_*` but passes the values, the run silently falls back to "outer wins". Document it.
7. **Encoding and Windows.**
   - The list separator for `LDENV_FOLDERS` is unspecified. `:` and `,` both occur in paths, and Windows paths contain `C:`. Use the OS path-list separator, or JSON.
   - The fingerprint function must be pinned so the CLI and the JS library compute the same value (for example a truncated SHA-256 hex of the value).
   - On Windows, compare variable names and paths case-insensitively.
8. **Watch mode** is fine: an inner that re-reads picks up edits even with stale fingerprints. Keep "watch the inherited folders".

**A simpler alternative, for the doc's tradeoff note:** have the outer tag each file key with its kind (`KEY:mode:hash`), and let the inner layer those values at "farther" rank for that kind. That drops `LDENV_FOLDERS` with its re-reading, path encoding and sibling problems. The cost: `${X}` in outer files does not see inner overrides, and edits are not picked up live. The current design is acceptable once points 1 to 4 are specified.

**Version skew is harmless** in both directions. A 0.6 library inside an 0.8 CLI (`rocketh-node`, which pins `^0.6.0`) sees the CLI's final values as environment, and an 0.8 library under an 0.6 CLI sees no `LDENV_*` variables. Either way the library and the CLI agree.

### Sections 6 and 7 (expansion, `.env` parsing). Verdict: good

No concrete issue.

### Section 8 (watch mode). Verdict: good with changes

1. **Ctrl+C no longer reaches ldenv.** Once the command's process group is the terminal's foreground group, Ctrl+C reaches only the command.
   - In watch mode ldenv would then wait forever with a dead foreground group, for example under `ldenv -d localhost -w vite dev --host @@` (`bleeps/web/package.json:60`).
   - Specify: when the command dies of SIGINT or SIGQUIT and no reload is pending, ldenv takes the terminal back and dies of the same signal.
   - Only make the command's group the foreground group if ldenv's own group currently is; otherwise ldenv running in the background would take the terminal away.
2. **Outside group kills miss the command.** The command's own process group escapes `setsid ...; kill -- -PGID; sleep 1; kill -9 -- -PGID` (`jolly-roger/scripts/run-e2e-tests.sh:116-120`). If ldenv is SIGKILLed before its 5 s grace period ends, the command is orphaned. That script's target, `node:local`, runs in exec mode today, so this is not hit now. Consider `PR_SET_PDEATHSIG` on Linux, or note the limitation.

### Section 9 (output, errors, exit codes). Verdict: good

Mirror uses `--verbose` (`contracts/package.json:95,96,108`), and its output moving to stderr is listed.

### Section 10 (what the projects change). Verdict: good with changes

- Add to "behaviour that changes": extra arguments go to the last command, and the D5 items above (sibling folders, library mode).
- Specify the migration script's scope: `package.json` scripts, `.kdl` args, `.sh` files, plain sh scripts that feed ldenv, and that it can be run more than once safely.

### Silent or unlisted breakages

1. **Library under a `-n` run** reloads the files with a different mode (D5, point 1). Silent.
2. **Sibling or unrelated folders under an ldenv-started session** now read the outer project's files (D5, point 4). Not listed.
3. **Extra arguments of multi-command sequences move from the first command to the last** after the migration. Not listed in section 10. No current caller passes any.
4. **`ENV_EXTRA_FILES` can be lost in nested runs**, depending on how control keys are specified (D5, point 3).
5. **A deliberately equal override (including empty) is ignored** in nested runs (D5, point 5).
6. **In watch mode, Ctrl+C stops the command but not ldenv** (section 8, point 1).
7. **An unmigrated `~~ @@` followed by a positional extra argument runs that argument as a command** (section 1, point 3).

### Other findings (facts in the doc)

- "They depend on `ldenv@^0.6.0`" is not true everywhere: catacombs pins `^0.3.11` (`package.json:9`) and mirror `^0.3.16` (`package.json:19`). The conclusion still holds, since a 0.x caret does not cross minor versions either way.
- "bleeps and mirror keep `SUBGRAPH_DEPLOY_KEY=` empty in `.env`": only `bleeps/.env:15` does. In mirror the variable is unset, so `@@SUBGRAPH_DEPLOY_KEY` (`subgraph/package.json:17`) fails anyway.

**Verdict: OK with notes.** Specify D5 points 1 to 4 and D1 points 1 to 3 before implementing.
