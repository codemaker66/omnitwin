#!/usr/bin/env bash
# seal <name> <files...>: one archive that only the holder of the lab's private key can open.
set -euo pipefail
name=$1; shift
mkdir -p sealed
openssl rand -hex 32 > "$RUNNER_TEMP/once"
tar cz "$@" | openssl enc -aes-256-cbc -pbkdf2 -salt -pass "file:$RUNNER_TEMP/once" > "sealed/$name.bin"
openssl pkeyutl -encrypt -pubin -inkey .github/fuzz-lab/lab-public.pem -pkeyopt rsa_padding_mode:oaep -in "$RUNNER_TEMP/once" > "sealed/$name.once"
