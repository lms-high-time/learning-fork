#!/bin/bash
# Checks out frappe's `ui/` package, and nothing else of frappe, at the version
# the stand runs. frontend/package.json links `@framework/ui` to
# ../../frappe/ui, so the target must sit next to the lms checkout.
#
#   fetch_framework_ui.sh <target-dir, named frappe>
#
# The version is read from bench_init.sh: one pin for the whole CI.
set -euo pipefail

target="$1"
rev=$(sed -n 's/^FRAPPE_REV=//p' "$(dirname "$0")/bench_init.sh")
[[ "$rev" =~ ^[0-9a-f]{40}$ ]] || { echo "no FRAPPE_REV in bench_init.sh" >&2; exit 1; }

git init --quiet "$target"
git -C "$target" remote add origin https://github.com/frappe/frappe
git -C "$target" sparse-checkout set ui
git -C "$target" fetch --quiet --depth 1 --filter=blob:none origin "$rev"
git -C "$target" checkout --quiet FETCH_HEAD
test -f "$target/ui/package.json"
