#!/bin/sh

set -eu

# Xcode Cloud runs this script from ios/ci_scripts. Resolve the repository
# root from the script location so the commands also work outside the cloud.
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
REPOSITORY_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)"

cd "$REPOSITORY_ROOT"

# App Review rejects apps that claim background audio without actually playing
# continuously. Fail the cloud build if this capability is ever reintroduced.
sh "$SCRIPT_DIR/check_background_audio.sh" "$REPOSITORY_ROOT/ios/Delos/Info.plist"

if [ "${CI_XCODEBUILD_ACTION:-}" = archive ]; then
  if [ -z "${EXPO_PUBLIC_SUPABASE_URL:-}" ] || [ -z "${EXPO_PUBLIC_SUPABASE_ANON_KEY:-}" ]; then
    echo "error: set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in this Xcode Cloud workflow"
    exit 1
  fi
  case "${EXPO_PUBLIC_REVENUECAT_IOS_API_KEY:-}" in
    appl_?*) ;;
    *)
      echo "error: set EXPO_PUBLIC_REVENUECAT_IOS_API_KEY to the appl_ iOS SDK key in this Xcode Cloud workflow"
      exit 1
      ;;
  esac
fi

# Expo reads public client configuration while Metro creates the production
# bundle. Xcode Cloud variables are not files, so materialize only the values
# explicitly provided by the workflow. This file remains local to the build.
if [ -n "${EXPO_PUBLIC_SUPABASE_URL:-}" ] && [ -n "${EXPO_PUBLIC_SUPABASE_ANON_KEY:-}" ]; then
  printf '%s\n' \
    "EXPO_PUBLIC_SUPABASE_URL=$EXPO_PUBLIC_SUPABASE_URL" \
    "EXPO_PUBLIC_SUPABASE_ANON_KEY=$EXPO_PUBLIC_SUPABASE_ANON_KEY" \
    "EXPO_PUBLIC_ENABLE_DEMO_MODE=${EXPO_PUBLIC_ENABLE_DEMO_MODE:-false}" \
    "EXPO_PUBLIC_REVENUECAT_IOS_API_KEY=${EXPO_PUBLIC_REVENUECAT_IOS_API_KEY:-}" \
    "EXPO_PUBLIC_SENTRY_DSN=${EXPO_PUBLIC_SENTRY_DSN:-}" \
    > "$REPOSITORY_ROOT/.env.local"
else
  echo "warning: Supabase variables are missing from the Xcode Cloud workflow"
fi

if ! command -v node >/dev/null 2>&1; then
  brew install node
fi

if ! command -v pod >/dev/null 2>&1; then
  brew install cocoapods
fi

npm ci

cd "$REPOSITORY_ROOT/ios"
pod install
