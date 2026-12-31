#!/usr/bin/env bash
# Wait until the Marketplace has verified this extension at the version in
# package.json, and fail if it does not within the time limit.
#
# `vsce publish` returns when the Marketplace accepts the upload. The
# Marketplace verifies the package after that, and a package it does not pass
# is never listed, so a green publish step alone does not show that the
# version is out. The publishes of 2026-12-28 and 2026-12-31 were verified 7
# minutes after the upload.
#
# `vsce show` reports a version as soon as it is uploaded, with the flags 0.
# Verification sets the flag 1 ("validated"), and only then does the
# Marketplace page exist. So a version counts only with that flag: on
# 2026-12-31 this script passed seconds after the upload, 7 minutes early,
# because it took any reported version as listed.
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

# The versions the Marketplace reports for the extension, separated by spaces:
# the verified ones for `verified`, the ones still being verified for
# `unverified`. Nothing when the extension is not there: vsce then prints
# `undefined`, which is not JSON.
reported_versions() {
  npx @vscode/vsce show "$extension" --json 2>/dev/null |
    WANTED="$1" node -e '
      const VALIDATED = 1;
      let text = "";
      process.stdin.on("data", (chunk) => (text += chunk));
      process.stdin.on("end", () => {
        try {
          const wantVerified = process.env.WANTED === "verified";
          const versions = JSON.parse(text)
            .versions.filter(
              (each) => ((each.flags & VALIDATED) === VALIDATED) === wantVerified,
            )
            .map((each) => each.version);
          console.log([...new Set(versions)].join(" "));
        } catch {
          // Not there
        }
      });
    ' || true
}

deadline=$((SECONDS + timeout_seconds))

while true; do
  verified="$(reported_versions verified)"

  case " $verified " in
    *" $version "*)
      echo "The Marketplace has verified $extension $version."
      exit 0
      ;;
  esac

  # The newest five are enough to see what the Marketplace has instead
  newest="$(echo "$verified" | cut -d ' ' -f 1-5)"
  state="newest verified: ${newest:-nothing}"
  case " $(reported_versions unverified) " in
    *" $version "*) state="$version is uploaded and not verified yet" ;;
  esac

  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::The Marketplace has not verified $extension $version after ${timeout_seconds}s ($state). The publisher's page shows why: https://marketplace.visualstudio.com/manage/publishers/$publisher"
    exit 1
  fi

  echo "Not verified yet ($state). Looking again in ${poll_seconds}s."
  sleep "$poll_seconds"
done
