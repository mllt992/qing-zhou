#!/bin/sh
# Sign themes/catalog.json with the release ed25519 key.
# .github/workflows/sign-catalog.yml runs this on main. Anyone who has the
# key can run it locally; CI verification does not need the private key.
#
# The private key is read from QZ_SIGNING_KEY (base64, same value as the
# RELEASE_SIGNING_KEY secret). Never commit it, never pass it as a process
# argument, and never echo it. This writes themes/catalog.json.sig, which is
# safe to commit.
# Disable xtrace first so a parent `set -x` cannot print the key.
set +x
set -eu
cd "$(dirname "$0")/.."
if [ -z "${QZ_SIGNING_KEY:-}" ]; then
  echo "QZ_SIGNING_KEY is required (base64 ed25519 private key). Generate one with: go run ./tools/sign -genkey" >&2
  echo "Do not commit the private key." >&2
  exit 1
fi
go run ./tools/sign themes/catalog.json
