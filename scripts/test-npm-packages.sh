#!/usr/bin/env bash
# Check the npm packaging end to end on this machine (Linux x86_64 only): pack
# target/release/{ldenv,ldrun} as a cargo-dist archive would, assemble the packages
# with scripts/npm-packages.mjs, install them into a temp project with npm, and check
# that the library loads, and that `ldenv` runs the command IN PLACE of Node (the
# command has the launcher's pid, no Node left), and `ldrun` works.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
if [ "$(uname -s) $(uname -m)" != "Linux x86_64" ]; then
  echo "skipped: only checked on Linux x86_64"
  exit 0
fi
bin="${LDENV_TARGET_DIR:-$root/target/release}"
for b in ldenv ldrun; do
  [ -x "$bin/$b" ] || { echo "no $bin/$b (run: cargo build --release)" >&2; exit 1; }
done
[ -f "$root/dist/index.cjs" ] || { echo "no dist/ (run: pnpm build)" >&2; exit 1; }

work="$(mktemp -d)"
pid=""
cleanup() {
  [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

version="$("$bin/ldenv" --version | awk '{print $2}')"
a="$work/artifacts/ldenv-x86_64-unknown-linux-musl"
mkdir -p "$a"
cp "$bin/ldenv" "$bin/ldrun" "$a/"
tar -cJf "$work/artifacts/ldenv-x86_64-unknown-linux-musl.tar.xz" -C "$work/artifacts" ldenv-x86_64-unknown-linux-musl

node "$root/scripts/npm-packages.mjs" --version "$version" --artifacts "$work/artifacts" --out "$work/out" --targets x86_64-unknown-linux-musl >/dev/null
for dir in "$work/out"/*; do (cd "$dir" && npm pack --silent --pack-destination "$work" >/dev/null); done

mkdir "$work/project"
cd "$work/project"
npm init -y >/dev/null
# npm pack names the tarball of the scoped @ldenv/linux-x64 `ldenv-linux-x64-<version>.tgz`
npm install --silent --no-audit --no-fund "$work/ldenv-linux-x64-$version.tgz" "$work/ldenv-$version.tgz"
[ -x node_modules/@ldenv/linux-x64/bin/ldenv ] || { echo "@ldenv/linux-x64 is not installed" >&2; exit 1; }
[ "$(node -p 'require("ldenv/package.json").optionalDependencies["@ldenv/linux-x64"]')" = "$version" ] || { echo "ldenv does not depend on @ldenv/linux-x64@$version" >&2; exit 1; }

[ "$(./node_modules/.bin/ldenv --version)" = "ldenv $version" ] || { echo "unexpected ldenv --version" >&2; exit 1; }
[ "$(./node_modules/.bin/ldrun --version)" = "ldrun $version" ] || { echo "unexpected ldrun --version" >&2; exit 1; }

printf 'GREETING=hello\n' > .env
[ "$(./node_modules/.bin/ldenv printenv GREETING)" = "hello" ] || { echo "ldenv did not load .env" >&2; exit 1; }
[ "$(./node_modules/.bin/ldrun -m x printenv MODE)" = "x" ] || { echo "ldrun did not set MODE" >&2; exit 1; }
[ "$(node -e 'console.log(require("ldenv").loadEnv().GREETING)')" = "hello" ] || { echo "the library (cjs) failed" >&2; exit 1; }
[ "$(node --input-type=module -e 'import {loadEnv} from "ldenv"; console.log(loadEnv().GREETING)')" = "hello" ] || { echo "the library (esm) failed" >&2; exit 1; }

./node_modules/.bin/ldenv sleep 30 &
pid=$!
sleep 1
comm="$(cat "/proc/$pid/comm")"
[ "$comm" = "sleep" ] || { echo "the launcher's pid runs '$comm', not the command" >&2; exit 1; }
children="$( (pgrep -P "$pid" || true) | wc -l)"
[ "$children" = "0" ] || { echo "unexpected child processes" >&2; exit 1; }
kill -TERM "$pid"
pid=""
echo "npm packages OK: the library loads (cjs, esm); \`ldenv sleep\` becomes sleep itself (no Node, no ldenv left); ldrun works"
