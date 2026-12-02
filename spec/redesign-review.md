# Review of spec/redesign.md, revision 1

By a reviewer agent (read-only, source and repos only), 2026-12-02. Revision 2 of the proposal answers it (see its last section).

I had no shell tool, so I never ran `node dist/cli.cjs`. Everything below comes from reading the source and grepping `~/dev/github/wighawag/*` (package.json, _.kdl, _.sh, .env\*). Nothing was written.

**Short answer:** do not adopt D1 or D5 as written. Each one breaks real scripts the doc says will keep working, and section 10's claim of "Values: none today" is wrong.

### Today's-behaviour claims (spot-checked, mostly correct)

- The slot beats `-m` (`args.ts:135`). `-m` ignores `$MODE` (`index.ts:170`). `--git` overrides `-d` (`cli.ts:21-27`). `ldenv a ~~ b` runs `a b` (`args.ts:262-264`). Extra arguments go to the first command. Empty arguments are dropped (`args.ts:232`). An empty variable is an error (`args.ts:197`). An `@=` assignment is visible to later arguments (`args.ts:227`, applied in sequential `map`). The watcher is recursive with a basename filter (`watcher.ts:99-108`). `[ldenv] Running:` is always printed on stdout in watch mode (`cli.ts:105`). All confirmed.
- **Wrong: "The surveyed projects have no root `.env`" (§5a).** Root `.env` files exist in `bleeps/` (plus `.env.demo`), `catacombs/`, `stratagems/` and `mirror-etherplay-conquest-eth/` (plus 11 `.env.<mode>` files). All of them run ldenv from the root into sub-packages.
- **Count off: "`@:` forms: 8 uses in 4 repos".** I found 4 uses in 3 repos:
  - `catacombs/indexer/package.json:42`
  - `catacombs/package.json:64`
  - `stratagems/package.json:57`
  - `bleeps/booking-service/package.json:9`
- **Missing from the survey: library users.** `loadEnv` is imported in more than 15 places, for example `stratagems/contracts/hardhat.config.ts`, which runs inside `ldenv hardhat`. `defaultEnvFile` is used in 5 (`faucet`, `missiv` ×2, `purgatory`-style templates, `conquest-demo`). §5's precedence list leaves out `defaultEnvFile` (`index.ts:190`).

### Verdict per decision

**D1, slot, extra arguments, sequences: disagree as written.**

- **Breaks catacombs and stratagems.** `catacombs/package.json:49`: `"_contracts:deploy": "pnpm run --filter ./contracts deploy $MODE  ~~ pnpm run export -n $MODE ... ~~"` is a plain sh script, called by `contracts:deploy: ldenv -d localhost pnpm _contracts:deploy @@` (`:88`).
  - The inner `contracts/package.json:70` (`ldenv hardhat --network @@MODE deploy @@`) therefore receives `@@ localhost ~~ pnpm run export ... ~~`.
  - Today the `~~` after the slot splits the sequence. With the proposed rule ("a `~~` after it is an ordinary argument") hardhat receives `~~ pnpm run export ...` as arguments.
  - The same happens in `:48` (deploy:watch, through `deploy:dev`) and in `stratagems/package.json:43-44,75,77`.
- **`--` is no longer handled.** Today `@@ --` drops both tokens and leaves the mode alone (`args.ts:135-138`). Under the "starts with `-` means not a mode" rule, `--` would be forwarded to the command. Say explicitly that a leading `--` after the slot is consumed.
- **Closed sequences with no slot become ambiguous.** In `faucet/platforms/cf-worker/package.json:33-34`, `template-agnositic-server/.../cf-worker:33` and `push-notification-server/.../cf-worker:33`, pnpm-appended arguments land after the final `~~`. Today they go to the first command (`args.ts:262-264`). If `~~` is a pure separator, `pnpm init-db:local --foo` starts a command named `--foo`. Define this: tokens after a trailing `~~` are extra arguments, not a new command.
- **Holes:**
  - An empty caller mode (`pnpm deploy ""`), which today is ignored silently.
  - What the slot means with `-P` (listed as problem 1e, but no rule given).
  - Moving extra arguments from first to last command is unverifiable against callers. `docgen` and `contracts:build` would send `--flags` to a different program.
- **Smallest fix:** keep the `-`-prefix rule. Keep `~~` as a separator even inside the caller's arguments (today's behaviour, which catacombs/stratagems rely on). Consume `--`. Send extra arguments to the command just before the slot.

**D2, mode resolution: agree with changes.**

- Removing `MODE_ENV` also removes `useModeEnv` from the library API: say so.
- "No error when no mode" drops a guard. `ldenv -n HARDHAT_NETWORK tsx @@` (about 15 repos) would run with `HARDHAT_NETWORK` unset instead of failing. Consider an opt-in `--require-mode`.
- For 2c, state that ldenv's mode variable beats a `MODE` key in a file. Today it is written after loading (`index.ts:282`).
- Keep the special case where mode `local` loads only `.env` and `.env.local`. It is not mentioned.

**D3, `@@` substitution: agree with changes.**

- **Real fix:** `stratagems/indexer/package.json:35` (`--db file:./data/@@MODE.db`) is broken today because it looks up `MODE.db`. The new name rule fixes it.
- **Do not drop "empty is an error" silently.**
  - `bleeps/subgraph/package.json:18` and `mirror-etherplay-conquest-eth/subgraph/package.json:17` pass `--deploy-key=@@SUBGRAPH_DEPLOY_KEY`.
  - `bleeps/.env:15` sets `SUBGRAPH_DEPLOY_KEY=` empty on purpose, with the comment "Set in .env.local". Today that fails fast; after D3 it deploys with an empty key.
  - Offer `@@{X:?}`, or keep empty-means-error by default with `@@{X-}` to allow empty.
- **Computed names must not be limited to the identifier grammar.** Modes contain `-` (`mirror .env.celo-sepolia-testnet`), so `@@{ETH_NODE_URI_@@MODE}` resolves to `ETH_NODE_URI_celo-sepolia-testnet`.
- **Brace grammar needs rules for:**
  - `,` inside defaults (`@@{A,B:-x,y}`).
  - `}` inside defaults.
  - Escaping a literal `@@` (needed for nested ldenv).
  - `@@` followed by a non-name character.
- **Not dropping empty arguments changes two commands.** `catacombs/package.json:64` (`-n @@...@:''@: -d ...`) and `stratagems/package.json:57` currently produce a dangling `-n`. They will now pass `-n ''`. Probably better, but it is a change and is not listed.

**D4, `NAME=value` before the command: agree with changes.**

- All 43 `@=` uses are `HARDHAT_FORK`/`HARDHAT_NETWORK`=`@@MODE` inside the first command, so moving them to the front gives the same result. I found no `@=` inside a later command of a sequence.
- **Specify when it is evaluated:** after the slot and file loading, since `@@MODE` may come from the slot.
- **Specify whether** an assignment can set `MODE`, the `-n` variable, `ENV_ROOT_FOLDER` or `ENV_EXTRA_FILES`. Recommend that it cannot, or error.
- **Specify whether** it is visible to `${X}` in `.env` (recommend no) and to `@@X` in the arguments (recommend yes).
- **Specify** what happens with `-P`, and whether options may come after assignments.
- `--` should end the assignments, for a command whose name contains `=`.

**D5, `LDENV_FILE_KEYS`: disagree.** The surprise it fixes is the behaviour two repos rely on.

- **mirror-etherplay-conquest-eth breaks.** Root `subgraph:deploy sepolia` → outer ldenv loads `.env.sepolia` (`SUBGRAPH_NAME=conquest-sepolia`, remote `IPFS_URL`) → inner `subgraph/package.json:17` ldenv.
  - Today the outer values win. Under D5, `subgraph/.env` wins (`SUBGRAPH_NAME=conquest-eth/conquest-eth`, `IPFS_URL=http://127.0.0.1:5001`).
  - Result: a deploy to the wrong subgraph, through the local IPFS.
- **catacombs and stratagems change value.** Root `.env` has `ETH_NODE_URI_localhost=http://localhost:8545`; `contracts/.env` has `http://127.0.0.1:8545`. Under D5, every root ldenv → contracts ldenv chain switches value. `localhost` vs `127.0.0.1` matters on Node ≥17 (IPv6).
- **The design is also underspecified:**
  - A script that re-exports a listed key between two ldenv levels (`sh -c 'FOO=x pnpm ...'`) is then wrongly treated as file-derived.
  - The library `loadEnv` inside `ldenv hardhat` would have to honour the variable too.
  - Control keys propagate. Today `ENV_ROOT_FOLDER=..` from a file is exported and re-read relative to the child's working directory.
- **Fix:** keep "outer wins". If isolation is wanted, make it opt-in. If D5 is kept, store key plus value fingerprint, and export control keys as absolute paths, as `ENV_EXTRA_FILES` already is (`index.ts:298-302`).

**D6, order-independent expansion: agree with changes.**

- Define self-reference. `FOO=${FOO}:x` in `.env.local` over `.env`'s `FOO` would be reported as a cycle, but users expect it to append to the lower-precedence value.
- The "958 values, 0 differ" measurement is single-level only. It says nothing about nested runs (see D5).
- The library rewrite must keep the current side effect of writing into `process.env`, because library users rely on it.

**D7, `.env` parsing: agree.**

**D8, watch mode: agree with changes.**

- The doc lists "the restart signals only the direct child" as a problem, then keeps it. The e2e comment in `jolly-roger/scripts/run-e2e-tests.sh:89-93` describes the orphan this causes. Signal the process group on Unix and use a job object on Windows.
- Recompute the watch set on every reload, since `ENV_ROOT_FOLDER` and `ENV_EXTRA_FILES` can change.
- Debounce reloads.

**D9, output, errors, exit codes: agree with changes.**

- I found no script reading ldenv's stdout. Moving its messages to stderr is safe.
- Note the current bug at `executor.ts:151`: a command killed by a signal exits 0.
- The doc does not cover Windows: there is no `exec`; `.cmd` shims (`pnpm`, `hardhat`, `vite`) need `PATHEXT` lookup and cmd.exe escaping, which cross-spawn does today; and SIGHUP/SIGQUIT do not exist.

### Breakages the doc does not list

1. catacombs and stratagems `contracts:deploy` / `contracts:deploy:watch`: `~~` after the slot (D1).
2. mirror-etherplay-conquest-eth `subgraph:deploy <mode>` uses the wrong `SUBGRAPH_NAME` and `IPFS_URL` (D5).
3. catacombs and stratagems: `ETH_NODE_URI_localhost` changes value in nested runs (D5). This contradicts §10 "Values: none".
4. bleeps and mirror: an empty `SUBGRAPH_DEPLOY_KEY` no longer fails (D3).
5. `pnpm <slot-script> -- args` forwards a literal `--` (D1).
6. Single-command closed sequences with pnpm-appended arguments (faucet, template-agnositic-server, push-notification-server `init-db`) (D1).
7. `-n ''` instead of a dropped argument in catacombs and stratagems `indexer:index` (D3).

### Other findings

- None of these repos breaks until it is bumped: they depend on `ldenv` `^0.6.0`, which a 0.x caret will not upgrade to 0.8. The migration script can therefore also rewrite catacombs/stratagems `_contracts:*` into one ldenv sequence, but note the working-directory difference: today `pnpm run export` runs inside `contracts/`.
- The zellij panes (`command="ldenv"` with `args "pnpm" "contracts:deploy:watch" "@@MODE" "--ts" ...`, 11 repos) are unaffected by D1, D3 and D4. They depend on `MODE` being inherited from the outer `ldenv -d localhost`, which D2 keeps.

**Merge verdict: BLOCK on D1 (the `~~`-after-slot rule) and D5.** The rest is OK with the notes above.
