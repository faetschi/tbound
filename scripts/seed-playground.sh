#!/bin/sh
# Copies the example project (seed/) into <dir>, but only when <dir> exists, is writable and is empty.
# It never overwrites and never deletes, so a folder that already holds anything is left alone.
# Plain POSIX shell, no Docker: the host scripts, the container entrypoint and CI all call this one file.
#   scripts/seed-playground.sh <dir>
# TBOUND_SEED=0 turns it off. TBOUND_SEED_DIR names another example project.
set -eu
dir="${1:?usage: seed-playground.sh <dir>}"
seed="${TBOUND_SEED_DIR:-$(cd "$(dirname "$0")/.." && pwd)/seed}"

[ "${TBOUND_SEED:-1}" = "0" ] && exit 0
[ -d "$dir" ] && [ -w "$dir" ] || exit 0
[ -z "$(ls -A "$dir")" ] || exit 0

cp -R "$seed"/. "$dir"/
echo "tbound: the folder was empty, added the example project to $dir" >&2
