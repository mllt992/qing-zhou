#!/bin/sh
# Sign themes/catalog.json with the maintainer's ed25519 key.
# The private key is read from QZ_SIGNING_KEY (base64, same value as release
# signing). Never commit it, never pass it as a process argument, and never
# echo it. This writes themes/catalog.json.sig, which is safe to commit.
set -eu
cd "$(dirname "$0")/.."
if [ -z "${QZ_SIGNING_KEY:-}" ]; then
  echo "QZ_SIGNING_KEY is required (base64 ed25519 private key). Generate one with: go run ./tools/sign -genkey" >&2
  echo "Do not commit the private key." >&2
  exit 1
fi
go run ./tools/sign themes/catalog.json
