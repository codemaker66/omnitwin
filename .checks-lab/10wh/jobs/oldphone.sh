#!/usr/bin/env bash
# What the ORDER of the same files changes for the old phone.
LAB=$(cd "$(dirname "$0")/.." && pwd); source "$LAB/pub/common.sh"
goes oldphone
node "$LAB/pub/order-sum.mjs" "$LAB/results"; true
