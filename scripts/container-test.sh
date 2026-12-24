#!/usr/bin/env bash
# Run a test inside a fresh tbound-pi container that has NO host folders mounted.
# Nothing from your machine can be changed by the test: the project it works on lives in the container's /tmp,
# and the container is deleted afterwards.
#
#   scripts/container-test.sh tests/container/smoke.sh
#   ANTHROPIC_API_KEY=... TBOUND_TEST_PROVIDER=anthropic TBOUND_TEST_MODEL=claude-haiku-5-5:high \
#     scripts/container-test.sh tests/live/basic.sh
#
# Tunables: TBOUND_TEST_ENV (variable names passed in if set; default: provider keys and test settings),
# TBOUND_CPUS, TBOUND_MEMORY, TBOUND_PIDS (default 2, 4g, 512), TBOUND_TEST_DOCKER_ARGS (extra docker run options).
# Docker on Linux, unlike Docker Desktop, needs TBOUND_TEST_DOCKER_ARGS="--security-opt systempaths=unconfined":
# it hides parts of /proc, and then the sandbox cannot mount its own.
set -euo pipefail
cd "$(dirname "$0")/.."

test_script="${1:?usage: scripts/container-test.sh <test script>}"
[ -f "$test_script" ] || { echo "no such test script: $test_script" >&2; exit 2; }

docker compose build -q pi >/dev/null

# Only these variables cross into the container, and only if they are set. Values never touch a file.
env_args=()
for name in ${TBOUND_TEST_ENV:-ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN OPENROUTER_API_KEY TBOUND_TEST_PROVIDER TBOUND_TEST_MODEL}; do
  if [ -n "${!name:-}" ]; then env_args+=(-e "$name"); fi
done

# The test runs as: guard first (aborts on any host mount), then the test's files, then the test.
# Files the test needs from tests/ are sent through stdin, never mounted.
{
  cat tests/container/guard.sh
  echo 'mkdir -p /tmp/t/tests && ln -s /opt/tbound/src /tmp/t/src'
  for f in tests/sandbox/*.ts; do
    printf "mkdir -p /tmp/t/%s && cat > /tmp/t/%s <<'__TBOUND_FILE__'\n" "$(dirname "$f")" "$f"
    cat "$f"
    printf '__TBOUND_FILE__\n'
  done
  cat "$test_script"
} | MSYS_NO_PATHCONV=1 docker run --rm -i "${env_args[@]}" \
  --security-opt seccomp=unconfined --security-opt apparmor=unconfined --security-opt no-new-privileges:true \
  --cpus "${TBOUND_CPUS:-2}" --memory "${TBOUND_MEMORY:-4g}" --pids-limit "${TBOUND_PIDS:-512}" \
  ${TBOUND_TEST_DOCKER_ARGS:-} tbound-pi sh -s
