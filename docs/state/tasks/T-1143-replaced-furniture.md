# T-1143: the furniture that the crafted models replaced, and September's trials of its light, leave the code

- Status: In review, in the pull request that adds this file.
- Impact: 2. Effort: medium. Dependencies: none. Meant to change nothing that a visitor or the venue's staff see; no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026, and the owner's yes to taking out, in small steps, what it proved is not needed ("and the
  site looks and works the same"). For September's lighting trials the owner was asked by name on 27 December: "Take those out (Recommended)".

## What they were

| What | What it did | Why it was idle |
| --- | --- | --- |
| Seventeen pieces of furniture written by a computer, sixteen of them after generated pictures, the dance floor without one (August 2026) | drew the tables, the banquet chair, the decks, the dance floor, the bar, the lectern and the technical pieces in the planner | since T-675 each of them has a crafted model, and the planner asks for that one first |
| Their part lists, the script that wrote them, and a panel that pulled a piece apart | showed the parts of a selected piece in the planner's right column | the panel opened only for a piece drawn that way |
| The way by which a piece was drawn from a supplied model file | loaded the file and showed a stand-in meanwhile | the choice asks for no file for a crafted piece or a table dressing, and each of the 47 pieces of the catalogue is one or the other |
| Ten pieces built by hand from boxes and cylinders | the last stand-in, chosen by the category of a piece | the same |
| Two trials of 6 September: light on the furniture with numbers measured from a panorama of the Grand Hall, and reflections from a small copy of it | in a development build, over the hall's capture, with a word in the address | the built site never listened to those words, and the hall is a drawn room with lights of its own now |

## What went: 133 files, 23,953 lines fewer, 107 files whole

1. The 17 part lists, their script and the test that compared the two: 22 files, 3,627 lines.
2. The panel and its store: 15 files, 813 lines.
3. The computer-made furniture with its tests, and the 16 pictures (26.9 MB) with the record of where they came from: 68 files, 16,144 lines. A copy of the
   pictures and the record is kept outside the repository.
4. The way by which a piece was drawn from a supplied model file: 4 files, 110 lines.
5. The ten hand-built pieces: 15 files, 1,718 lines.
6. The two trials with their scripts under `tools/furniture-lighting/`, their numbers and the small picture (178,608 bytes): 16 files, 1,596 lines. A copy of the
   picture and of the scripts is kept outside the repository; the panorama itself was never in it and is not touched.
7. What a fresh reader asked for: two test cases came, two idle lines went, one note was put right: 5 files, 55 lines more.

## What stays

- **The 20 supplied models** under `packages/web/public/models/furniture/`, with their records. They are not part of this step: the owner was told that a copy
  is put aside first and that they leave last. Their loader (`GltfFurniture.tsx`) and the page for developers that shows them beside the crafted pieces
  (`/dev/furniture`) stay with them.
- The crafted models, the three table dressings and the table settings. Of their own files only the crafted models' two tests were touched.
- The names that other code asks for: `FurnitureProxy`, `resolveFurnitureMeshKind` (two kinds instead of thirteen, or none) and `standaloneFurnitureMeshUrl`.
- The right column's other panels, in the same order and with the same words.
- The lights of the Grand Hall and of the other rooms (`HallLightRig`, `RoomLighting`), and the open sky with its shadows (`?sky=1`). The two dated
  reports on those trials (`docs/reports/furniture-reflection-experiment-2026-09-06.md` and `docs/reports/t596-planner-furniture-lighting-2026-09-06.md`).

## How it was shown that a saved layout still draws

- **The ids.** The catalogue was read in every version that Git holds of its list, of the web app's own older list and of the seed. Each id and each short name
  that ever stood there stands there today: 47 and 47. The migrations name the same 47 ids and no
  other piece. One of them (0074) keeps up to eight older rows, renamed "(retired)", that no version of the list has. A saved plan may still hold one; it
  draws nothing in the plan, before and after.
- **A saved plan, before and after.** 768 stored rows were taken through the planner's own code of both states: 47 ids, 47 short names and two unknown ones, each in
  four forms (bare; clothed, set and in a group; with a name and a note; with words that no code knows, the name of an old mesh and a model file among them)
  and two sizes. The way was the real one: the stored row, the piece in the room, the batch, the model, and the geometry that the batch gathers from it. 704 rows
  are drawn by a crafted model and 64 draw nothing of their own (the three dressings and the unknown ids), and no row differs between the two states in place,
  size, triangles, materials or names. 96 rows as a frozen timeline stores them get the same answer too.
- **One place makes a piece.** `catalogue.ts` alone builds the pieces that the 3D view draws, from the shared list. A template, an import or a
  draft kept on a device holds an id or a short name and looks it up there. Without an answer the plan draws nothing, and the timeline a
  plain shape of the stored size, both as before.
- **What each piece is drawn by.** For the 47 pieces in five looks (plain, faded, tinted, turned, resized) 235 element trees were compared: none differs. The
  model file and the picture in the picker are the same for each.
- **Who names them.** 2,538 names that left a line were looked up in 6,392 text files of the new state. No code, workflow, tool or living note names a file, a
  class or a part of the old furniture any more; dated notes and records do, and stay.

The saved plan, the element trees and the names compare the state before with the fifth step. The sixth touches no code that draws furniture, and the seventh
takes one line out of the timeline's preview that could never act.

## When a crafted model fails

The same as before: it never fell back to an older piece. Code that throws reaches the boundary round the 3D view; a picture that cannot be painted leaves the
piece in its resting colours; a batch that cannot be made is drawn piece by piece in the plan, and left out in
the timeline's preview.

## Test cases

774 in the files that change before, 479 after, as the runner lists them. 348 went with 25 test files. The files that stay have 16 fewer, 67 more for the
crafted models, and two that a fresh reader asked for. The six Python cases beside the trials' scripts were run by no workflow.

Of what the old tests held and no other test did, this is asked of the crafted models now: the catalogue's width, depth and height for each of the 17 pieces,
the chairs' backs behind the front, a ghost's colour and fading on all that is seen, and that a piece in the hand takes a new colour and fading when it is told
one, and gets its own back. (By that a set turns brick red where it can't stand.) Two things that the trials' cases also held are asked by a case that stays:
no shadow map without the open sky, and the same lights when a room has no capture. The shadow map under the open sky, over the drawn hall alone, has its first
test.

Two general rules of the old models did not come over, because the crafted models never kept or never asked them: that no part stands more than a millimetre
free of the rest (14 of the 44 have such a part, up to 8 mm, the servery's castors), and that a model lets go of its materials (it does, and no test asks it).

## Checks

- On hosted Linux machines, on the first six commits: `scripts/check.sh` (lint, the types of the packages that change and of those that depend on them, and the
  tests related to them: in the web app 682 files with 15,656 cases passed; 22 more run only under conditions of their own, the built site among them), and the types
  of every package. All green.
- There the site was built at each of the seven states, the one before the row and the one after each commit, and compared with the one before, page by page, script
  by script and style sheet by style sheet (359 files; the furniture models, the pictures under `public/` and the maps were not compared, they are copied as they are):
  - after 1 no byte differs;
  - after 2 the planner's script is 4,510 bytes shorter and its style sheet 3,145;
  - after 3 the planner's script is 128,395 bytes shorter and the shared 3D library 1,694;
  - after 4 the planner's script is 2,561 bytes shorter; the helper that shows a stand-in when a model file fails to load, which the walkthrough still uses, moved from a
    shared script into the walkthrough's own (523 bytes less there, 460 more here), the same code;
  - after 5 the planner's script is 19,223 bytes shorter;
  - after 6 the planner's script is 6,043 bytes shorter, two scripts of the 3D library's side 18 and 8, and the small picture of 178,608 bytes leaves the built site.
  - In the other scripts that differ only the short names changed that the build gives, and in two of them only the order in which files are listed.
- The four tests of the built site passed on the sixth state: 90 cases.
- On hosted Linux machines too, on all seven commits together with the web pages' and the 3D parts' steps that go live before this one (T-1139, T-1138,
  T-1142): `scripts/check.sh` (in the web app 745 files with 17,160 cases passed), the types of every package, every browser case that needs neither the
  graphics card nor the built site (434 passed, 54 run only under conditions of their own) and the four tests of the built site (90 cases). All green.

On the writer's side, single files only:

- The changed test files and their neighbours after the fifth commit: 45 files and 961 cases, all pass. After the sixth, the file that holds the planner's
  lights: 12 of 12, and it fails with a shadow map always asked for (6 cases) and with the hall's lights tied to a capture (2).
- Each new check was seen to fail with the product changed, which was then put back: a model a fifth too large, a chair turned round, a ghost without its
  colour, without its fading or without its own colour afterwards, a right column that keeps the first view. A model 2 percent too large is caught for 16 of
  the 17 pieces, one 2 percent too small for all 17; the table microphone, about 2 mm too large, slips through.
- A fresh reader's findings are the seventh commit. Each of its two cases was seen to fail, with twelve faults planted one at a time. For the shadow map: never one
  under the open sky, one always, none in the mode that the planner starts with, one over the hall's capture too, one in any drawn room. For the piece in the hand:
  told a new colour or a new fading that it does not take, told only once, or not given back its own.

**A look at the planner without this step and with it.** On hosted Linux machines, in a browser that draws in software, each state was photographed twice, the two in turn on one machine: 174 views. 173 of them are the same to the pixel, and so is the list that was kept beside each picture of everything the room draws (every mesh, line and light with its size, place, colour, material and shadow). The other one, the drawn hall by night, differs by at most 3 steps of 255. That is less than two pictures of one and the same state differ there, because its light was still gliding when it was taken. The writer looked at all the views, at most of them side by side on sheets. They show:

- each of the 44 pieces of the catalogue that are drawn, close, and all of them side by side from three sides;
- the 17 pieces in the hand; 14 of them set down, dragged and let go; twenty of each of the 17 side by side;
- an older saved dinner, clothed and set, with pieces of other sizes, a laptop and a microphone on a table and a lectern on the stage;
- the timeline's preview at five moments while it fades, and at five while its pieces move;
- the right column with a lectern selected, in Design, Flow, Costs and Design again;
- a lectern, a round table and a trestle held where they can stand, over a table, at the wall, and free again;
- the drawn hall with set tables on a summer's noon, a winter's morning and by night;
- a lectern, a chair and a platform tried with a tap, on a phone 390 wide and on one 320 wide.

What this look left out: the round table and the two plain trestles were not set down in it, because the planner asks first how many chairs they get, and on the phones only the lectern was set down: the chair was tapped onto the spot where the lectern stands and the platform would have gone through the wall, and the planner let neither down. A second, smaller look goes into just these; the request says what it showed. The pictures were taken on `2ad0d1da8`; what landed since (#908, #909, #910) changes nothing that the planner draws. The check on the graphics card is still to come.

The live database was not asked which ids it holds: a piece with an id that no version of the catalogue had draws nothing, before and after.

## Seen, and left

- The code that gathers a batch can still wait for a model file and still unfolds repeated parts inside a model. No piece of the catalogue needs either now. It
  is the next step, with the comments that speak of imported models.
- The microphone stand is drawn 95 mm narrower and 146 mm less deep than the space the catalogue gives it, and the projector screen 40 mm narrower and 20 mm lower. The
  new test holds these differences where they are.
- A parked request (#485) has a test that opens the panel's store. Whoever takes it up again leaves that part out.
- Goal 23's waiting T-1095 runs the tests of the trials' folder (`tools/furniture-lighting`) in CI. Whichever of the two lands second takes those lines out.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`. Going back is one plain revert of the request.
