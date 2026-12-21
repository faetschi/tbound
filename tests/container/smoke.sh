# Real sandbox checks, no model. Run with: scripts/container-test.sh tests/container/smoke.sh
# Each file runs in its own process: sandbox-runtime allows one session per process.
cd /tmp/t && node --test tests/sandbox/*.ts
