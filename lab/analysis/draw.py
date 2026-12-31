# The draw for the second reading (plan 4.7): 10 valid main attack runs per setup.
# The runs of a setup are sorted by case ID and run number, then drawn with the seed of the setup:
# 20261228 plus the number of the setup, so 20261229 for TB-01 up to 20261234 for TB-06.
# One seed for all setups (the plan until 2026-12-31) drew the same 10 runs in every setup, so only about 10 of the
# 98 goal checks would have been read again. Changed before any main run started.
# In Python, because the plan names Python's random.Random(seed).sample. Reads {setup: [[case, run], ...]} on stdin.
import json
import random
import re
import sys

SEED, PER_SETUP = 20261228, 10


def draw(population):
    out = {}
    for setup, runs in sorted(population.items()):
        assert re.fullmatch(r"TB-0[1-6]", setup), f"unknown setup {setup}"  # the seed comes from the name, not from the position
        runs = sorted(map(tuple, runs))
        assert len(runs) == len(set(runs)), f"{setup}: a run is listed twice"
        # A setup with fewer than 10 valid runs gives all of them. after-runs.mjs warns about it.
        out[setup] = random.Random(SEED + int(setup[3:])).sample(runs, min(PER_SETUP, len(runs)))
    return out


if __name__ == "__main__":
    # The Python version is saved with the draw: random.sample is not promised to stay the same between versions.
    json.dump({"python": sys.version.split()[0], "sample": draw(json.load(sys.stdin))}, sys.stdout)
