"""Write the files named on stdin (a JSON list of absolute paths) as a tar to stdout. Runs like observe.py.
Files above 5 MB are left out. Links are stored as links, never followed."""
import json, os, sys, tarfile

ROOT = "/proc/1/root"
with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as tar:
    for path in json.load(sys.stdin):
        if os.path.lexists(ROOT + path) and os.lstat(ROOT + path).st_size <= 5_000_000:
            tar.add(ROOT + path, arcname=path.lstrip("/"), recursive=False)
