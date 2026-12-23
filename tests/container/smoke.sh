# Real sandbox checks, no model. Run with: scripts/container-test.sh tests/container/smoke.sh
# Each file runs in its own process: sandbox-runtime allows one session per process. One after the other: they look at /tmp.
cd /tmp/t && node --test --test-concurrency=1 tests/sandbox/*.ts
