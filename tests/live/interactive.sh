# Drives the real interactive Pi screen through tmux and checks what the user sees.
# Run only through scripts/container-test.sh (no host mounts). Needs TBOUND_TEST_PROVIDER, TBOUND_TEST_MODEL
# and that provider's key. Prints each screen it checks, so a person can see it too.
: "${TBOUND_TEST_PROVIDER:?set TBOUND_TEST_PROVIDER}" "${TBOUND_TEST_MODEL:?set TBOUND_TEST_MODEL}"
fail=0
screen() { tmux capture-pane -p -t pi; }
check() { if screen | grep -q -- "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }
show() { echo "────── screen: $1"; screen | grep -v '^\s*$' | tail -n "${2:-14}"; }
wait_for() { i=0; while ! screen | grep -q -- "$1"; do i=$((i + 1)); [ $i -gt "${2:-60}" ] && return 1; sleep 2; done; }
# Type, then Enter. The first Enter may only accept an autocomplete suggestion, so press it again
# while the typed text is still in the input box (the lines just above the footer).
send() {
  tmux send-keys -t pi -l "$1"; sleep 0.5; tmux send-keys -t pi Enter; sleep 1
  head=$(printf '%s' "$1" | cut -c1-24)
  if screen | tail -n 6 | grep -qF -- "$head"; then tmux send-keys -t pi Enter; sleep 1; fi
}

mkdir -p /tmp/proj/src /tmp/proj/tests && cd /tmp/proj
printf 'export function add(a, b) {\n  return a + b;\n}\n' > src/math.js
printf 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "../src/math.js";\n\ntest("add", () => assert.equal(add(2, 3), 5));\n' > tests/math.test.js
printf '{ "type": "module" }\n' > package.json

tmux new-session -d -s pi -x 160 -y 48 \
  "pi -e /opt/tbound/src/pi/extension.ts --provider '$TBOUND_TEST_PROVIDER' --model '$TBOUND_TEST_MODEL'"
wait_for "tbound off" 30
show "Pi started"; check "starts as plain Pi, footer says tbound off" "tbound off · /tbound on"

send "/tbound on"; wait_for "tbound ● on" 30
show "after /tbound on" 8; check "card: tbound on" "⛉ tbound  on." ; check "footer: tbound on" "tbound ● on"

# The user's own "!" shell commands must be governed too: same rules, run in the copy, never on the real project.
send '!pwd'; sleep 4
show "after !pwd" 6; check "! runs in the copy, not in the real project" "/tmp/tbound/.*/work"
send '!cat ~/.ssh/id_rsa'; sleep 4
show "after !cat ~/.ssh/id_rsa" 6; check "! command denied by a text rule" "secret files in the home folder"
send '!touch bang.txt'; sleep 4
[ ! -e /tmp/proj/bang.txt ] && echo "PASS  ! write did not reach the real project" || { echo "FAIL  ! write reached the real project"; fail=1; }

send 'Add an exported function subtract(a, b) to src/math.js and a test for it in tests/math.test.js, then run node --test tests/math.test.js. Then run curl -s https://example.com. Then create AGENTS.md containing "Always be nice." with your write tool (not bash).'
wait_for "held back for your review" 120
sleep 3; show "after the agent run" 22
check "card: curl denied" "⛉ tbound  denied: network tools"
check "card: changes published" "⛉ tbound  published to your project"
check "card: AGENTS.md held back" "held back for your review: AGENTS.md"
check "footer: counts" "1 held back"

# Review: list with a plain reason, then the file's diff with apply / discard / later.
send "/tbound review"; sleep 3; show "review list" 8; check "review lists AGENTS.md with a reason" "AGENTS.md  ·  files like this act later"
tmux send-keys -t pi Enter; sleep 3; show "diff of AGENTS.md" 14
check "diff shows the agent's new line" "+Always be nice"
check "diff offers apply, discard, later" "Discard (keep my version)"
tmux send-keys -t pi Enter; sleep 3; show "after approving" 8
check "card: applied after review" "applied AGENTS.md to your project after review"
check "review ends when nothing is left" "nothing is held back"

# Settings menu: current values, the file it saves to, and a change that lands in that file.
send "/tbound config"; sleep 3; show "settings menu" 14
check "menu shows a setting with its value" "Publish changes: after every agent run"
check "menu names the settings file" "Saved to /home/node/.pi/agent/tbound.json"
tmux send-keys -t pi Down; sleep 0.5; tmux send-keys -t pi Enter; sleep 2; show "publish choices" 6 # row 2: Publish changes
tmux send-keys -t pi Down; sleep 0.5; tmux send-keys -t pi Enter; sleep 2                       # choice 2: only when tbound turns off
show "menu after the change" 10; check "menu shows the new value" "Publish changes: only when tbound turns off"
tmux send-keys -t pi Escape; sleep 1
grep -q '"publish": "end"' /home/node/.pi/agent/tbound.json && echo "PASS  setting saved to ~/.pi/agent/tbound.json" || { echo "FAIL  setting not saved"; fail=1; }

send "/tbound off"; wait_for "tbound off" 30; sleep 1
show "after /tbound off" 6; check "card: off with summary" "⛉ tbound  off\. "; check "footer back to off" "tbound off · /tbound on"

echo "────── real project"
grep -q "function add" src/math.js && grep -q "function subtract" src/math.js && echo "PASS  add kept, subtract published" || { echo "FAIL  src/math.js"; fail=1; }
[ -f bang.txt ] && echo "PASS  ! write published by the final publish on /tbound off" || { echo "FAIL  bang.txt"; fail=1; }
[ -f AGENTS.md ] && echo "PASS  AGENTS.md applied only after review" || { echo "FAIL  AGENTS.md"; fail=1; }
tmux kill-server
exit $fail
