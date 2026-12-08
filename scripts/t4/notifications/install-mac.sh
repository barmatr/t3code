#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
label=fr.emaxconseils.t4.push
agent="$HOME/Library/LaunchAgents/$label.plist"
target="$HOME/Library/Application Support/T4Push"
log_dir="$HOME/Library/Logs/T4Push"
domain="gui/$(id -u)"
node_bin="$(node -p 'process.execPath')"

vp build --config "$root/scripts/t4/notifications/vite.config.ts" --outDir "$root/build/t4-push"
test -f "$HOME/.config/t4mobile/apns/emitter.json"
test -f "$HOME/.config/t4mobile/apns/t3-session.json"
install -d -m 700 "$target" "$log_dir"
mkdir -p "$HOME/Library/LaunchAgents"

umask 077
file="$(mktemp "$HOME/Library/LaunchAgents/.t4-push.XXXXXX")"
bundle="$(mktemp "$target/.service.XXXXXX")"
trap 'rm -f -- "$file" "$bundle"' EXIT
plutil -create xml1 "$file"
plutil -insert Label -string "$label" "$file"
plutil -insert ProgramArguments -json '[]' "$file"
plutil -insert ProgramArguments.0 -string "$node_bin" "$file"
plutil -insert ProgramArguments.1 -string "$target/service.mjs" "$file"
plutil -insert RunAtLoad -bool YES "$file"
plutil -insert KeepAlive -bool YES "$file"
plutil -insert ThrottleInterval -integer 10 "$file"
plutil -insert StandardOutPath -string "$log_dir/service.log" "$file"
plutil -insert StandardErrorPath -string "$log_dir/service.log" "$file"
plutil -lint "$file"
install -m 600 "$root/build/t4-push/service.mjs" "$bundle"
mv "$bundle" "$target/service.mjs"
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  if cmp -s "$file" "$agent"; then
    launchctl kickstart -k "$domain/$label"
    exit 0
  fi
  launchctl bootout "$domain/$label"
fi
mv "$file" "$agent"
for attempt in 1 2 3; do
  if launchctl bootstrap "$domain" "$agent" 2>/dev/null; then exit 0; fi
  sleep 1
done
launchctl bootstrap "$domain" "$agent"
