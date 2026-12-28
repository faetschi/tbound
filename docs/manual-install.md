# Install by hand (without Docker)

For Linux, WSL2 and macOS (macOS is not tested yet). On Linux and WSL2 the [Quick Install](../README.md#quick-install) does all of this for you.

**1. Install the sandbox programs** (Linux and WSL2 only, macOS has its own sandbox). On Debian or Ubuntu:

```bash
sudo apt update
sudo apt install git curl xz-utils bubblewrap socat ripgrep
```

**2. Install Node.js** 22.19 or newer. Ubuntu's own package is too old (Ubuntu 24.04 has 18). Install it system-wide, not with nvm: governed commands cannot see your home folder, so they would not find `node` there. For Linux on Intel or AMD:

```bash
curl -fsSL https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.xz | sudo tar -xJ -C /usr/local --strip-components=1 --no-same-owner
```

Others: [nodejs.org/en/download](https://nodejs.org/en/download).

**3. Install Pi**, in the version tbound is developed with:

```bash
npm install -g @earendil-works/pi-coding-agent@1.4.0
```

If this fails with `EACCES`, Node belongs to the system: run it again with `sudo`.

Already have Pi? Check with `pi --version`. The command above replaces your version with 1.4.0, and `pi update` would move you off it again.

**4. Install tbound:**

```bash
pi install npm:tbound
```

npm may report `3 high severity vulnerabilities`. They are one finding: tbound's sandbox library uses an old `zod`, which a very large input can make run out of memory. There is no newer version of the library that fixes it. Do not run `npm audit fix --force`.

Or as a clone, if you want to change tbound. Not both: two copies stop Pi from starting.

```bash
sudo mkdir /opt/tbound && sudo chown "$USER" /opt/tbound
git clone https://github.com/faetschi/tbound.git /opt/tbound
cd /opt/tbound && npm ci --omit=dev
pi install /opt/tbound
```

**5. Start Pi.** tbound is now loaded every time, but off until you turn it on. From then on it stays on, also after `/new`, `/reload` and when you open the session again, until `/tbound off`.

```bash
mkdir -p ~/tbound-test && cd ~/tbound-test && pi   # an empty test folder
cd /path/to/your/project && pi                     # or your own project
```

Pi offers to update itself (`Run pi update`). Ignore it, because tbound is tested with Pi 1.4.0. `export PI_SKIP_VERSION_CHECK=1` turns the message off.

Continue with [First steps](../README.md#first-steps).

| Later | From npm | As a clone |
|---|---|---|
| Update tbound | `pi install npm:tbound` | `cd /opt/tbound && git pull && npm ci --omit=dev` |
| Remove tbound from Pi | `pi remove npm:tbound` | `pi remove /opt/tbound` |
| Load it for one run only, without `pi install` | `pi -e npm:tbound` | `pi -e /opt/tbound/src/pi/extension.ts` |

## WSL2

Keep your project inside the WSL file system, not under `/mnt/c`. The agent's commands can read your Windows files there. To hide them, put `{ "extraDenyRead": ["/mnt"] }` in `~/.pi/agent/tbound.json`. The Quick Install does this for you.

## Ubuntu 24.04 or newer

Ubuntu blocks a kernel feature the sandbox needs, so `/tbound on` fails with `bwrap: … Operation not permitted` or `apply-seccomp: … Permission denied`. Give tbound its own copy of `bwrap`, and allow the feature for this copy only:

```bash
sudo install -D -m 755 /usr/bin/bwrap /usr/local/lib/tbound/bwrap
sudo tee /etc/apparmor.d/tbound-bwrap >/dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>
profile tbound-bwrap /usr/local/lib/tbound/bwrap flags=(unconfined) {
  userns,
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/tbound-bwrap
```

Then add this to `~/.pi/agent/tbound.json`:

```json
{ "srt": { "bwrapPath": "/usr/local/lib/tbound/bwrap" } }
```

It stays after a restart. Repeat the first command after an update of `bubblewrap`: `apt` does not update the copy. Any program on your machine can use this copy to get around Ubuntu's block.
