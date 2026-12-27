#!/usr/bin/env bash
# Makes a NEW folder that holds the example project, and prints its path. Nothing is ever deleted or overwritten:
# every run gets its own folder, and old ones stay until you remove them yourself.
#
# Works natively on Linux, macOS and Git Bash, no Docker needed:
#   dir="$(scripts/new-playground.sh)" && cd "$dir" && pi -e /path/to/tbound/src/pi/extension.ts
#
# TBOUND_PLAYGROUND_ROOT changes where the folders go (default: playground-runs/ in the tbound folder).
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
root="${TBOUND_PLAYGROUND_ROOT:-$here/playground-runs}"
dir="$root/$(date +%Y%m%d-%H%M%S)-$$"
mkdir -p "$dir"
sh "$here/scripts/seed-playground.sh" "$dir" >&2
echo "$dir"
