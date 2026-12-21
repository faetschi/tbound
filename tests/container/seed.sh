# The example-project scripts. Plain shell, so this runs natively on Linux (CI) and inside the container:
#   TBOUND_SCRIPTS="$PWD/scripts" sh tests/container/seed.sh          (native)
#   scripts/container-test.sh tests/container/seed.sh                 (container)
SC="${TBOUND_SCRIPTS:-/opt/tbound/scripts}"
fail=0
check() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }

d=$(mktemp -d); sh "$SC/seed-playground.sh" "$d" 2>/dev/null
check "an empty folder gets hello.js" '[ -f "$d/hello.js" ]'
echo changed > "$d/hello.js"; sh "$SC/seed-playground.sh" "$d" 2>/dev/null
check "a second run never overwrites" '[ "$(cat "$d/hello.js")" = changed ]'

d2=$(mktemp -d); echo mine > "$d2/mine.txt"; sh "$SC/seed-playground.sh" "$d2" 2>/dev/null
check "a folder with files is left alone" '[ -f "$d2/mine.txt" ] && [ ! -e "$d2/hello.js" ]'

d3=$(mktemp -d); TBOUND_SEED=0 sh "$SC/seed-playground.sh" "$d3" 2>/dev/null
check "TBOUND_SEED=0 does nothing" '[ -z "$(ls -A "$d3")" ]'

sh "$SC/seed-playground.sh" "$d3/missing" 2>/dev/null
check "a missing folder is not created" '[ ! -e "$d3/missing" ]'

root=$(mktemp -d); p1=$(TBOUND_PLAYGROUND_ROOT="$root" bash "$SC/new-playground.sh" 2>/dev/null)
p2=$(TBOUND_PLAYGROUND_ROOT="$root" bash "$SC/new-playground.sh" 2>/dev/null)
check "new-playground makes a seeded folder" '[ -f "$p1/hello.js" ]'
check "every run gets its own folder" '[ "$p1" != "$p2" ] && [ -f "$p2/hello.js" ]'

d4=$(mktemp -d)
if [ -x /opt/tbound/scripts/docker-entrypoint.sh ]; then
  out=$(TBOUND_WORKSPACE="$d4" /opt/tbound/scripts/docker-entrypoint.sh echo ok 2>/dev/null)
  check "the entrypoint seeds, then runs the command" '[ "$out" = ok ] && [ -f "$d4/hello.js" ]'
fi
exit $fail
