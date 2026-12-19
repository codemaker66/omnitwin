#!/usr/bin/env bash
# One timed trial of the storage-refused case on this machine: three tries with no retries, each try's steps
# timed, and the laser drawing case's time beside it. Clean: every step exits 0; the times are read from the log.
set -u
. .audit-lab/lib.sh
lab_note "machine: $(cat /sys/class/dmi/id/sys_vendor 2>/dev/null) | $(grep -rhoE '[a-z0-9.-]*archive\.ubuntu\.com' /etc/apt 2>/dev/null | sort -u | tr '\n' ' ')"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step trial - . bash .audit-lab/trial.sh
