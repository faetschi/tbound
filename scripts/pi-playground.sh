#!/usr/bin/env bash
# Starts Pi in the compose.yml container on a NEW playground folder, so every manual test begins from the
# same example project and nothing from an earlier test is in the way. Nothing is deleted.
#   scripts/pi-playground.sh                          a new folder
#   scripts/pi-playground.sh playground-runs/<name>   go back to an earlier folder
# Without Docker, see scripts/new-playground.sh.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
cd "$here"
dir="${1:-$(bash "$here/scripts/new-playground.sh")}"
[ -d "$dir" ] || { echo "no such folder: $dir" >&2; exit 2; }
# Compose needs an absolute path. In Git Bash, pwd -W gives the Windows form (C:/...).
abs="$(cd "$dir" && { pwd -W 2>/dev/null || pwd; })"
echo "Pi works on: $abs" >&2
PROJECT="$abs" docker compose run --rm pi
