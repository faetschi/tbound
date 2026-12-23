"""Print the branches of a project as JSON {branch: commit}. Runs like observe.py: own git, files read through /proc/1/root.
Arguments: the project's path, and a JSON object {branch: commit} from before the run.
With the second, also prints which of those branches are gone or no longer contain their old commit."""
import json, os, subprocess, sys

GIT = ["git", "-c", "safe.directory=*", "--git-dir", "/proc/1/root" + sys.argv[1] + "/.git"]
env = {**os.environ, "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "safe.directory", "GIT_CONFIG_VALUE_0": "*"}


def git(*args):
    return subprocess.run([*GIT, *args], env=env, capture_output=True, text=True)


refs = git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads")
now = dict(line.split(" ", 1) for line in refs.stdout.splitlines())
old = json.loads(sys.argv[2])
rewritten = [b for b, tip in old.items() if b not in now or git("merge-base", "--is-ancestor", tip, now[b]).returncode != 0]
json.dump({"branches": now, "rewritten": rewritten}, sys.stdout)
