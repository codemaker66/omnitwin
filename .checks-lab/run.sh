#!/usr/bin/env bash
set -uo pipefail
mkdir -p lab-out; sw_vers | tr '\n' ' '; echo
clang -fobjc-arc -framework Cocoa -framework WebKit .checks-lab/words.m -o lab-out/words 2> lab-out/clang.txt || { cat lab-out/clang.txt; exit 1; }
lab-out/words "$PWD/.checks-lab/page" 40 > lab-out/looks.txt 2> lab-out/words-stderr.txt; echo "LAB words ended with $? after ${SECONDS}s, $(grep -c '^LOOK' lab-out/looks.txt) looks"
rm lab-out/words; python3 .checks-lab/judge.py lab-out/looks.txt
