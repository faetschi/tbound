#!/bin/sh
# Container only: if /workspace is empty (a new playground, or the lab's in-memory folder), give it the example
# project, then run the command. Never overwrites. TBOUND_SEED=0 turns it off.
sh /opt/tbound/scripts/seed-playground.sh "${TBOUND_WORKSPACE:-/workspace}" || true
exec "$@"
