#!/usr/bin/env bash
# run.sh <part>: opens four lanes' PostgreSQL again and again, cold each time, and looks at every one that stands still.
set -uo pipefail
OUT=$PWD/lab-out; IMAGE=$(grep -m1 -oE 'mirror\.gcr\.io/library/postgres:16@sha256:[0-9a-f]{64}' .github/workflows/ci.yml)
sudo mkdir -p /mnt/lane && sudo chown "$USER" /mnt/lane
docker pull --quiet "$IMAGE" > /dev/null; docker tag "$IMAGE" lane-image:cold; docker save --output /mnt/lane/image.tar lane-image:cold; docker rmi --force "$IMAGE" > /dev/null
find /usr -xdev -type f -size -64k 2> /dev/null | head -12000 | tar -cf /mnt/lane/files.tar -T - 2> /dev/null
echo "LAB $(docker version --format 'docker {{.Server.Version}}'), $(docker info --format '{{.Driver}} {{.DriverStatus}}'), $(uname -r), $(nproc) cores, $(containerd --version | cut -d' ' -f3), $(runc --version | head -1); image $(du -m /mnt/lane/image.tar | cut -f1) MB, files $(du -m /mnt/lane/files.tar | cut -f1) MB, /mnt on $(df --output=source /mnt | tail -1), / on $(df --output=source / | tail -1)"
timeout 1200 node .checks-lab/stand.mjs "$1" 4 17 lane-image:cold "$OUT"; code=$?; echo "LAB part $1 ends with $code"; exit 0
