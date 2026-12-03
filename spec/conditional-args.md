# Conditional and list arguments (design)

Status: accepted (option A, chosen by the human on 2026-12-03), then revised in 0.10: lists are separated by `/` and the markers are `@@~` (drop) and `@@...` (split), because bash, the `sh` of package.json scripts on macOS and NixOS, brace-expands `{a,b}`, and `?` and `*` are globs (`spec/shell-safe-syntax.md`). This file keeps the 0.9 forms as they were designed. The normative text is `spec/ldenv.md` section 5; this file records the reasons and the options considered.

## The problem

In 0.8 every argument that contains `@@` gives exactly one argument (`spec/ldenv.md` section 5: "No argument is ever dropped"). A script therefore cannot add a flag for some modes only. Found while running forge scripts through ldenv in template-ethereum-contracts: `forge script ... --broadcast` needs `--skip-simulation` on live networks but not on localhost, and today the template passes it always. `@@{X-}` gives an empty argument (`""`), which forge rejects.

Wanted:

1. **Dropping**: an explicit form whose argument is omitted when the reference is empty. Existing forms keep their meaning (an empty result stays an empty argument).
2. **Lists**: a form that turns one value into several arguments (`FORGE_FLAGS="--skip-simulation --slow"` gives two; empty gives none).
3. **Conditions**: equality and inequality against one value or a list of values, so the common case needs no extra variable ("`--skip-simulation` unless MODE is localhost"), and the `:+` / `+` forms of the files.

## Recommended syntax (option A)

Two markers right after `@@`, and two new operators inside `@@{...}`.

```bash
# conditions: alt text when the test holds, else empty
@@{MODE!=localhost:+--skip-simulation}       # unless MODE is localhost
@@{MODE==localhost,memory:+--slow}           # when MODE is one of the list
@@{FORK_URL:+--fork}                         # set and non-empty (as in files)
@@{FORK_URL+--fork}                          # set, even empty (as in files)

# dropping: the whole argument goes away when the marked reference is empty
@@?{MODE!=localhost:+--skip-simulation}      # the forge case
--fork-url=@@?FORK_URL                       # no --fork-url= at all when FORK_URL is unset or empty

# lists: the value split on whitespace into arguments (none when empty)
@@*FORGE_FLAGS                               # "--skip-simulation --slow" gives 2 arguments
@@*{FORGE_FLAGS_@@MODE,FORGE_FLAGS}          # per mode, with a fallback
@@*{MODE!=localhost:+--skip-simulation --slow}
```

The forge script of the template becomes:

```json
"deploy": "ldenv forge script script/Deploy.s.sol --rpc-url @@RPC_URL --broadcast @@?{MODE!=localhost:+--skip-simulation} @@"
```

### Grammar

Changes to `spec/ldenv.md` section 5 (new parts marked NEW):

```
reference  := "@@" marker? (name | "{" template "}")
marker     := "?" | "*"                                  NEW
name       := [A-Za-z_][A-Za-z0-9_]*
template   := names [ tail ]
names      := built ("," built)*                         (as today: name characters and nested references)
tail       := ":-" text | "-" text                       (as today)
            | ":+" text | "+" text                       NEW
            | ("==" | "!=") values ":+" text             NEW
values     := value ("," value)*
value      := (any character except "," ":" "}" | nested reference)*
text       := characters up to the matching "}" (nested @@{ counted), substituted only when used
```

### Meaning

- **The tested value** of a name list is, as today, the first name whose variable is set and non-empty. For `+` (no colon), the first name that is set, even empty.
- `@@{A,B:+alt}`: `alt` when some name is set and non-empty, else empty. `@@{A,B+alt}`: `alt` when some name is set, else empty. Never an error.
- `@@{A,B==v1,v2:+alt}`: `alt` when the tested value (empty when none is set) equals one of `v1`, `v2` exactly (case-sensitive); else empty. `!=`: `alt` when it equals none of them. Never an error for an unset variable: `@@{MODE!=localhost:+x}` gives `x` when MODE is unset. A comparison without `:+alt` is an error (`@@{MODE==x}` would only ever give an empty string or `x`, which is a confusing way to write a test). Values may contain nested references (`@@{MODE==@@LOCAL_MODE:+x}`) and an empty value (`@@{X==:+x}` tests for empty).
- **`@@?`, drop**: the argument that contains a `@@?` reference is dropped when that reference produces an empty string. A `@@?` reference with no value and no default produces the empty string instead of the "is not set" error. With several `@@?` references in one argument, any empty one drops it. Plain references in the same argument keep their rules (`--x=@@?A/@@B` still fails when B is unset).
- **`@@*`, split**: the argument must be exactly one `@@*` reference (`@@*X`, `@@*{...}`), with no text around it: else an error, because `--flag=@@*X` with two words has no obvious meaning. The value is split on runs of ASCII whitespace (space, tab, line feed, form feed, carriage return); leading and trailing whitespace are ignored; there is no quoting and no escaping, so a word cannot contain whitespace (use a separate argument for such a value). An empty or all-whitespace value gives no argument. Like `@@?`, a missing value gives no argument (no error).
- Every form that exists today keeps its meaning: an empty result of `@@{X-}`, `@@{X:-}`, `@@{X:+y}` stays an empty argument unless marked.

### Errors

- `@@*` with text around it, or two `@@*` in one argument: `ldenv: in "<arg>": @@* must be the whole argument`.
- `@@?` or `@@*` in an assignment value (`NAME=@@?X`): `ldenv: in "<arg>": @@? and @@* are for command arguments, not assignments`.
- A comparison without `:+`: `ldenv: in "<arg>": a comparison needs :+text (@@{X==a:+text})`.
- `@@?` / `@@*` not followed by a name or `{`: the existing "must be followed by a name or {...}" error.
- The "unexpected character" message lists the new operators.

### Interactions

- **Command splitting `~~` and the slot**: both happen on the arguments as written, before any substitution (as today). A `~~` or `@@` produced by `@@*` is an ordinary argument, never a separator or a slot. Only the exact argument `@@` is the slot; `@@?` and `@@*` alone are errors.
- **Mode**: references see the resolved mode variable, as today, so `@@{MODE!=localhost:+...}` uses the mode given after the slot. `-n NET` makes the mode variable `NET`: write `@@{NET!=localhost:+...}`.
- **The command name** is not substituted (as today), so a marker in the first word is literal.
- **`-P`**: no substitution at all; markers are passed literally.
- **`ldrun`**: same code, same forms.
- **The library** (`loadEnv`) does no argument substitution: unaffected. File expansion (`${...}`) is unchanged: `==` / `!=` are not added to files (a file can compute a value with `${X:+...}` already; comparisons in files can come later if needed).
- **Windows**: arguments are passed as separate argv entries, no shell involved; the split rule is the same on every platform. In `package.json` scripts, npm and pnpm run `sh` on Unix and `cmd.exe` on Windows; neither treats `?`, `*`, `!`, `=` specially in a way that matters here (`sh` would only glob `@@*X` if a file named like `@@...X` existed). Interactive shells: quote the argument (`'@@?{MODE!=localhost:+--skip-simulation}'`), as already needed for `@@{A,B}` in bash (brace expansion); zsh reports "no matches found" for an unquoted `@@*X`.
- **`--verbose`** shows the final arguments, so a dropped argument is visible by its absence.

## Other options considered

**Option B: flags inside the braces.** `@@{?MODE!=localhost:+--skip-simulation}`, `@@{*FORGE_FLAGS}`, `@@{?FORK_URL}`. Same semantics; always needs braces; the marker sits next to the operators, which reads a little busier. No difference for shells (the characters are the same). Slightly more consistent with "all syntax lives in `@@{...}`".

**Option C: named functions.** `@@if{MODE!=localhost}{--skip-simulation}`, `@@words{FORGE_FLAGS}`, `@@opt{FORK_URL}`. Self-describing and glob-free, but a second, unrelated syntax next to `@@{...}`, longer, and further from the shell forms `${X:+alt}` that `@@{...}` mirrors.

**Rejected:** making `:+` drop automatically when empty (an implicit rule that differs from `:-` and `-`, and differs from the same form in files); shell-like quoting in `@@*` values (a second quoting layer inside a value already quoted by the env file and the script; whitespace splitting covers flag lists, which is the use case).
