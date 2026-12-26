#!/usr/bin/env bash
# What the ORDER of the same files changes for the phone and in an office; and for a first visit to the sign-in, whose document the sheet's place is in too.
LAB=$(cd "$(dirname "$0")/.." && pwd); source "$LAB/pub/common.sh"
goes phone; goes office
wire lab $(line_for oldphone)
for n in 1 2 3 4 5 6 7; do for v in $(turns $n); do [ $v = all ] && continue; left 1330 && visit $v oldphone first $n login-$v /login .auth-page__title --settle=300; done; done; say "the sign-in"
node "$LAB/pub/order-sum.mjs" "$LAB/results"; true
