#!/usr/bin/env bash
# Fail unless the release tag names the version in package.json.
#
# The Marketplace gets the version in package.json, whatever the tag says: a
# v0.5.0 tag on a commit that still said 1.0.0 published 1.0.0 (#24).
#
# Usage: check-tag-matches-version.sh <tag>      for example v0.5.0
set -euo pipefail

tag="${1:?usage: check-tag-matches-version.sh <tag>}"
version="$(node -p "require('./package.json').version")"

if [ "$tag" != "v$version" ]; then
  echo "::error::Tag $tag does not match package.json version $version, and the Marketplace would get $version. Make the two agree, then tag again."
  exit 1
fi

echo "Tag $tag matches package.json version $version."
