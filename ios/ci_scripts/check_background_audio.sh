#!/bin/sh
set -eu

plist="$1"
/usr/bin/plutil -lint "$plist"
if /usr/libexec/PlistBuddy -c 'Print :UIBackgroundModes' "$plist" 2>/dev/null \
  | grep -Eq '^[[:space:]]*audio[[:space:]]*$'; then
  echo "error: unsupported background audio mode in $plist"
  exit 1
fi
