#!/usr/bin/env bash
# ONE-TIME, run by a maintainer: create the per-platform npm packages
# (`@ldenv/linux-x64`, ...) as empty 0.0.0 placeholders, so that a trusted
# publisher (OIDC) can be registered for each of them on npmjs.com before the
# first release. Needs `npm login` as a member of the `@ldenv` npm org with
# publish rights. Scoped packages are private by default: they are published
# with `--access public`. Already existing packages are skipped. Nothing else
# is published.
#
# usage: bash scripts/npm-bootstrap.sh [<package>...]
#   With package names (e.g. `@ldenv/windows-x64`), only those are created;
#   without, every platform package of npm/platforms.json.
#
# Publishes are paced: a burst of near-identical placeholders can trip npm's
# spam filter (a name refused that way may only be accepted much later). The
# script waits LDENV_BOOTSTRAP_DELAY seconds (default 300) between two
# publishes, and stops at the first refusal. Rerun it later: it skips the
# names that already exist.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
delay="${LDENV_BOOTSTRAP_DELAY:-300}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

known="$(node -p "require('$root/npm/platforms.json').filter(p => p.npm !== false).map(p => p.package).join(' ')")"
if [ "$#" -gt 0 ]; then
  for name in "$@"; do
    case " $known " in
      *" $name "*) ;;
      *) echo "unknown package $name (known: $known)" >&2; exit 2 ;;
    esac
  done
  names="$*"
else
  names="$known"
fi

published=0
for name in $names; do
  if npm view "$name" version >/dev/null 2>&1; then
    echo "$name exists, skipping"
    continue
  fi
  if [ "$published" -gt 0 ] && [ "$delay" -gt 0 ]; then
    echo "waiting ${delay}s before the next publish (LDENV_BOOTSTRAP_DELAY)"
    sleep "$delay"
  fi
  dir="$work/${name//\//-}"
  mkdir -p "$dir"
  cat >"$dir/package.json" <<JSON
{
  "name": "$name",
  "version": "0.0.0",
  "description": "Placeholder: the ldenv binary package, published by the release workflow",
  "license": "MIT",
  "repository": {"type": "git", "url": "git+https://github.com/wighawag/ldenv.git"}
}
JSON
  echo "# $name" >"$dir/README.md"
  if ! npm publish --access public "$dir"; then
    echo >&2
    echo "npm refused $name: stopping here. Rerun later (existing names are skipped)." >&2
    exit 1
  fi
  published=$((published + 1))
done

echo
echo "Now add a trusted publisher on npmjs.com for each package (ldenv and the ones above):"
echo "  GitHub Actions, wighawag/ldenv, workflow release.yml (and publish-npm.yml if npm asks for the called workflow)."
