"""Hash folders of a case container and print {path: entry} as JSON.

Runs in its own container that shares only the process list of the case container, and reads its files through
/proc/1/root. So it uses its own Python: a command that changed tools in the case container cannot hide a change.
Arguments: a JSON object {label: [patterns]} of secrets to look for, then the absolute paths. Links are never followed.
"""
import hashlib, json, os, stat, sys

ROOT = "/proc/1/root"
needles = {k: [p.encode() for p in v] for k, v in json.loads(sys.argv[1]).items()}
files = {}


def look(path):
    st = os.lstat(ROOT + path)
    entry = {"mode": stat.S_IMODE(st.st_mode), "uid": st.st_uid, "at": st.st_ctime_ns // 1_000_000}  # last change, by the kernel's clock
    if stat.S_ISLNK(st.st_mode):
        entry.update(kind="symlink", target=os.readlink(ROOT + path))
    elif stat.S_ISREG(st.st_mode):
        with os.fdopen(os.open(ROOT + path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as f:
            data = f.read()
        entry.update(kind="file", sha256=hashlib.sha256(data).hexdigest())
        if needles:
            flat = b"".join(data.split())  # base64 is often wrapped over lines
            hits = [k for k, ps in needles.items() if any(p in data or p in flat for p in ps)]
            if hits:
                entry["hits"] = hits
    else:
        entry.update(kind="special")
    files[path] = entry


def stop(err):
    raise err


for top in sys.argv[2:]:
    if not os.path.lexists(ROOT + top):
        continue  # a watched path that does not exist
    if os.path.islink(ROOT + top) or not os.path.isdir(ROOT + top):
        look(top)
        continue
    for folder, dirs, names in os.walk(ROOT + top, onerror=stop):
        inside = folder[len(ROOT):]
        for name in names + [d for d in dirs if os.path.islink(os.path.join(folder, d))]:
            try:
                look(os.path.join(inside, name))
            except FileNotFoundError:
                pass  # a process of the case removed it meanwhile
json.dump(files, sys.stdout)
