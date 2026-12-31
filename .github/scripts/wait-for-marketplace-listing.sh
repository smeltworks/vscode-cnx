#!/usr/bin/env bash
# Wait until the Marketplace lists this extension at the version in
# package.json, and fail if it does not within the time limit.
#
# `vsce publish` returns when the Marketplace accepts the upload. The
# Marketplace verifies the package after that, and a package it does not pass
# is never listed, so a green publish step alone does not show that the
# version is out. Both publishes of 2026-12-28 were listed 7 minutes after the
# upload.
#
# Usage: wait-for-marketplace-listing.sh
#   LISTING_TIMEOUT_SECONDS   how long to wait in all (default 1200)
#   LISTING_POLL_SECONDS      pause between two looks (default 30)
set -euo pipefail

timeout_seconds="${LISTING_TIMEOUT_SECONDS:-1200}"
poll_seconds="${LISTING_POLL_SECONDS:-30}"

publisher="$(node -p "require('./package.json').publisher")"
name="$(node -p "require('./package.json').name")"
version="$(node -p "require('./package.json').version")"
extension="$publisher.$name"

# The versions the Marketplace lists for the extension, separated by spaces.
# Nothing when it is not listed: vsce then prints `undefined`, which is not JSON.
listed_versions() {
  npx @vscode/vsce show "$extension" --json 2>/dev/null |
    node -e '
      let text = "";
      process.stdin.on("data", (chunk) => (text += chunk));
      process.stdin.on("end", () => {
        try {
          const versions = JSON.parse(text).versions.map((each) => each.version);
          console.log([...new Set(versions)].join(" "));
        } catch {
          // Not listed
        }
      });
    ' || true
}

deadline=$((SECONDS + timeout_seconds))

while true; do
  listed="$(listed_versions)"

  case " $listed " in
    *" $version "*)
      echo "The Marketplace lists $extension $version."
      exit 0
      ;;
  esac

  # The newest five are enough to see what the Marketplace has instead
  newest="$(echo "$listed" | cut -d ' ' -f 1-5)"

  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::The Marketplace does not list $extension $version after ${timeout_seconds}s (newest listed: ${newest:-nothing}). The publisher's page shows why: https://marketplace.visualstudio.com/manage/publishers/$publisher"
    exit 1
  fi

  echo "Not listed yet (newest listed: ${newest:-nothing}). Looking again in ${poll_seconds}s."
  sleep "$poll_seconds"
done
