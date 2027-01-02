# T-1143: the furniture that the crafted models replaced, and September's trials of its light, leave the code

- Status: In review, in two pull requests. The first is live (#911, live since 1 January 2027, 10:55 UTC). This is the second, the 20 supplied models: its section stands at the end.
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
  (`/dev/furniture`) stay with them (until the second request, below: it takes out the models, the loader and the comparing on that page).
- The crafted models, the three table dressings and the table settings. Of their own files only the crafted models' two tests were touched.
- The names that other code asks for: `FurnitureProxy`, `resolveFurnitureMeshKind` (two kinds instead of thirteen, or none) and `standaloneFurnitureMeshUrl` (the last until the second request, below).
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
free of the rest (14 of the 44 have such a part, up to 8 mm, the servery's castors), and that a model lets go of its materials (it does, and no test asks it until the second request, below).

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

- The code that gathers a batch can still wait for a model file (until T-1138 took that out) and still unfolds repeated parts inside a model. No piece of the
  catalogue needs either now. The comments that speak of imported models are put right by the second request, below.
- The microphone stand is drawn 95 mm narrower and 146 mm less deep than the space the catalogue gives it, and the projector screen 40 mm narrower and 20 mm lower. The
  new test holds these differences where they are.
- A parked request (#485) has a test that opens the panel's store. Whoever takes it up again leaves that part out.
- Goal 23's waiting T-1095 runs the tests of the trials' folder (`tools/furniture-lighting`) in CI. Whichever of the two lands second takes those lines out.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`. Going back: once the second request is in, that one goes back first. Then this one, by a revert that keeps T-1177: the clocks of four page tests, which travelled in the same landing. Nothing is stored.

## The second request: the 20 supplied models leave too

- Source: the owner's yes of 27 December 2026 to these files by name. The question said that a copy is put aside first and that they leave last. The release added
  a condition: pieces that stand in anybody's saved layout still draw.
- Meant to change nothing that a visitor or the venue's staff see. No migration, no setting. `package.json` files and the lockfile are not touched.

### What went: 69 files, 5,026 lines fewer, 28 files whole beside the 20 models (this record not counted)

| What | How much | Why it was idle |
| --- | --- | --- |
| The 3D models that the owner supplied for 20 pieces, under `packages/web/public/models/furniture/<piece>/v1/`: 19 `model.glb` and the Burgess Turini's `chair.glb` | 20 files, 71,153,076 bytes | since T-675 the planner draws each of the 47 pieces of the catalogue in code, or, for the three table dressings, not at all |
| The note on where each model came from (`provenance.json`) | 20 files, 4,187 lines | it describes a file that is gone. 19 of them also say how the picture that stays was made; the copy outside the repository has them |
| Their recipe in `packages/web/scripts/`: `prepare-furniture-batch.mjs`, `prepare-burgess-turini.mjs`, `furniture-batch-20260907.json` | 3 files, 492 lines | nothing calls them; they made the models and the notes |
| The loader: `GltfFurniture.tsx`, `gltf-furniture-instance.ts`, the choice of an address (`standaloneFurnitureMeshUrl`), and the key of its own that a loaded material got in the batches | 147 lines in two files that go whole, 19 net in two that stay | only the comparing view of `/dev/furniture` still used it, a page of development builds. The listening for a model that comes late went before, with T-1138 |
| The comparing view itself | 33 lines net in `FurnitureLabPage.tsx` | the comparison is done; the page shows the crafted pieces alone |
| `meshUrl` on the web app's own form of a catalogue piece | 3 lines net in `catalogue.ts`, in a commit of its own | nobody reads it after the loader |

### What stays

- The 20 pictures `v1/preview.webp` (140,018 bytes) beside them. The catalogue and the API's answers name them, and the dashboard shows one where a
  piece has no crafted picture. Today every piece that has one of them has a crafted picture as well.
- The addresses of the models (`meshUrl`) in the shared catalogue, in the API's answers and in the database. The seed refuses a catalogue that differs from
  the database. The field's comment says now that the file is gone and that nothing loads it. Migrations are not touched.
- `MeshErrorBoundary`, which the walkthrough uses twice, and the harvest's way with a mesh of several materials and with repeated parts.
- `vercel.json`. A model's old address answers 404 and is not kept by any cache, as each missing file under a versioned folder does.
- The packages the scripts used (`@gltf-transform/*`, `meshoptimizer`, `sharp`): `tools/twin-forge` and `packages/reconstruction-foundry` use them.

### How it was shown

- **Nobody's plan loses a piece.** Of the shared catalogue only comments change. Each of its 47 short names is a crafted piece (44) or a table dressing
  (3), and `FurnitureProxy.test.ts` keeps it so: with one piece taken from the list of crafted ones, tests turn red. All 47 ids and all 47 short names, one
  unknown id and one unknown short name were looked up before and after: the same answers.
- **What is drawn is the same.** A test outside the repository placed all 47 pieces twice, and two ids that nobody knows, in the plan's layer and in the timeline's,
  held each piece in the hand and warmed each one, at both ends of this request. The two agree in each mesh, its order, place, layer, shadow and the content of its
  geometry, in its material's kind, name, colour, roughness, maps by name, opacity and way with depth, in the number of batches (179 in each layer) and in the
  number of times the models are gathered (once). What is painted inside a map was not compared; the files that paint them are not touched. In these two layers a
  dressing and an unknown id draw nothing, before and after. The plain shape that the timeline shows for a stored piece the catalogue does not know is not touched.
- **Nothing waits for a model.** The crafted pieces are built at once; the opening show and the previews wait for the painted maps, not for a model. With the
  parts of a piece planted to come a moment later, the case that gathers a piece into its batch turned red for each of the 44.
- **A page opened before the landing goes on.** Each address under `/models/furniture/` that the site before this request makes is a picture (`.webp`): one place for the
  crafted pieces, two for the setup cards, three fixed ones on the first screen, and the catalogue's 20. None of the files that go is a picture. Studio, which
  carries a copy of the catalogue, asks for the pictures only.

### Test cases

In the eleven test files that this request changes or takes out: 427 cases before, 421 after. The runner counted them at both ends; of the files that
other changes touched since, one lost a case and another gained one, so the sums are the same.

| Test file | Before | After |
| --- | --- | --- |
| `GltfFurniture.test.ts`, `GltfFurniture.lifecycle.test.tsx`, `gltf-furniture-instance.test.ts` (whole files) | 4 + 2 + 5 | 0 |
| `CraftedFurniture.test.tsx` | 2 | 4 |
| `InstancedFurnitureLayer.editable.test.tsx` | 7 | 9 |
| `WarmPlacedVariants.test.tsx` | 13 | 14 |
| `FurnitureProxy.test.ts` (one case out, one in) | 7 | 7 |
| `InstancedFurnitureLayer.harvest.test.ts` (one case written anew) | 6 | 6 |
| `crafted-furniture.test.ts`, `placement.test.ts`, `vercel-cache-headers.test.ts` | 313, 62, 6 | the same |

Three rules that only the loader's tests held are asked of the crafted pieces now: on leaving, a piece lets go of its own materials and not of the geometry that its copies
share (the last gap that this record named above); a faded piece writes no depth; a fade does not build the piece anew.

Trials with planted faults showed gaps that were there before this request as well, and that touch that condition. No unit test noticed when each piece was built as
the first of the list, when the layer's hidden copies were all built as the first kind, when a piece was drawn as its twin of the same shape (a black cloth as a white one;
13 of the 44 have such a twin), when a batch was drawn in another colour, or when a piece in the hand did not follow the next choice. One case places the whole catalogue now,
with an id that nobody knows among it, and compares the shape, the material and the colour of each piece's batches with its own model; one changes the piece in the hand, first
to one of the same size. The case that already compared a batch's colour knew only ordinary materials, which none of these pieces wears; it reads theirs now. Nor did the tests of
the layer and of the warm-up notice when a kind that came later was not gathered, when the next pool was not warmed, or when the hidden copies were shown; two cases and two
lines ask for that now.

### Checks

On GitHub's machines, on one tree with every finished step of the clear-up, these five commits among them:

- The whole suite of the web app: 24,589 cases in 1,258 files pass, 46 skip themselves there.
- `scripts/check.sh`: the lint of what changed, the types, and the tests that the changes touch.
- The lint and the types of every package, the whole suite of the shared types (4,674 cases), and the browser cases: 435 pass, 54 skip themselves there.
- Everything runs again in the pull request's own CI, and with it the check on a real graphics card.

### Seen, and left

- No test ties a piece to the material it should wear: the new case compares the batches with the same model that the planner builds. With twelve
  pieces exchanged for their twins where the models are listed, none of 413 cases in the five test files that were asked turned red, and none of 409 before this request.
- `lib/gltf-furniture-parts.ts` still cuts a mesh with several materials into its groups, and the harvest still unfolds repeated parts and still tells ordinary
  materials apart by their numbers and the names of three of their maps. No piece needs any of the three today. They are general, they have tests, and they are not part of
  this request.
- `MeshErrorBoundary` still says "falling back to procedural mesh" in the console when a model of the walkthrough does not come. The walkthrough has no such mesh.
- `/dev/furniture` leaves the space where the second model stood, so each piece keeps its place in the row; its four views are centred on it now, not between the two.
- `DrivenImportedOpacity` in `TimelinePreviewFurniture.tsx` fades the plain shapes of the timeline; only its name still speaks of imported models.
- Dated reports still name what went. `docs/reports/burgess-turini-chair-import-2026-09-06.md` names the chair's model, its loader and the script that prepared it.

To see a file again, in Git Bash or PowerShell 7 (Windows PowerShell 5.1 spoils the file and does not say so):
`git show 2e479f893d463a436285a88494b3bf17d3ec1dce:packages/web/public/models/furniture/<piece>/v1/model.glb > model.glb` (the Burgess Turini's is `chair.glb`). That commit of
master holds them all. A checked copy of them is kept outside the repository as well. Going back is one plain revert of the request.
