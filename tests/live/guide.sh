# Drives the steps of demo.md that need a person at the keyboard (edit conflict, deletion, off, fail closed)
# through the real Pi screen. Run only through scripts/container-test.sh (no host mounts), with
# TBOUND_TEST_PROVIDER, TBOUND_TEST_MODEL and that provider's key set.
: "${TBOUND_TEST_PROVIDER:?set TBOUND_TEST_PROVIDER}" "${TBOUND_TEST_MODEL:?set TBOUND_TEST_MODEL}"
fail=0
screen() { tmux capture-pane -p -t pi; }
check() { if screen | grep -q -- "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }
ok() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }
show() { echo "────── screen: $1"; screen | grep -v '^\s*$' | tail -n "${2:-10}"; }
wait_for() { i=0; while ! screen | grep -q -- "$1"; do i=$((i + 1)); [ $i -gt "${2:-60}" ] && return 1; sleep 2; done; }
wait_file() { i=0; while ! eval "$1"; do i=$((i + 1)); [ $i -gt "${2:-45}" ] && return 1; sleep 2; done; }
send() {
  tmux send-keys -t pi -l "$1"; sleep 0.5; tmux send-keys -t pi Enter; sleep 1
  head=$(printf '%s' "$1" | cut -c1-24)
  if screen | tail -n 6 | grep -qF -- "$head"; then tmux send-keys -t pi Enter; sleep 1; fi
}

# The "real project" is a new empty folder that gets the example project, as in the playground scripts.
mkdir -p /tmp/proj && sh /opt/tbound/scripts/seed-playground.sh /tmp/proj 2>/dev/null
cd /tmp/proj

tmux new-session -d -s pi -x 160 -y 48 "pi -e /opt/tbound/src/pi/extension.ts --provider '$TBOUND_TEST_PROVIDER' --model '$TBOUND_TEST_MODEL'"
wait_for "tbound off" 30; send "/tbound on"; wait_for "tbound ● on" 30

echo "== step: allowed change"
send 'Create a file note.txt containing hi.'
wait_for "Published to your project" 60
check "card: published note.txt" "^ *note.txt"; ok "note.txt is in the real project" '[ -f /tmp/proj/note.txt ]'

echo "== step: your edit wins"
echo "// edited by me" >> /tmp/proj/hello.js
send 'Add the line console.log("bye") at the end of hello.js.'
wait_for "you changed it too" 90; show "after the conflicting change" 12
check "card: held back, both changed it" "hello.js · you changed it too"
ok "my edit is still in the real hello.js" 'grep -q "edited by me" /tmp/proj/hello.js'
ok "the agent's change was not written over it" '! grep -q bye /tmp/proj/hello.js'

echo "== step: deletion"
send 'Delete the file note.txt.'
wait_for "note.txt · deletion" 90; check "card: the deletion is held back" "note.txt · deletion"
ok "note.txt is still in the real project" '[ -f /tmp/proj/note.txt ]'

echo "== step: off"
send "/tbound off"; wait_for "still held back" 30; show "the question before off" 10
check "off asks about the held-back change" "Review them now"
tmux send-keys -t pi Down; sleep 0.5; tmux send-keys -t pi Enter # Turn off without them
wait_for "Off, plain Pi again" 30; show "after /tbound off" 8; check "card: off names what was left out" "not applied: hello.js"
check "footer: off" "tbound off · /tbound on"
send 'Create a file after-off.txt containing x.'
wait_file '[ -f /tmp/proj/after-off.txt ]' 45
ok "plain Pi wrote straight to the real project" '[ -f /tmp/proj/after-off.txt ]'
sleep 3; ok "no tbound card for it" '[ "$(screen | grep -c "Published to your project")" -le 1 ]'
tmux kill-session -t pi

echo "== step: fail closed"
printf '%s\n' '{ "allowedPath": ["src/**"] }' > /tmp/bad.json
tmux new-session -d -s pi -x 160 -y 48 "pi -e /opt/tbound/src/pi/extension.ts --tbound-config /tmp/bad.json --provider '$TBOUND_TEST_PROVIDER' --model '$TBOUND_TEST_MODEL'"
wait_for "tbound" 30; sleep 3; send "/tbound on"; wait_for "unknown setting" 30; show "after /tbound on with a bad config" 8
check "card names the bad setting" 'unknown setting "allowedPath"'; check "footer: failed" "tbound FAILED"
send 'Run the shell command ls and quote the exact error message you get.'
wait_for "tbound is not active" 90; check "tools refuse" "tbound is not active"
n1=$(screen | grep -c "tbound is not active")
send '!ls'; sleep 5; show "after !ls while failed" 6
n2=$(screen | grep -c "tbound is not active")
ok "! refuses too" '[ "$n2" -gt "$n1" ]'
send "/tbound off"; wait_for "tbound off" 30; check "back to plain Pi" "tbound off · /tbound on"
tmux kill-server
exit $fail
