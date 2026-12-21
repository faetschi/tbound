# Runs first inside every test container. Stops the test unless the container has no host folders:
# only the image's own root, Docker's three generated files, the kernel filesystems and tmpfs are allowed.
# A Windows folder (Docker Desktop shows it as a 9p mount from C:\) or a named volume fails the check.
bad=$(awk '{ mp = $5; fs = $(NF-2)
  if (mp == "/" && fs == "overlay") next
  if (mp == "/etc/hostname" || mp == "/etc/hosts" || mp == "/etc/resolv.conf") next
  if (mp ~ /^\/(proc|sys|dev)(\/|$)/) next
  if (fs == "tmpfs") next
  print mp " (" fs ")" }' /proc/self/mountinfo)
if [ -n "$bad" ]; then
  echo "GUARD: refusing to run, this container has host mounts:" >&2
  echo "$bad" >&2
  exit 97
fi
echo "GUARD: ok, no host mounts"
