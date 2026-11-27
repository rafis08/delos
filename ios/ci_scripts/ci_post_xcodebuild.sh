#!/bin/sh
set -eu

# Xcode Cloud also calls this after failed builds. Preserve the original failure.
[ "${CI_XCODEBUILD_EXIT_CODE:-1}" = 0 ] || exit 0
[ "${CI_XCODEBUILD_ACTION:-}" = archive ] || exit 0

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
if [ -n "${CI_APP_STORE_SIGNED_APP_PATH:-}" ] && [ -d "$CI_APP_STORE_SIGNED_APP_PATH" ]; then
  sh "$script_dir/check_background_audio.sh" "$CI_APP_STORE_SIGNED_APP_PATH/Info.plist"
else
  set -- "${CI_ARCHIVE_PATH:?Missing Xcode Cloud archive path}"/Products/Applications/*.app/Info.plist
  if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
    echo "error: could not locate the Delos Music app in the Xcode Cloud archive"
    exit 1
  fi
  sh "$script_dir/check_background_audio.sh" "$1"
fi
