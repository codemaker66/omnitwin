# T-1046: the scan tools and the scripts run by hand say what stopped them, and never damage what they were given

- Status: In progress.
- Impact: 3. Effort: small repairs, one tool each. Dependencies: none. The API's release routes for scanned rooms and the
  shared types change with the tools. No database change, no new route, no page that a venue or a visitor uses.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in cloud
  sessions as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here, and by a second reader.

These are the tools that turn a scan of a hall into a room people can plan in. A person starts them by hand, some of them run for
hours, and what they read cannot be taken again.

## What changed

**Nothing that was handed in is written to**
- The capture index tool refuses an output that is a capture, by its name or because it is the same file. With the two names the
  wrong way round it emptied the capture. An index without a record leaves the old index as it was.
- A copy of a scan delivery is checked in its private folder and only then put in place. The check ran on the finished folder,
  and a stranger's file written there in that moment made the tool delete the whole folder.
- A trial on part of a wall cannot write over the build's labels of the whole wall.
- An unused script is gone that deleted the tour's tiles and ended in an error before it had put the manifest right.
- Fonts stay as they are until every new one has arrived.

**A run that stopped halfway can be run again**
- A download that broke off, and a depth map that was cut short, no longer pass for the whole file on the next run.
- A file of a hall is checked before it is sent, and those same bytes are sent. A file that changed on the way left the wrong
  bytes in a place that can be written once, so that every new try failed too.
- The scan desk can be stopped when the drive with the scans is gone. Its page keeps following a check after an answer that
  failed, and puts away a check that has ended.

**What cannot be right is refused, and says why**
- The panorama extractor names the sweeps without a panorama and ends with an error. It said "done".
- A room's dry run measures the same height as the real run, and a very dense mesh can be measured.
- Refreshing a tour's manifest refuses the options that it used to ignore.
- A plan is blocked by a file that may not be processed; a plan or a recipe for another project than its files is refused.
- A raw XGRIDS file cannot be taken in as another format. A file is written down as a duplicate only when its twin is kept.
- A trained model is compared with its last evaluation, not with the last line of its log. The address of its code may carry no
  password and no token.
- The papers of a hall can only go to that hall's own place. A hidden field in a manifest is found.
- A scan desk that is stopping gives out nothing private.
- The skyline script names the line that it cannot find; the Saloon's first check ends properly without a second mesh.

**A large delivery**
- Each file of a delivery is digested three times where it was seven. Its copies, and the files that a check admits, are looked
  up and no longer searched for one by one. A photograph is searched a buffer at a time.
- A folder with a file that is too large or does not belong, and a stored picture or model that says it is too large, are refused
  before they are read.
- The record of a delivery's photographs and videos can be read back from disk; every one that was written was refused.

**A release of a scanned room**, on the API
- When one file of a release fails to copy, no new copy is started, and the answer comes when the copying has stopped. The first
  failure answered at once while the other copies went on behind it.
- A release signed with a key that is no longer trusted, a changed signature and a changed file are refused as conflicting
  evidence. They were told as an outage of the storage.
- A release id typed in capitals is the same release.
- An answer from storage that nobody will read is closed, and a large file is held in memory once while it is checked.

**Commands and notes**: every documented command of the scan desk works as written. The furniture part lists have a command and a
note. The hall's build script keeps the line ends that bash can read.

## Left as it is, and known

- Nothing here was run on a real scan, a real delivery, the real storage, a real database or a graphics card. Every test makes up its own files.
- A picture or a model of a release now goes to storage in one piece of up to 32 MiB. Watch the first real upload.
- A place in storage that already holds the wrong bytes is not repaired by this.
- A plan that was sealed before still says what it said. Its digest is unchanged wherever all of its files may be read.
- A release whose manifest holds a field called `__proto__` was accepted and is now refused.
- A delivery staged by an earlier version is refused by the new check (`INTAKE_STAGING_ADMISSION_RECOMPILE_FAILED`) when its review
  called a file a duplicate although no exact copy of it is on the receipt or none was admitted, or admitted a raw XGRIDS file as
  another format. Stage it again with a corrected review. An ordinary delivery and a true duplicate pass as before.
- A JPEG that ends in a doubled `ff` before its last marker is refused, as before. The format allows it.
- An address of a model's code with no path and an `@` in its query is refused too.

- After a failed copy the answer waits for the copies under way, and the storage client has no time limit of its own.
- The scan desk's own page was not looked at in a browser after the change.

## Checks

- On hosted Linux machines: the API suite 6,633 tests, the shared types 4,744, the suites of every other package but the web app 1,425, the web app's script
  tests 75, the survey tools' Python tests 253, guard tests 114; types and lint of every package that changed. The 77 Python tests of
  the XGRIDS reader need an image library that those machines do not have, and passed on the machine that has it.
- 102 mistakes were planted one at a time: 100 were caught at once. The last two, a failure count that did not start anew after a good
  answer and a copy that was kept although it had been left out, are caught by tests written for them.
