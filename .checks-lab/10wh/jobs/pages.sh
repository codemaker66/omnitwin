#!/usr/bin/env bash
# A first look at the pages: the front page, sign-in and the staff pages of a busy venue, first visit and again, on three devices.
source "$(dirname "$0")/../lab.sh"
nproc; free -m | sed -n 2p
timed db_up || exit 1
timed small || exit 1
timed fill tenx_busy 0.1 || exit 1
timed chromium_in || exit 1
timed site_build base || exit 1
du -sh "$LAB/build/base"
stack tenx_busy 3611 --delay=11 --connect=90 --prod-pool || exit 1
visit() { timed node "$LAB/bench/visit.mjs" "$@"; }
# device : round trip in ms : runs. The office computer sees every page; the two phones the four that matter most, so that the whole job stays inside twenty minutes.
for d in office:20:3 phone:60:2 oldphone:150:2; do
  IFS=: read -r name rtt runs <<< "$d"; S=https://site.localhost:5611
  site base 5611 3611 "$rtt" || exit 1
  visit --url=$S/ --ready="h1" --more="img.rooms__heroPoster" --device="$name" --runs="$runs" --visits=first,again --label=front --shot
  visit "--url=$S/dashboard?view=enquiries" --as=admin --ready="h1" --more="[data-enquiry-id], .enq-row, [data-row-key]" --device="$name" --runs="$runs" --visits=first,again --label=desk --shot
  visit --url=$S/diary --as=admin --ready="h1" --more="[data-entry-id], .diary-ribbon, [data-booking-id], .diary-booking" --device="$name" --runs="$runs" --visits=first,again --label=diary --shot
  visit --url=$S/login --ready=".auth-page__form-shell, h1" --device="$name" --runs="$runs" --visits=first --label=login
  if [ "$name" = office ]; then
    visit "--url=$S/dashboard?view=pipeline" --as=admin --ready="h1" --more='[data-testid^="opportunity-"], [data-row-key]' --device="$name" --runs="$runs" --visits=first --label=pipeline --shot
    visit --url=$S/hallkeeper/today --as=admin --ready=".dayboard-summary" --more=".dayboard-room" --device="$name" --runs="$runs" --visits=first --label=dayboard --shot
  fi
  site_down 5611
done
stack_down 3611
