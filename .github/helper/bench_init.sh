#!/bin/bash
# Creates the test bench: frappe at the version the stand runs, plus payments.
# Shared by Server Tests (ci.yml) and UI Tests (install.sh), so both test the
# same frappe.
#
#   bench_init.sh <bench-dir> [extra `bench init` options]
#
# Why a pin: without --frappe-branch every run got the current frappe develop,
# and on 2026-12-08 develop merged random user IDs (frappe#47933, future v17) —
# the fork's tests failed by the hundred on code the stand doesn't run
# (lms-high-time/learning-services#924). CI must test what the stand serves.
#
# FRAPPE_BRANCH and FRAPPE_REV mirror the ARGs of the same names in
# lms-high-time/learning-services, deploy/bench.Dockerfile. Move them together,
# in the PR that moves the stand: a fork tested on another frappe proves
# nothing about the stand.
#
# FRAPPE_WATCH_BRANCH (env), when set, replaces the pin with the tip of that
# branch for frappe and payments alike. Only the scheduled frappe-develop.yml
# sets it: an early warning, not a PR gate.
set -euo pipefail

FRAPPE_BRANCH=version-16
FRAPPE_REV=3d1284c5fdb52207a516a49bbf2fd186cb43b3ab

FRAPPE_URL=https://github.com/frappe/frappe

bench_dir="$1"
shift

if [ -n "${FRAPPE_WATCH_BRANCH:-}" ]; then
	FRAPPE_BRANCH="$FRAPPE_WATCH_BRANCH"
	frappe_path="$FRAPPE_URL"
else
	# The stand checks that the branch tip IS its FRAPPE_REV and refuses to
	# build otherwise. CI builds from the pinned commit instead: version-16
	# moves several times a week, and a check failing on every frappe release
	# would keep the fork red for reasons unrelated to its PRs.
	#
	# `bench init` clones a branch, not a commit, and installs dependencies
	# right away — so it gets a local repo whose branch FRAPPE_BRANCH is the
	# pinned commit. Checking out the commit after init would install the
	# tip's dependencies first: a tip-only one that fails to install would
	# break the pinned run, one that installs would stay in the env. The
	# directory must be named `frappe`: bench names the app after it.
	frappe_path="$(mktemp -d)/frappe"
	git init --quiet "$frappe_path"
	git -C "$frappe_path" remote add origin "$FRAPPE_URL"
	git -C "$frappe_path" fetch --depth 1 origin "$FRAPPE_REV"
	git -C "$frappe_path" branch "$FRAPPE_BRANCH" FETCH_HEAD
fi

bench init "$bench_dir" --frappe-path "$frappe_path" --frappe-branch "$FRAPPE_BRANCH" "$@"
cd "$bench_dir"
git -C apps/frappe remote set-url upstream "$FRAPPE_URL"
echo "frappe: $(git -C apps/frappe log -1 --format='%H %s')"
if [ -z "${FRAPPE_WATCH_BRANCH:-}" ] && [ "$(git -C apps/frappe rev-parse HEAD)" != "$FRAPPE_REV" ]; then
	echo "frappe is not at FRAPPE_REV=$FRAPPE_REV" >&2
	exit 1
fi

# payments follows frappe's branch, as on the stand (its apps.json).
bench get-app --branch "$FRAPPE_BRANCH" https://github.com/frappe/payments
