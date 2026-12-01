#!/bin/bash
# Deploy script for Lode Runner 2099
set -e

cd /home/exedev/loderunner2099

# Persistent owner-only stats. StateDirectory in loderunner2099.service handles fresh
# systemd installations; this also upgrades existing services without recreating the unit.
if [ "${STATS_ENABLED:-true}" != "false" ]; then
  sudo install -d -o "${USER:-exedev}" -g "${USER:-exedev}" -m 0750 /var/lib/loderunner2099
fi

echo "📦 Building game..."
npm run build

echo "🔨 Building server..."
# Newer Go releases include security fixes in net/http and the standard library.
if [ -x /usr/local/go/bin/go ]; then
  /usr/local/go/bin/go build -o server .
else
  go build -o server .
fi

echo "🔄 Restarting service..."
# Keep the configured dashboard owner when upgrading an existing unit.
owner="${STATS_OWNER_EMAIL:-$(sed -n 's/^Environment=STATS_OWNER_EMAIL=//p' loderunner2099.service | tail -n1)}"
if [ -f /etc/systemd/system/loderunner2099.service ]; then
  # Older units bind all interfaces; the proxy only needs loopback.
  if ! sudo grep -q '^Environment=BIND=' /etc/systemd/system/loderunner2099.service; then
    printf '\nEnvironment=BIND=127.0.0.1\n' | sudo tee -a /etc/systemd/system/loderunner2099.service >/dev/null
    sudo systemctl daemon-reload
  fi
  if sudo grep -q '^Environment=STATS_BIND=0.0.0.0' /etc/systemd/system/loderunner2099.service; then
    sudo sed -i 's/^Environment=STATS_BIND=0\.0\.0\.0/Environment=STATS_BIND=127.0.0.1/' /etc/systemd/system/loderunner2099.service
    sudo systemctl daemon-reload
  fi
fi
if [ -f /etc/systemd/system/loderunner2099.service ] && [ -n "$owner" ]; then
  if ! sudo grep -q '^Environment=STATS_OWNER_EMAIL=' /etc/systemd/system/loderunner2099.service; then
    printf '\nEnvironment=STATS_OWNER_EMAIL=%s\n' "$owner" | sudo tee -a /etc/systemd/system/loderunner2099.service >/dev/null
    sudo systemctl daemon-reload
  fi
fi
sudo systemctl restart loderunner2099

echo "✅ Deployed! Check status with: sudo systemctl status loderunner2099"
echo "🌐 Game: https://loderunner2099.exe.xyz/  (TV: /tv, phone pad: /pad, Android TV APK: /app after android/build.sh)"
if [ "${STATS_ENABLED:-true}" != "false" ]; then
  echo "📊 Private stats: https://loderunner2099.exe.xyz:${STATS_PORT:-8001}/stats  (JSON: ?format=json)"
fi
