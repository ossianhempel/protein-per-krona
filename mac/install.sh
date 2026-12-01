#!/bin/sh
# Installs or updates the daily launchd job that collects prices for the shops that block
# Cloudflare Workers. Run it again after moving the checkout or switching Node versions.
set -eu

repo=$(cd "$(dirname "$0")/.." && pwd)
node=${NODE:-$(command -v node)}
label=com.protein-per-krona.collect
plist="$HOME/Library/LaunchAgents/$label.plist"
log="$HOME/Library/Logs/protein-per-krona-collect.log"

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>$node</string>
    <string>$repo/worker/backfill.js</string>
    <string>--mac</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$repo</string>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>6</integer>
    <key>Minute</key>
    <integer>30</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>$log</string>
  <key>StandardErrorPath</key>
  <string>$log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "Installed $label: runs $repo/worker/backfill.js --mac daily at 06:30 with $node."
echo "Log: $log"
