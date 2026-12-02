#!/usr/bin/env bash
# ONE-TIME, run by a maintainer: create the per-platform npm packages
# (`@ldenv/linux-x64`, ...) as empty 0.0.0 placeholders, so that a trusted
# publisher (OIDC) can be registered for each of them on npmjs.com before the
# first release. Needs `npm login` as a member of the `@ldenv` npm org with
# publish rights. Scoped packages are private by default: they are published
# with `--access public`. Already existing packages are skipped. Nothing else
# is published.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

for name in $(node -p "require('$root/npm/platforms.json').filter(p => p.npm !== false).map(p => p.package).join(' ')"); do
  if npm view "$name" version >/dev/null 2>&1; then
    echo "$name exists, skipping"
    continue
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
  npm publish --access public "$dir"
done

echo
echo "Now add a trusted publisher on npmjs.com for each package (ldenv and the ones above):"
echo "  GitHub Actions, wighawag/ldenv, workflow release.yml (and publish-npm.yml if npm asks for the called workflow)."
