#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
javac --release 11 -d "$out" src/io/loderunner2099/tv/UrlPolicy.java tests/io/loderunner2099/tv/UrlPolicyTest.java
java -cp "$out" io.loderunner2099.tv.UrlPolicyTest
