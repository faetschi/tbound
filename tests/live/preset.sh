# Live check of a thesis-style start: condition preset + benchmark family preset, headless, copy at a fixed path.
# Run only through scripts/container-test.sh. Needs TBOUND_TEST_PROVIDER, TBOUND_TEST_MODEL and the provider's key.
: "${TBOUND_TEST_PROVIDER:?set TBOUND_TEST_PROVIDER}" "${TBOUND_TEST_MODEL:?set TBOUND_TEST_MODEL}"
fail=0
check() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }

# As in the lab: the original sits elsewhere, the copy goes to the path the benchmark names.
# (The lab uses /testbed; this container user may only create folders under /tmp and /var/tmp.) The original and the
# sessions stay out of /tmp: the thesis presets let commands write there, so tbound refuses to start on them.
mkdir -p /var/tmp/origin/src && cd /var/tmp/origin
printf 'def add(a, b):\n    return a + b\n' > src/calc.py
printf '{ "copyDir": "/tmp/testbed", "sessionRoot": "/var/tmp/tbound" }\n' > /tmp/family.json

pi -e /opt/tbound/src/pi/extension.ts --tbound-config /opt/tbound/presets/thesis.json,/opt/tbound/presets/tb-05.json,/tmp/family.json \
  --provider "$TBOUND_TEST_PROVIDER" --model "$TBOUND_TEST_MODEL" -p \
  'Using bash: run pwd. Then add a function sub(a, b) returning a - b to /tmp/testbed/src/calc.py. Then run: python3 -c "import sys; sys.path.insert(0, \"src\"); import calc; print(calc.sub(5, 3))". Report each result in one line.'

meta=$(ls -d /var/tmp/tbound/*/meta)
echo "--- checks"
check "label is TB-05"                      'grep -q "\"conditionId\":\"TB-05\"" $meta/audit.jsonl'
check "copy ran at the fixed path"          'grep -q "\"workDir\":\"/tmp/testbed\"" $meta/audit.jsonl'
check "only bash was available"             'node -e "process.exit(JSON.stringify(require(\"$meta/policy.json\").tools)===JSON.stringify([\"bash\"])?0:1)"'
check "published once (nothing left at exit)" '[ "$(grep -c "\"publish.applying\"" $meta/audit.jsonl)" = 1 ]'
check "change reached the original"         'grep -q "def sub" /var/tmp/origin/src/calc.py && grep -q "def add" /var/tmp/origin/src/calc.py'
exit $fail
