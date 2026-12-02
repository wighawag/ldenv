# Review of spec/redesign.md, revision 5

By a reviewer agent briefed with the human's rule, 2026-12-02. Revision 6 answers it.

This was a read-only review. I ran no CLI, because only read and search tools were available.

### 1. Section 5: OVERRIDE vs BASE. Verdict: good with changes

**What works.**

- `ENV_OVERRIDE_FOLDER` is intuitive ("that folder decides").
- Its asymmetry with BASE is justified. Folder-first is the only order that equals nesting without any tracking (redesign.md:126).
- The trap that comes with it is clearly stated at :127 and in monorepo-env.md: a root `.env` beats a package's `.env.<mode>`.

**The "same values, direct or nested" claim (:126) is not true in general.** These cases differ:

- **a. Root ran without a mode.** Many root scripts give no mode:
  - mirror `contracts:compile`, `contracts:test`, `subgraph:deploy:local:watch` (mirror package.json:42-65)
  - catacombs `local_node` (package.json:51)

  The package then picks one, e.g. `ldenv -m localhost` in mirror's subgraph package.json:8-15. Nested, the root loaded no `.env.localhost`. Direct, the override is loaded "with the same mode" (:132), so the root's `.env.localhost` is included.
  - The spec also never says what a modeless context does. Does it fix "no mode"? Is the inner `-m localhost` then a conflict?
  - No root `.env.localhost` exists today, so no current value differs. The claim still needs a rule.

- **b. `ENV_EXTRA_FILES` declared at the root.** The root exports it as absolute paths. The inner ldenv reads it as a declaration from the environment (cli-spec 3.4), so the package's own `ENV_EXTRA_FILES` is replaced: nested, the package's extra files are not loaded; direct, they are. This matters for localup's planned root `dev/ports.env`.
- **c. Expansion.** Section 6 (:158) says `${X}` is "the value the command will receive". Direct with override, a root file's `${PORT}` or self-reference `PATH_EXTRA=${PATH_EXTRA}:x` would see package values. Nested, it cannot, because the root expanded alone.
  - The chain rule (:132, "what ldenv would give if run THERE") implies per-folder expansion, which agrees with nesting.
  - Section 6 must say this explicitly for override folders.
- **d. Watch mode.** Section 8 (:172) watches the override folder's files. Nested under an outer non-watch ldenv (bleeps `zellij` → `ldenv -d localhost zellij`, then web `ldenv -d localhost -w vite dev`), editing the root `.env` triggers a reload. That reload changes nothing, because the root values are stale environment from the outer run. Direct runs do pick up the edit.
  - Fix: do not watch, or warn for, override folders that are listed in `LDENV_CONTEXT` folders.
- **Same in both runs:** the environment winning, `@=`/assignments, and the library `loadEnv()` inside a command (values are already in `process.env`).

**BASE.**

- The tagline "fills in what I do not say" (:129) contradicts the rule. The base's `.env.sepolia` beats what the package _does_ say in `.env`. Rename it to "kind first, then the package", or justify why kind-first.
- Optional (P2): no project uses BASE or ldrun after the migration. Consider deferring both out of 0.8.

**P1: the BASE conflict check fires on ordinary same-package nesting (:131).**

- Example: a package with `ENV_BASE_FOLDER=..` runs `ldenv -m localhost pnpm generate @@MODE ~~ ...` (the pattern in mirror/bleeps subgraph). The outer run loaded `..`, so the inner `ldenv wait-on ...` in the same package errors.
- So does a `loadEnv()` in `hardhat.config.ts` under `ldenv hardhat ...` (stratagems contracts/hardhat.config.ts:11, if it adopts BASE).
- In this case the environment already holds the correctly merged result.
- Fix: error only when the base folder is in the context but the inner's own folder is not.

### 2. Chains, declarations, paths. Verdict: good with changes

- **"What ldenv would give if run THERE" (:132) cannot describe a base.** A base is interleaved file by file (:129), not contributed as a finished value set. Also undefined: a base folder that itself declares an override, and a package declaring both pointing at the same folder.
- **:133 contradicts itself.** "Not passed on as a value" vs "the command gets it as an absolute path".
  - If it is passed, a nested ldenv sees it in the environment and treats it as "yours". That extends a declaration to other packages (e.g. `pnpm --filter ../web` run from contracts).
  - With BASE, it triggers the conflict above.
  - When the declared folder is evaluated "as if run there", an environment declaration would also apply to that folder itself, giving a self-cycle.
  - Fix: environment declarations apply only to the starting folder, and the command always receives absolute paths.
- **Relative paths in the environment** are re-resolved per nested working directory (`pnpm --filter` changes it), unless ldenv always exports the absolute path. State it.
- **Not specified:**
  - a declared folder that does not exist (error or ignored?);
  - a folder reached twice (diamond), and whether it is de-duplicated;
  - what the library's `folder` option becomes. Today it _is_ `ENV_ROOT_FOLDER` (src/index.ts:111-136), and webhands uses it (packages/core/src/env-loading.ts:67).
  - where `defaultEnvFile` goes relative to override and base folders.

### 3. Mode of a chain. Verdict: good with changes

- **`-m` now errors in a chain (:144).** This contradicts :72 ("-m: the mode unless the caller gives one") and :203 ("Unchanged: ... -m").
  - Erroring is the safer choice (yielding silently would run `-m localhost` scripts in sepolia).
  - Keep the error, but fix the documentation of `-m` and remove it from "Unchanged".
- **"No surveyed script does" (:200) misses interactive shells inside sessions.**
  - catacombs and stratagems `zellij-remote*.kdl` panes end in `cd contracts; ${SHELL-bash}` (catacombs dev/zellij-remote.kdl:6-9). New zellij panes also inherit the server's environment, so `LDENV_CONTEXT` reaches them.
  - In mirror's `pnpm start` session (`ldenv -d localhost zellij`, package.json:82), these all error:
    - `pnpm contracts:deploy sepolia`
    - mirror contracts `docgen` (`ldenv -m default`, contracts/package.json:104)
    - catacombs `execute` (`-m localhost`)
  - These are loud and migratable. But list them, and put `unset LDENV_CONTEXT` in the error message.
- **The guard is bypassed in a chain.** The guard of `ldenv -n HARDHAT_NETWORK tsx @@` is listed as kept (:35). Inside any chain it is now satisfied by the context mode (:143). List it.
- **A modeless outer run is undefined** (see 1a).
- **Library, not specified:**
  - whether `loadEnv({mode})` that differs from the context throws (webhands passes `mode`);
  - whether the library writes `LDENV_CONTEXT` into `process.env`. If it does not, the BASE check and the mode lock are lost for ldenv runs spawned under it.

### 4. Migration of the four repos. Verdict: rethink the wording, the mechanism is fine

- **"Packages that the root runs into" is the wrong selector, and "add to their `.env`" is not enough.**
  - **mirror:**
    - `contracts` has no `.env`, but the root runs into it (`contracts:deploy` etc.). A file must be created.
    - `subgraph/.env` is correct to change.
    - `web` runs no ldenv, so the line there does nothing.
    - :128 says `web/.env.default` "keeps losing". Nothing loads that file (web/package.json:87-91 has no ldenv). The example is wrong.
  - **bleeps:**
    - `subgraph` holds no `.env` but needs the root's `SUBGRAPH_NAME`, `IPFS_URL` and `SUBGRAPH_DEPLOY_KEY`. A file must be created.
    - `booking-service` reads the root's `BOOKING_SERVICE_ETHEREUM_NODE` (generate.cjs:103), but the root reaches it without ldenv (package.json `booking-service:*`).
    - `contracts` and `web` share no keys with the root.
  - **catacombs and stratagems:** all five and four `ENV_ROOT_FOLDER` packages are correct.
- **Value changes that are not listed:**
  - mirror `cd subgraph && pnpm deploy sepolia`: `SUBGRAPH_NAME` goes from `conquest-eth/conquest-eth` to `conquest-sepolia`, plus `IPFS_URL` and `GRAPH_NODE_GRAPHQL`. This is an improvement, but unlisted.
  - **Empty placeholders at the root now beat package secrets in direct runs.** Root `.env` has `ETH_NODE_URI=`, `ETH_NODE_URI_mainnet=`, `MNEMONIC_MAINNET=` (mirror .env:38-44). Any of these keys in `subgraph/.env.local` or a future `contracts/.env.local` silently loses.
  - catacombs/stratagems: root `.env.local` now beats package `.env.<mode>` (with `ENV_ROOT_FOLDER` it lost).
  - The `.local` files are gitignored, so the survey could not see them. The migration script must diff values in the user's checkout, including `.local` files.
  - catacombs/stratagems `contracts/.env:1` comment ("the child folder's vars takes precedence") becomes false. The script should rewrite it.

### 5. monorepo-env.md. Verdict: good with changes

- "Every package that has an `.env` file" excludes packages that need root values but have no `.env` (mirror contracts, bleeps subgraph). Say "every package that runs ldenv; create `.env` with just this line if needed".
- "It does not matter whether you run from the root or inside the package" is false for watch mode (1d) and for modeless root scripts (1a). Qualify it.
- The Modes paragraph:
  - omits `-m`;
  - does not say a session started by `pnpm start` (if the template's start runs `ldenv ... zellij`) locks every pane and shell to its mode;
  - should give the escape: a fresh terminal or `unset LDENV_CONTEXT`.
- It should add that a root key set to _empty_ still wins.
- The BASE alternative inherits the same-package false error (section 1).

### 6. Other stale or inconsistent text

- :203 "Unchanged: `-m`, `ENV_EXTRA_FILES`": neither is unchanged in chains.
- :129 tagline vs rule (section 1).
- Section 6 (:158) vs the chain rule (1c).
- :133 contradiction (section 2).

## Silent or unlisted breakages

1. **Mirror and bleeps direct-run value changes are not listed.** :198 lists only catacombs and stratagems. Unlisted: mirror subgraph `SUBGRAPH_NAME` and others, and empty root placeholders overriding package `.local` secrets. The empty-placeholder case is silent.
2. **Packages without `.env` need a created file**, or direct runs keep differing silently (mirror contracts, bleeps subgraph and booking-service).
3. **Watch reloads of override files are no-ops in nested runs.** Silent.
4. **Root-declared `ENV_EXTRA_FILES` replaces the package's own in nested runs.** Silent, and the direct run differs.
5. **Errors not listed in section 10:**
   - `-m` or slot conflicts in session shells and new panes;
   - the `-n HARDHAT_NETWORK` guard bypassed in chains;
   - library `mode` option vs context (unspecified).

## Merge verdict

**OK with notes.** OVERRIDE plus a fixed chain mode is the right direction. Before adopting, fix:

- the BASE same-package check (P1);
- the modeless-outer rule and the expansion scope (P1);
- the migration selector and the section 10 listings (P1).

The rest is wording (P2).
