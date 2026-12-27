#!/usr/bin/env bash
# Installs tbound and everything it needs on Linux and WSL2, then checks that the sandbox works:
#   curl -fsSL https://raw.githubusercontent.com/faetschi/tbound/main/install.sh | bash
# Start it with `tbound`. Run this script again to update. Your own Node and Pi stay as they are.
#
# What it puts on your machine:
#   apt packages              bubblewrap, socat, ripgrep, git, and what the download needs
#   /usr/local/lib/tbound     Node and Pi for tbound, and on Ubuntu 24.04 or newer a copy of bwrap
#   /usr/local/bin/tbound     starts that Pi
#   ~/.pi/agent               tbound itself, added with `pi install`
#   /etc/apparmor.d/tbound-bwrap   only where Ubuntu blocks the sandbox: allows it for that copy of bwrap
set -euo pipefail
umask 022

NODE_VERSION=22.24.0
NODE_SHA256_x64=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2
NODE_SHA256_arm64=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152
PI_VERSION=1.4.0 # as in Dockerfile and package.json
DIR=/usr/local/lib/tbound
START=/usr/local/bin/tbound

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\ntbound install: %s\n' "$*" >&2; exit 1; }
as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }

install_packages() {
  local missing=() pair
  for pair in bwrap:bubblewrap socat:socat rg:ripgrep git:git curl:curl xz:xz-utils; do
    command -v "${pair%%:*}" >/dev/null || missing+=("${pair#*:}")
  done
  [ ${#missing[@]} -gt 0 ] || return 0
  command -v apt-get >/dev/null || die "please install these with your package manager, then run this again: ${missing[*]}"
  say "Installing ${missing[*]}"
  as_root apt-get update -q
  as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends ca-certificates "${missing[@]}"
}

# In its own folder, outside the home folder: the sandbox hides the home folder, and nothing of yours is replaced.
# Built next to the old one and moved into place when it is complete, so a stopped run leaves nothing half done.
install_node_and_pi() {
  local want="node $NODE_VERSION, pi $PI_VERSION" new="$DIR/node.new.$$" arch sum
  [ "$(cat "$DIR/node/tbound-versions" 2>/dev/null)" != "$want" ] || return 0
  case "$(uname -m)" in
    x86_64) arch=x64 sum=$NODE_SHA256_x64 ;;
    aarch64) arch=arm64 sum=$NODE_SHA256_arm64 ;;
    *) die "no Node.js build for $(uname -m)" ;;
  esac
  say "Installing Node.js $NODE_VERSION"
  curl -fsSL --retry 3 -o "$tmp/node.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$arch.tar.xz" ||
    die "could not download Node.js from nodejs.org. Check the network, then run this again"
  echo "$sum  $tmp/node.tar.xz" | sha256sum -c --quiet - || die "the Node.js download is damaged. Run this again"
  as_root rm -rf "$DIR"/node.new.* 2>/dev/null || true # from a stopped run, whose npm may still be writing
  as_root mkdir -p "$new"
  as_root tar -xJf "$tmp/node.tar.xz" -C "$new" --strip-components=1 --no-same-owner
  say "Installing Pi $PI_VERSION"
  as_root env PATH="$new/bin:$PATH" npm install -g --prefix "$new" --no-fund --no-audit --no-update-notifier "@earendil-works/pi-coding-agent@$PI_VERSION" ||
    die "could not install Pi from npm. Check the network, then run this again"
  echo "$want" | as_root tee "$new/tbound-versions" >/dev/null
  as_root rm -rf "$DIR/node"
  as_root mv "$new" "$DIR/node"
}

# Ubuntu 24.04 and newer block the sandbox. The same steps are in the README, with the reason.
allow_sandbox() {
  [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] || return 0
  say "Allowing the sandbox in AppArmor, for tbound's own copy of bwrap only"
  as_root install -D -m 755 /usr/bin/bwrap "$DIR/bwrap"
  as_root tee /etc/apparmor.d/tbound-bwrap >/dev/null <<'PROFILE'
abi <abi/4.0>,
include <tunables/global>
profile tbound-bwrap /usr/local/lib/tbound/bwrap flags=(unconfined) {
  userns,
}
PROFILE
  as_root apparmor_parser -r /etc/apparmor.d/tbound-bwrap
}

install_start_command() {
  if [ -e "$START" ] && ! grep -q "tbound's install.sh" "$START"; then die "$START exists and is not from this script"; fi
  as_root tee "$START" >/dev/null <<'LAUNCHER'
#!/bin/sh
# Written by tbound's install.sh. Starts tbound's own Pi. The first folder holds tbound's bwrap, if Ubuntu needs one.
dir=/usr/local/lib/tbound
# A Node of the system stays first for the agent's commands. One in the home folder is hidden from them.
case "$(command -v node)" in
  "" | "$HOME"/* | /mnt/*) PATH="$dir:$dir/node/bin:$PATH" ;;
  *) PATH="$dir:$PATH:$dir/node/bin" ;;
esac
export PATH
export PI_SKIP_VERSION_CHECK=1 # tbound is tested with this Pi, so do not tell the user to update it
exec "$dir/node/bin/node" "$dir/node/bin/pi" "$@"
LAUNCHER
  as_root chmod 755 "$START"
}

# Two copies of tbound, for example this one and a clone, stop every Pi of this user from starting.
refuse_second_copy() {
  local other
  other="$("$START" list | awk '
    /^  [^ ]/ { source = $1; next }
    /^    / && source ~ /tbound/ && source !~ /^npm:tbound(@|$)/ { print (source ~ /^[a-z]+:/ ? source : $1) }')"
  [ -z "$other" ] || die "Pi already loads another copy of tbound, and two do not work together. Remove it from Pi, then run this again: tbound remove $other"
}

install_tbound() {
  local newest pkg="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/npm/node_modules/tbound/package.json"
  say "Installing tbound"
  newest="$(npm view tbound version)" || die "could not reach npm. Check the network, then run this again"
  "$START" install npm:tbound || die "could not install tbound. The reason is above"
  [ "$(node -p 'require(process.argv[1]).version' "$pkg")" = "$newest" ] || die "tbound $newest did not install. Check the network, then run this again"
  # Pi loads tbound here, without a model. In an empty folder, so that no project settings count.
  (cd "$tmp" && "$START" --no-session -p "/tbound" </dev/null) || die "Pi does not start with tbound. The reason is above. If it names another copy of tbound, remove that one from Pi"
}

# One command in the same sandbox that tbound uses. `/tbound on` checks it again at every start.
check_sandbox() {
  say "Checking the sandbox"
  echo '{"network":{"allowedDomains":[],"deniedDomains":[]},"filesystem":{"denyRead":[],"allowWrite":[],"denyWrite":[]}}' >"$tmp/srt.json"
  "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/npm/node_modules/.bin/srt" -s "$tmp/srt.json" true ||
    die "everything is installed, but the sandbox does not work here, so /tbound on will refuse to start. The reason is above. On WSL, check that 'wsl -l -v' shows version 2"
}

main() {
  [ "$(uname -s)" = Linux ] || die "this script is for Linux and WSL2. For other systems see https://github.com/faetschi/tbound#installation-and-usage"
  [ -z "${SUDO_USER:-}" ] || die "run it without sudo. It asks for your password when it needs it"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  cd / # a folder that is deleted meanwhile, or has its own .npmrc, must not matter

  install_packages
  install_node_and_pi
  allow_sandbox
  install_start_command

  export PATH="$DIR:$DIR/node/bin:$PATH"
  refuse_second_copy
  install_tbound
  check_sandbox
  say "Done. Go to a project folder and run: tbound"
  echo "    Then type /login, /model and /tbound on"
}

# At the end, so that a download that stops halfway runs nothing.
main
