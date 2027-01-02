# The bridge contract: Trades Hall Studio and the Venviewer platform

**Status: draft 2, for review by Studio's builder.** 21 December 2026. Task [T-923](../state/tasks/T-923-the-platform-on-studio.md), [goal 22](../../goals/22-the-platform-on-studio.md). It replaces draft 1. Changed since draft 1: Studio's builder's answers of 20 and 21 December 2026, and a review of slice S1 read against Studio's code, are written in, and so is slice S1's reading as it is built. None of the platform's side is on master yet: slice S1 is built and under review. Studio's builder reports some asks of 8.2, or parts of them, built on its own branches; the platform relies on none of them yet. Studio's builder has not yet agreed this draft's wording, and no write opens before it has (8.5). What a person can do in the planner, capability by capability, is in [the parity table](studio-parity.md).

This document is written for a public repository. It says what each side guarantees. It holds no venue record and no person's details.

Written against the platform at commit `eb49e9138` and Studio's code build `84096cc4`, the start of the hash over Studio's 259 code files: the build Studio is imported at. Studio's builder works on its own branches from that import and names each later build by its hash. The Studio rows of section 11 hold for `84096cc4`; they are checked again at the build Studio's builder names as current before anything new rests on them. Studio is cited by module and function, never by line.

Marks. READ: read in source for this document. RUN: Studio's own functions, imported unchanged into Node and run on made-up plans for this document. REPORTED: read by an earlier reader of this slice and not read again. STATED: said by Studio's builder of its own code, and not read for this document. INFERRED: reasoned, with the test that settles it. "(E7)" points to row E7 of section 11.

| Word | Meaning |
|---|---|
| plan | One platform configuration: one room's layout and everything saved with it. Its id is the configuration's id. Its code is the six-character short code. |
| row plan | A plan whose record is its `placed_objects` rows, as every plan is today. |
| document plan | A plan whose record is a stored document. A plan made in Studio is one from the start. A row plan is adopted, and becomes one, at its first accepted save through the bridge. |
| bridge | This goal's code between the two sides: transport, the device queue, the four states. The only code that knows both. |
| working copy | Studio's own records, in the place its modules read them. |
| older planner | The planner the platform serves today. |
| unanswered save | A save this device sent and has had no answer to, because the connection, the server or the page stopped first. It may have landed. |
| Studio's builder | Whoever builds Studio's own modules. One owns the plan modules and the entry; the scene is shared, function by function, with whoever owns the rendering. They build every ask of 8.2 themselves, against the bridge's interface and fixtures (8.6). |
| set aside | Kept on this device, dated and restorable, for 30 days, at most ten for a plan and beside them the newest of the person's own last saves, in the browser's larger store, and read back before anything is replaced. Never holds a guest's name. |

## 0. The design on one page

### 0.1 What is decided

| Part | Decision | Why |
|---|---|---|
| The record | One typed document for each document plan, stored at one revision in a table of its own, `plan_documents`. The rows are a projection of it, written by the same write in the same transaction. | Studio keeps raw doubles, treats the order of pieces as identity and nests a stack inside its base. Rows hold millimetres and have no parent. The lossy step belongs on the derived side. |
| Notes on pieces | Never in the stored document or in the typed part of a frozen version. A note stays on its piece's row, where the platform protects it and removes it on its day. | Words cannot be taken out of a store that is identified by a digest (E12). |
| Guests' names and needs | Kept on the server from slice S6, beside the document and never in it, under the founder's rules of 19 December 2026 (section 7). | The same reason, and fewer people may read them than may read the plan. |
| Access | By the public-preview flag and the owner, as today's routes decide it (3.2). Having no owner never opens a plan. | One rule for both sides. |
| Transport | One read, one conditional write of the whole document, one light state read. | All four users can use it. |
| The lost answer | The save id is worked out from the plan, the revision, the document's digest and what the copy was read without, and is looked up first. 4.2 has the one exception. | An id that can be worked out again cannot be lost in a crash. |
| Identity | A piece has one id, made on the device. The client never says whether it is new. | The server can account for every piece it is sent. |
| The older planner | It opens a document plan and cannot change it. The refusal is part of the write itself (8.1). | It does not know the new fields. |
| Studio's source | In this repository, as a package, imported unchanged. Photographs and films are served from hosting and not committed. All venue material may be served publicly. Decided by the founder on 19 December 2026. | The bridge can use Studio's own functions instead of copies of them (8.3). |
| Order of work | The platform side and the bridge go ahead. Studio's builder makes every change inside Studio itself, against the bridge's interface and fixtures (8.6). This goal writes no Studio patch. Nothing of Studio's reaches master before its exact tree has been reviewed. | Studio's builder builds Studio's side (20 December 2026). Nothing in Studio changes without its builder. |

### 0.2 Where each fact has its one home

| Fact | Its one home | Other copies, and what they are |
|---|---|---|
| Pieces, stacks, table services, labels, table sets, rigid groups, planned guests, the brief, for a document plan | `plan_documents.document` | Rows and `guest_count`: a projection. History entries: past records. Frozen versions: copies. Device records: the working copy and the queue. |
| The same, for a row plan | the rows and `guest_count`, as today | The document the load returns is derived on each read. |
| A piece's note | its row, `placed_objects.metadata.notes` | The history entry's list of notes; the sheet's note fields in a frozen version. |
| Guests' names and needs, and which seats hold a card (from S6) | `plan_guest_cards`, those who have a seat and those who wait for one (7.9) | The device that typed them, until their day. A frozen version names the seats only. |
| Revision, and the count of removals for privacy | `configurations.revision` and `configurations.removals`, for both kinds of plan | The bridge remembers both, and the digest its copy descends from. |
| The plan's name | `configurations.name` | None. The event's name, `brief.title`, is another fact. The reviews desk goes by the plan's name, and shows the event's beside it where that is another (1.6). View-only links and the public PDF show the plan's name only. |
| Review state, visibility, picture, layout style | their columns | none |
| Instructions, kind of event, gangway review | `configurations.metadata` | Outside the document in version 1. 1.9 says what a save does to them. |
| Keys other services put on a piece's row | `carried`, in the stored document | They never travel to a device. |
| Guest list, table names, team notes, notes on single activities | the device | none |
| Motion and view choices, lighting, selection, undo | the device | none |

### 0.3 Invariants, each enforced and tested

| # | Invariant | Enforced by | Tested by |
|---|---|---|---|
| I1 | A document plan's rows, without their notes, are `projectPlanDocument` of its document. | One function, `writePlanDocument`, writes both in one transaction under the plan's lock. | T3. A read-only verifier recomputes every projection, in CI and nightly. |
| I2 | Nothing else changes the layout of a document plan. | The refusals of 8.1, inside the write; the row guard and the opening migration of 8.5. | Route tests with a race at each writer. A test holds the list of code sites that write rows, so a new one fails until it is classified. |
| I3 | The device copy is never the record. | At every open the bridge compares its base with the server's (3.8). | Matrix rows 17 to 23. |
| I4 | No piece note is in a store identified by a digest. | The writer removes notes before it stores. The frozen typed part is built from what is stored. | A note planted on every piece, one too long for the schema and one that is not text among them, is in no stored document, no `carried` and no typed part. |
| I5 | Only fields on the allow list leave the device. | The composer builds the document field by field. The server refuses a held field. | T4. |
| I6 | Opening a plan changes nothing. | Unsent work is defined by digest and by unanswered saves (3.8). | T6. |
| I7 | A guest's name or need has one home on the server (7.2), and is in no document, row, history entry, frozen version, picture, log, view-only link or public PDF. | No schema but the cards' own has a field for one. | A name and an allergy planted on every card are searched for in each of those places. |
| I8 | Words removed for privacy do not come back from a device through the bridge, to a row plan or to a document plan, and nothing else a person wrote is changed to see to it. Where the two cannot be told apart, the person is asked (4.6). | One count on every plan's own row (4.6), one for its cards (7.6), and the base's words kept on the device to compare with (3.7). | T8. Matrix rows 67, 68, 87, 92, 93 and 98. |

### 0.4 What this design accepts

1. Two physical shapes, the document and its rows. The writer, the refusals, the guard and the verifier are the price.
2. The rows are lossy on purpose: millimetres, flattened stacks, a simplified table setting. Nothing reads them back into a document plan.
3. Once Studio has saved a plan, the older planner can open it and not change it. Venue staff change it in Studio. Anyone who may change a plan may be the one whose save does this, so adoption has a switch of its own (8.5).
4. No merging of layouts in version 1. A clash is settled by the person: keep mine, or show the other.
5. A newer version enters a running Studio by a reload, which costs a few seconds and Studio's undo history.
6. The schema is strict. A field Studio starts storing before the contract names it stops the save, with the work kept on the device, until the contract is revised.
7. Among the losses that remain, each bounded, are: changes not yet sent, on a device whose stored data is cleared while the planner is closed (row 23); changes not yet sent from an older planner somewhere else when the plan is adopted (row 76); and changes not yet sent, kept only in a tab's memory because the device would not store them, when that tab closes (4.1, row 24).

## 1. The document

### 1.1 Two forms, and which digest covers which

| Form | What it is | Where it goes |
|---|---|---|
| `PlanDocumentV1`, what travels | The schema of 1.2 to 1.6. | To and from devices: the load, the save, an earlier version (6.6). Also the document inside a frozen version, without notes. |
| `StoredPlanDocumentV1`, what is stored | The same, less every `notes` and `noteHeld`, and with an optional `carried` record on each piece and stack member: the keys other services put on its row, and any known key whose value the schema cannot hold. Never a note, whatever its value: a note stays on its row. | `plan_documents` and the history entry. Never leaves the server. |

`carried` is in no load, no frozen version and no answer made from the history. No client can send it or add to it. It is taken once, from the rows, at adoption, so it is never larger than the rows were. It follows its piece by id, into a stack and out again, and goes when the piece goes.

| Digest | Taken over | Used for |
|---|---|---|
| `digest`, the reader's | What travels, as one reader was given it or sent it, less `noteHeld` marks and empty notes. | Unsent work, the base of a save, the save id. |
| `contentDigest` | What travels, less every note. It does not cover `carried`. | Naming a frozen version; "changed since it was sent". |

### 1.2 Top level

`plan-document.v1`. Every object is strict: an unknown key is refused with its path. The zod schemas in `packages/types` validate and never change a value.

| Field | Type | Notes |
|---|---|---|
| `schema` | the literal `"plan-document.v1"` | |
| `frame` | the literal `"real_m_v1"` | Metres and radians, y up; x and z are the room outline's x and y. The origin is the room's own, as its stored outline has it: the middle of the floor in the Grand Hall, and not in every room (E18). A positive yaw turns a piece's own x towards negative z on both sides (E18, E34). |
| `room` | `{ pieces: Piece[], tableSets: TableSet[] or null }` | `tableSets` is null when Studio's room record has no such list. |
| `rigidGroups` | `{ current: UUID[][], prior: UUID[][] }` or null | null when Studio holds no such record. |
| `counts` | `{ plannedGuests: integer 1 to 999999, or null }` | |
| `brief` | object or null | 1.6. null until slice S3. A bridge from before S3 that is given one has met a document it cannot read (1.10, item 7). |

Nothing about a guest is in the document, now or later. Name cards are in section 7.

### 1.3 A piece

Field names are Studio's own. A key Studio may leave out is optional here, and absence is kept: absent, null and a value are three things and each survives. Every text is well formed, with no null character and no unpaired surrogate, because the database refuses both.

| Field | Type and bounds | On the row |
|---|---|---|
| `id` | UUID in lower case, unique across pieces and stack members | `id` |
| `assetDefinitionId` | UUID. A new piece names one the catalogue has. A piece already in the plan may keep a retired one. All 47 ids match on both sides (REPORTED). | `asset_definition_id` |
| `positionX`, `positionZ` | metres, magnitude up to 99,999.999 | `position_x`, `position_z`, rounded by the column |
| `positionY` | metres, the same bound; the support height | `position_y` |
| `rotationY` | radians, magnitude under 1,000,000. Not normalised: Studio lets it add up. | as it is while its magnitude is under 999, otherwise less whole turns |
| `rotationX`, `rotationZ` | radians, magnitude under 1,000. Studio needs exactly 0. | the columns |
| `scale` | 0 to 100; a new piece is above 0 | held to 0.001 to 99.999 |
| `sortOrder` | integer from 0, optional. Kept and never used: the order of `pieces` is the order. | not written; `sort_order` is the running position |
| `groupId` | 1 to 120 characters with no white space and no `@`, or null, optional. Ties a chair to a dining table. Both sides make it from a UUID, and the bound keeps out an address and a name written with a space. A row plan's group of any other text travels under an opaque id made from it (1.8), so chairs stay with their table; the stored text never travels, though a short one can be found from its id (1.8). | `metadata.groupId` |
| `clothed` | boolean or null, optional | `metadata.clothed`; a null is left out, as today's read of the rows expects |
| `clothStyle` | `"white"`, `"black"` or null, optional | `metadata.clothStyle` |
| `tableSetting` | null, `"dinner"`, or `"service-0"` to `"service-63"`, optional. Kept exactly. | `metadata.tableSetting`: `"dinner"` for `"dinner"` and for a service with plates, else null. `metadata.serviceToken`: the exact token, for a `service-` token only. |
| `chairStyle`, `centerpiece` | text up to 40 and up to 80, or null, optional | the same names |
| `label` | text of 1 to 80, optional | `metadata.displayLabel`, by the one rule for table names in 1.9 |
| `notes` | text up to 500, optional. An empty note is no note. | `metadata.notes` when not empty |
| `noteHeld` | the literal true, optional. Server to device only: the piece holds a note this reader is not shown, or one the schema cannot hold. | never written |
| `stacked` | 1 to 15 stack members, optional, on top-level pieces only | one row for each member |

### 1.4 A stack member

A member is a complete piece, listed from the bottom up. The server checks that it holds no stack of its own, has no `groupId`, names the same catalogue id as its base, and has an id found nowhere else in the plan. Its own position and angle are whatever Studio stored and may be out of date by design, so they are not tested against the floor. How high a stack may be, and that members match in chair style and scale, are Studio's rules.

On the rows a member stands at its base's position and angle, with `metadata.stackBaseId` and `metadata.stackLevel` (1 for the first member), so ten stacked chairs count as ten.

### 1.5 Table sets and rigid groups

| Field | Type | Rule |
|---|---|---|
| `room.tableSets` | `{ groupId: as on a piece, ids: UUID[] }[]`, or null; up to 1,000 sets and 2,000 ids in all | Studio's `groups`, kept exactly, ids of pieces since removed included: Studio's chair count change depends on it (E35). |
| `rigidGroups.current`, `.prior` | rows of two or more UUIDs, none twice across both; up to 2,000 ids in all | Kept exactly. `prior` holds the other layout's groups, and its ids need not be in the room. Studio accepts that (RUN). |

Neither is written to the rows.

### 1.6 The brief: event, schedule and guest flow (from slice S3)

| Field | Type and bounds | Studio field |
|---|---|---|
| `title` | text up to 80 | `plan.title` |
| `date` | `YYYY-MM-DD` or `""` | `plan.date` |
| `guests` | `""` or `"1"` to `"999999"`, the text Studio holds | `plan.guests` |
| `exclusive` | boolean | `plan.exclusive` |
| `schedule` | up to 80 activities, in Studio's order | `plan.entries` |
| `schedule[].key` | UUID, required, each once in the schedule (A13) | `key`, optional, on Studio's own branches only (STATED) |
| `schedule[].room` | one of Studio's ten room keys; six map to a space by slug | `id` |
| `schedule[].use` | text up to 30 | `use` |
| `schedule[].time`, `setup`, `finish` | `HH:MM` or `""`, the venue's wall time | the same |
| `schedule[].fold` | 0 or 1 | the same |
| `schedule[].layout` | `""`, `theatre`, `classroom`, `dinner` or `reception` | the same |
| `schedule[].guests`, `covers` | `""` or a decimal text | the same |
| `schedule[].coversReview` | boolean | the same |
| `flow` | absent, or `{ start, total, links[] }`: a room key; 0 to 999999; up to 80 links | `plan.flow` |
| `flow.links[]` | `from` and `to`, room keys; `kind`, one of `timed`, `window`, `all`; `unit`, one of `everyone`, `people`, `percent`; `amount`, 0 to 999999; `time` and `end`, `HH:MM` or `""`; `duration`, 1 to 720; `fold` and `endFold`, 0 or 1 | the same |

The brief is stored with the plan its holder has. It is not a platform event: those are goal 23's, and a desk reads the brief from the frozen version. The schema takes exactly what Studio's own `cleanPlan` leaves as it is, so a brief that is placed comes back unchanged and is no work that somebody did; a test runs the one over the other both ways (E37).

**What the venue is shown of it.** The reviews desk shows what the version sent last says of its event, and never what has changed since: `GET /configurations/reviews/pending` gives it as `planned`, null where the plan says nothing (`packages/api/src/services/planned-event.ts`). Its running order stands in Studio's own order, by the clock, with an activity that has no time last. The day is the planner's word and is held in no Diary, so the desk writes it under what the Diary says, only where the Diary says none or another, in words that nobody takes for a booking ("They have Saturday 2 October 2027 in mind"), and the mail to the reviewers names it as "Day in mind". How the guests move between rooms (`flow`) is not shown there.

**An event that nobody has given anything of is null.** Studio writes its event record as soon as somebody opens the desk. A record in which every field is as Studio makes it is no brief and no unsent work, so opening a plan never makes a save.

**An activity that has no key stops the save**, by its place, as a field that this contract does not name does. Studio gives every activity a key as it is made, so none under a plan is without one. Sent without its event, the plan would lose the one it has.

### 1.7 What is not in the document

| Studio's record or field | Where it lives |
|---|---|
| The room's `rev`, `when` and `selected`; the previous layout | The device. A change to these alone is not unsent work. |
| Undo records, the room's and the event's, and the room's three earlier layouts | The device, in this tab only, under the plan's scope. Never sent. |
| The event's `stops` | Nowhere. Studio rebuilds it from the plan and does not read it when a plan is there (E37), so the bridge fills it the same way. |
| The event's `linen` and `reduced` | The device: one person's view and motion choices. |
| The event's `draftId` | The device. It is no identity on the platform and never a reason to open a plan. Studio keys some of its own records by it; under the bridge it is the plan's own id, which the bridge writes there. |
| The event's `notes` and `questions`, notes on single activities, team notes, table names | The device (ruling 3). A brief that comes in leaves them as they are: an activity finds its note again by its key. The note of an activity that the plan has no more goes to the event's own `notes`, on a line that says when the activity was, whoever took it out: it is written nowhere else, and is never lost to somebody else's change. So Studio keeps up to 4,000 characters of those notes on a plan, where it cuts them at 500 without one: what it cuts is gone. |
| Questions for the venue | The device. They travel once, as the message of a send (6.1). |
| Name cards | The device, and from S6 the store of section 7. |
| The guest list | The device in version 1 (7.8). |
| The sample-list marker | The device. The bridge sets it, so no sample list is made for a real plan. |
| Lighting, cues, motion, sound, first visit, edge pan, movement | The device. |
| A stack's height, a table's seats, `isStudioDefault` | Nowhere. Studio works them out as it reads. |
| The set-ups for each activity | The device, under the plan's scope. Never sent. Studio keeps no guest's name, label or contact detail in them (STATED). |
| The stall board: trading names, requests and arrival marks, by table | The device, under the plan's scope, until its own day. Never sent. |
| What somebody draws on the floor of the hall | The device, under the plan's scope. Never sent. It is written on a plan that can only be looked at too: it is no change of it. |
| A trial's ticket and a visit's ticket | The device, in this tab only, under the plan's scope. Never sent. They may be written on a plan that can only be looked at: what they show is no change of it. |
| What the venue's crew writes down of the kit that is brought in | The device, in this tab only, under the plan's scope. Never sent. It is about no piece of the room, so it stays when another version comes in, and goes when another plan is opened in the tab, when somebody else signs in and with the tab. Its receipt says `durable: true` where the tab took it, so that the sheet can say whether it is there after a reload. It may be written on a plan that can only be looked at. |
| The guests' own list, the enquiry, what was printed, the dinner, the scenes and the lighting that go with a plan | The device, under the plan's scope. Never sent. The enquiry holds pieces that are off the floor, by their ids and with the words they had. The bridge renews no ids around it, and does not read it. Studio takes the labels and notes of those pieces out once words have been taken out of the plan (`plan.about.removals` has risen), and it goes thirty days after its last write. |
| Studio's own local events, and the chooser between them | The device, outside any plan's scope. Never sent, and never a way to open a plan on the server (3.8). |
| A lock on a piece, `locked` | Not in version 1. Studio's room reads one (`chairLayout.js` `protectedRows`, `layoutChange.js` `customFurniture`) and no module of the room sets one (READ); the bundled 2D editor carries one on its own items (REPORTED), and is not offered on a bridged plan (A8). No writer of the platform stores one and no reader of the platform reads one, so a row's `metadata.locked` is no lock a planner set: it stays in `carried` with other services' keys. A record that holds one is not composed into a document. Carrying it would be a change of shape (1.10, item 7), agreed first. |

### 1.8 A document derived from rows

`documentFromRows(rows, planId)` is pure and used for every row plan. It never fails for a stored plan. The plan's id is what an opaque group id is made with.

| Row | Document |
|---|---|
| rows in order of `sort_order`; among rows of one `sort_order`, those whose `displayLabel` is only the word Table and a number, in any case, first, by that number; then id | `room.pieces` in that order, each with its `sortOrder` |
| numeric columns | numbers |
| known metadata keys, `displayLabel` | the fields of 1.3 |
| a numeric column that is not a number, or is past its bound (only a hand puts one there) | 0, or 1 for a scale. The stored value stays on its row. |
| `metadata.groupId` that is text the schema cannot hold: white space, an `@`, empty, longer than 120, or not well formed | The group is kept: every piece of it gets one opaque id, `planOpaqueGroupId(planId, text)`. It is `g-` and the first 32 hex digits, in lower case, of the SHA-256 of the UTF-8 bytes of three lines joined by one line feed, with none after the last: `venviewer.plan-group.v1`; the plan's id in lower case; and the text, as stored and with no Unicode normalisation, as ECMAScript's `JSON.stringify` writes it: between double quotes, with a quote, a backslash, a character below U+0020 and a lone surrogate escaped, and every other character, outside ASCII too, as it is. For the plan `c4e2a7d1-58f0-4b39-a6e3-91d7f02c5b18` and the text `top table` it is `g-1e8f2b477e35e52892a53267e1bf5c2f`. The older planner moves a table and its chairs together by any text, and Studio seats a chair at the nearest dining table of its group, so dropping it would part chairs from their tables. The id is the same on every read of the plan and differs from plan to plan, so plans cannot be matched by it. It holds none of the text, but it is not secret: whoever holds the plan's id can hash texts and compare, at least about 300,000 tries a second on one ordinary processor thread (measured with Node's own SHA-256), and far more on a graphics card, so a short or common text, a name among them, can be found from it. That exposes nothing new: every reader who is given the id can already read the text through today's routes (E1, E2). Two texts of one plan share an id only if 128 bits of SHA-256 collide. The text stays in `carried`. |
| a note the schema cannot hold, too long or not text | It stays on its row and goes nowhere else. That one piece is marked `noteHeld` for every reader. No other piece is affected. |
| a stored key called `noteHeld`, `serviceToken`, `stackBaseId` or `stackLevel` | Nothing: ignored. On a row plan these are nobody's words. The piece gets no mark from it, and the key is not in `carried`, where it would pass for the projection's own. |
| any other key, and a known key other than `notes` whose value does not fit (a `groupId` of text as well, beside its opaque id) | `carried` |
| nothing | `tableSets`, `rigidGroups`, `plannedGuests` and `brief` are null. The stored `guest_count` stays where it is and travels as `plan.guestCount`, so it never stands in front of a number the organiser types later. Where that number is the one that the event gives, a reader who is not shown the event is told 0 in its place, here and by the older routes that answer a plan to its link. |

Every value of the document's own fields that it does not carry as it is stored is named in the answer, piece by piece (`decisions`, 3.4): `number-replaced`, `group-opaque`, `kept-on-server` (with the document's name for the field, `details` when a row's details are not a record) and `note-unreadable` (only to a reader who is shown notes), by the piece's id and the field, never by the value. Another service's key is that service's, and is neither named nor reported. What the first save does with a group's stored text is open (10).

The older planner stores a piece placed in its 3D room at `sort_order` 0 (E45), so in a row plan many pieces may tie. Studio numbers the dining tables in piece order (E44). The older planner writes "Table N" on a dining table only while its table numbers are on, and they are off unless a device asks for its newer frame (E42), so a table placed in its default frame is stored with no label. Tied pieces that wear such a label go by its number, and two that wear the same number go by id; tied pieces with none go by id. So when every dining table of a plan has one `sort_order` and they wear Table 1 to N, each number once, they keep their numbers when Studio first saves the plan. Otherwise (no label, a number missing or worn twice, or a table of a later `sort_order` wearing a lower number) Studio numbers them in this order (1.9), and a different `sort_order` still comes first. How many row plans tie, and how many wear such labels, is not known: no stored plan was read (E45). This order does not settle how an older plan keeps the numbers its organiser saw. Revised on 21 December 2026 from "then id", before any digest of a row plan is stored (S2), since the order is in every digest.

### 1.9 The projection, and facts beside the document

`projectPlanDocument(stored)` is pure: one row for each piece and member in a depth-first walk, with the running position as `sort_order`. Row metadata is the piece's `carried` keys with the keys of 1.3 and 1.4 over them; an opaque group id is written to a row only as section 10 allows. The writer adds the note. Rows go through the existing batch writer, so each keeps its coordinate write token and today's rounding (E8). Which pieces are dining tables, and the 65 table setting tokens, are constants in `packages/types`, held equal to Studio's `catalogue` and `settingTokens` by a test that imports them.

**What a table is called.** One function, `tableLabel`, for the projection and for the facts of 6.4. Studio numbers the dining tables from 1 in piece order and reads no label to number them (E44). The older planner writes "Table N" on a dining table itself while its table numbers are on (E42), so a label of that form is taken for a number and not a person's words.

**When a number would change.** A save makes an older plan Studio's, and from then on its tables wear Studio's signs and the platform's rows count them in the document's order. So the bridge compares the number each table wore with that count, and with what Studio says its own signs say. Studio says it before anything is drawn and again whenever its room is another one, and the bridge keeps it with the room it was said of. Where one number would change and nothing is unsent, the plan is only to look at. That is judged after every event and by each page for itself: a second tab may have brought in a version whose tables the older planner has numbered anew. Nothing is numbered anew by itself.

- A dining table with no label, or with one that is only the word Table and a number, in any case, is written with its number in Studio.
- Any other label is a person's words and is written as it is.
- On a piece that is not a dining table, a label that is only the word Table and a number is written unless a dining table or an earlier piece has that number.

So no two rows carry one number, and today's sheet prints the number the organiser sees. The document keeps every label as it was given. How an older plan keeps the numbers its organiser saw, and when the person is shown a number that would change, is open (10). No write opens until a difference between those numbers and Studio's is detected before display or guest matching (8.5).

A document save also keeps these true, in the same transaction:

| Fact | What a document save does |
|---|---|
| `guest_count` | Takes `counts.plannedGuests`, the room's own count; if null, the stored brief's `guests`; if that is empty too, stays as it is, but for one case: where the event alone had given the number and it is taken out of the event, it becomes 0, which is how a plan says that none is recorded. |
| `metadata.gangwayReview` | When a piece is added, removed or moved it is taken out, because it describes another layout and carries the venue's decisions on it (E20). The history entry keeps it. **The build's note (T-926, 24 December 2026).** A piece of another size, or of another kind under the same id, counts as moved: a larger table narrows a gangway. **The build's note (1 January 2027).** A send works it out anew (6.10). A save that moves nothing but gives a table another name or group puts the new name into the list. |
| `layout_style` | Set when a plan is made, and by no screen after that (E20). When a document save adds, removes or moves a piece it becomes `custom`, and the history entry keeps the earlier word. A plan made through the bridge starts as `custom`, as a public plan does today. |
| `updated_at` | Advances, as at every save today: the sweep and the keeping periods go by it. |
| Instructions, kind of event, name, visibility, picture | Left alone. |

### 1.10 Digest, limits and versions

1. A digest is the SHA-256 of the house canonical JSON (E25), taken over the JSON as parsed, so a key with no value is not in it. Keys are sorted; numbers are as JavaScript writes them.
2. The server validates every document it accepts. The bridge validates every document it receives and every one it composes.
3. Limits: 1,000 pieces counting stack members, which is Studio's own ceiling; 80 activities; 80 flow links; and for the request 2,000,000 bytes, the API's general limit, or 1 MiB from a `maker` or a `link` reader (3.2), signed in or not. A generated dinner for 120 guests is about 60 KiB and a plan of 1,000 pieces 451 KiB. A document at every bound of the schema is 1,553 KiB in letters of one byte (RUN), which the general limit holds. The load carries the limits for its caller.
4. Cross checks: ids unique; a member matches its base; a room key belongs to the venue.
5. Not checked by the server, because the rule is Studio's or not yet decided: door spaces, chair stock, stack heights, seats at a table.
6. A stored value the schema cannot hold never stops a load (1.8). The 1,000 is a rule for saving: a row plan that already holds more is loaded whole, to look at.
7. Every change of shape is a new schema name with a pure upgrade function. A bridge that meets a document it cannot read opens the plan to look at, says the planner needs reloading, and never saves. For that the answer is read in two steps (`readPlanLoadResponse`): the envelope, whole or refused, and then the document on its own, so a document of a later shape leaves the plan, its access and its revision readable.

### 1.11 The tests that show nothing is dropped

- T1, every record kind: Studio's records to the document and back are deep-equal, apart from the device fields of 1.7.
- T2, exact numbers: a document written to a real PostgreSQL and read back is deep-equal, a third of a metre and an angle of 40 radians included. This settles the one INFERRED fact the design leans on, that a JSON column returns every double.
- T3, projection: for every fixture the rows equal the projection, the older planner's read schema accepts every projected row, `documentFromRows` is total over generated rows, and over generated labels no two rows carry one table number.
- T4, canaries: marker texts planted in every held field, every device field and an unknown field of every record reach no request body, address or header.
- T5, Studio's own reader: `decode`, imported from Studio's package, accepts every room record the bridge places, and `cleanPlan` leaves every placed brief as it is.
- T6, opening changes nothing: for every fixture, open, change nothing, close. Only reads are sent and a row plan stays a row plan.
- T7, texts: the schema is walked, and every text in it is either on the list of 4.6 or of a form that can hold no person's name: an id, a fixed word, a number, a date or a time. An opaque group id (1.8) counts as such an id only once it is made with a key only the server holds (10).
- T8, removals: over generated sequences of two devices of one person, a colleague, the retention pass, an erasure, copied pieces and lost answers, no removed word is stored again unless the person was asked and kept it, and no other text the person wrote changes.

Fixtures are plans made with Studio's own layout generator and by hand, with invented content: furniture and counts. No photograph, film or survey image is committed.

## 2. Identity

| Thing | Rule |
|---|---|
| A piece | One UUID, made in the browser by Studio, or the id its row already has. It is the piece's id on the device, in the document, on the row, in a frozen version and on a name card. The server never renames a piece. |
| When it becomes the server's | At the first accepted save that contains it, once. Under the plan's lock the writer names every piece to the row writer as an identity. One that is a row of this plan is that row. One that is no row is inserted under that id. One that is another plan's row refuses the whole save, 409 `PIECE_IDENTITY_TAKEN`, and nothing is stored. The save's answer therefore speaks for every piece sent. |
| A stack member | Keeps its own id when stacked, split off and projected. Levels added by "stack one more" get new ids from Studio. |
| A replaced layout | Every piece and table set has a new id: to the server, all the old ones removed and new ones added in one save. |
| An activity | Its `key`, a UUID Studio makes and keeps through every edit, undo and merge, and through a move to another room. Never its place in the list: a brief with an activity that has no key, or two activities with one key, is not placed or stored. |
| A `local-` id | The bundled 2D editor can make one. The document refuses it. It can enter only with a device draft brought into a plan. |
| A device draft brought into a plan | Every piece, member and table set gets a new UUID through one map, applied to every record that names an id, the device's own cards included. The draft itself stays. |
| An id refused as taken | Renewed before Studio next starts, in every record that names it, each write read back. If one write fails, nothing is changed. |
| A plan made through the bridge | The device makes the plan's id, so the same request sent again finds the same plan. With somebody signed in it is a random id (version 4). With nobody signed in the device makes the claim secret first and works the id out from it (8.1). |
| A room | The pair of venue slug and space slug. Studio's six room ids are its own keys, mapped by slug in one table and never by position. The slugs are checked against the venue's live rooms before S1 closes. |

## 3. The load

### 3.1 One request

```
GET /plans/:ref
  :ref                   the plan's id, or its six-character code
  Authorization          a bearer token, when the person is signed in
  X-Plan-Claim-Secret    when this browser made the plan
  ?snapshot=<version>    kept for a frozen version, and refused: see below
  ?view=approved         the same, for the one that was approved last
```

No other query is taken. A request that holds any other key, or `view` with any other value, is refused, 400 `VALIDATION_ERROR`, before the sign-in or the plan is read, the same for every plan and none. A key this server does not name is never answered as if it were not there, so a later bridge's question is never given the live plan by a server that cannot answer it. The bridge builds the request from the reference alone and puts no part of its page's own path or query in it. Were the page's query passed on, it would be refused: Studio's names a tab `view`, and carries a quality, a trial, a guest count, a draft and more (READ, `app.js`, `roomSelection.js`), so that would be refused on every page, at once.

**The build's note (31 December 2026).** Neither `snapshot` nor `view` is built, and both stay refused. What was sent, and what was approved, is a version of the plan like any other. It stands among the plan's earlier versions, drawn from above, and one press opens it there (6.6). So a page always holds the plan as it is now, and no address leads to one that looks live and is not. What this gives up is walking about in the hall as it was sent.

Route names here are proposals; the behaviour is the contract. One route serves row plans and document plans, before and after a claim. The bridge never chooses between a public and a signed-in route.

- **A token that is sent and not valid** answers 401 `SIGN_IN_ENDED`. It is never read as no token. The bridge asks the sign-in library for a fresh one once.
- **Every refusal of the sign-in itself has the same two ways on**: "Sign in", and "Open without signing in", which sends the same request with no token, under the scope of no account (3.6). These are that 401 and the three 403s of today's sign-in check, `EMAIL_REQUIRED`, `EMAIL_UNVERIFIED` and `INVITATION_REQUIRED` (E41). Only `PLAN_NOT_YOURS` speaks of the plan, so the bridge reads any other 403 as a refusal of the sign-in. A page opened without signing in stays so while the sign-in library goes on naming the person whose sign-in was refused, also through a reload that the bridge makes itself. Once the library says that they are signed out, or names somebody else, that counts as on any page.
- **A sign-in that nobody could check refuses nobody.** The platform says so with a 503 `SIGN_IN_UNAVAILABLE` when it could not ask the sign-in service who sent the request, and the library says so when it gives no token and does not say that they are signed out. A plan whose work is on this device opens from there and is asked for again (4.5). Where the device holds nothing, the page says "Your sign-in couldn’t be checked" and offers "Try again" and "Open without signing in": a plan that anybody with the link may open need not wait for the sign-in service. With no connection at all it says that, and offers only to try again.
- **A plan that is not theirs, and one that is gone, leave somebody signed in one way on**: "Go to your home page", which is `/app`. An address that can be no plan's says "There is no plan at this address", and under it "Check that you have the whole link."; it asks nobody and offers nothing.
- **A 429 as the plan opens is an answer.** Thirty plans a minute are opened by their code from one network. Where the device holds nothing, the page says that too many were opened from this network, and offers "Try again".
- **A person's scope never sends without a token.** What is kept under a signed-in person's scope goes with that person's token or not at all: the load, the state read, a save, a send, the cards. Without a token the request would be answered as a stranger's, and the answer would say nothing about the person's own plan.
- **No token is not yet signed out.** The bridge asks the sign-in library itself, because the web application's getter answers null for every cause (E40). Signed out means one thing: the library is ready and holds no session. Sending then stops, `signed-out`, until a sign-in, and the library is asked again when the connection or the page comes back. In every other case the request has had no answer, and is tried again like any other: the library throws an error, its offline error or another; it has not loaded, works only in part or cannot load; it holds a session and gives no token. The wait for a token counts in the request's own time limit.
- **A page that was left because its person had signed out** is followed by nobody's page only where the library does not say otherwise. Whoever the library names when that page opens is who it is for: they may have signed in again in another tab while this one slept.
- **A code** draws on the code resolver's own allowance (E4): thirty a minute, counted as the resolver counts it, whoever is signed in, and one allowance for the two routes together. The limiter counts each route apart even when two name one group, so both are given the same limiter object. It runs at `onRequest`, ahead of the general limiter, and only when the reference is a code: the limiter lets through any request that another has already counted, so one attached as a pre-handler is never applied (E5). A request by id has the general limit. A test sends thirty-one codes in a minute, spread over both routes, and the last is refused.
- **The claim secret** is kept by plan id, so a load by code cannot present one (E28). The bridge keeps the code beside the id for plans it makes. For an earlier plan, when the answer is `as: "link"` and this browser holds a secret for `plan.id`, the bridge asks once more, by id, before Studio starts.
- The answer is sent `private, no-store`, because one address answers two readers differently.

**The build's note (T-1044, 24 December 2026).** What the bridge's browser half (`packages/studio-bridge/src/browser/`) settles:

- **How the sign-in library reaches Studio's pages.** Studio loads no script for it. The bridge brings in the script that the web application's own provider loads, from the host that the public sign-in key names; the build writes that key and the API's address into the module, and neither is a secret. It is brought in only where it may have something to say: the cookie that stands beside a session hints at one, or this browser remembers a person who worked here. Everybody else is signed out from the first moment, and their plan does not wait for it.
- **A token has ten seconds of its own**, because the library goes on trying for some minutes when its server does not answer. What the wait takes of a request's ten seconds is gone from them.
- **A library that did not come is failing, and nobody is signed out by it.** The next request tries it again, at a new address each time: Safari keeps a script that broke off half way for as long as the tab lives.
- **No request takes a cookie along or names the page it came from**, and a redirect is no answer.

### 3.2 Who may open a plan

Two columns of the plan's row decide its class, read as today's routes read them (E1, E2, E3).

| Class of plan | Its row | Who may open it |
|---|---|---|
| Public preview | `is_public_preview` is true | Anyone who holds its id or code. The browser that made it is known by the claim secret, the venue's floor by sign-in. |
| Owned | the flag is false and the plan has an owner | Its owner, the venue's floor, a platform administrator. |
| The venue's own | the flag is false and the plan has no owner, as when its maker's account has gone | The venue's floor and a platform administrator. Nobody else. |

The venue's floor is admin, manager, staff and hallkeeper, at the plan's venue.

| Caller, when not admitted | Answer |
|---|---|
| Signed in | 403 `PLAN_NOT_YOURS` |
| Not signed in | 404 `PLAN_NOT_FOUND`, as today's public read answers. The words say both things this can mean, with "Sign in" (3.4) |
| Anyone, at no such plan, or one deleted or swept | 404 `PLAN_NOT_FOUND` |
| A bad reference, or a query the address does not name (3.1); too many requests | 400; 429 |

A reader's class, `as`, is the first of these that fits: `venue` or `platform`, `owner`, `maker` (a public preview, with its claim secret), `link` (a public preview, for anybody else, signed in or not).

**The address's note (T-1089, 25 December 2026).** Every link to a plan, in mails, on the desks and in bookmarks, names the older planner's address, `/plan/<id>`. That one address decides where the plan opens, so no link is ever rewritten:

- **The older load answers carry `openIn: "studio"`** for a document plan, and no such key for a row plan. It is a word for what to do and not the plan's format. A page loaded before it passes over it.
- **The older planner's page then leads to Studio**, in its own place in the browser's history and before it draws the room, when `/studio/state.json` says that Studio is open. No answer to that within three seconds is a no, and the plan opens where it always did. It leads nobody away from another page they went to meanwhile. Where the browser keeps the page (it asked about words not sent, and the person stayed), the plan opens there after ten seconds.
- **It leads nobody on whose unsent work the older planner keeps on this device for that plan** (rows 15 and 76): work under their own account, or, while the plan is a public preview, under nobody's. That is the work this planner would open, and Studio's own link to it is this address, so the two have to ask alike: before a plan that is somebody's can be a document plan, the bridge asks after nobody's work only as this page does. A save from there is refused with 4.5's sentence, which now has a button to the plan in Studio beside it and no "Try again"; and where Studio's version is newer than the kept work, the choice between the two does not offer to put the older over it.
- **Nor somebody to whom the older planner still has to say something of another plan**: that its changes were lost on the way, or wait on this device.

### 3.3 What each reader receives

| Section | maker | link | owner | venue | platform |
|---|---|---|---|---|---|
| The plan's name, code, revision and review status; the venue; the room and its outline | yes | yes | yes | yes | yes |
| Pieces, stacks, table services, labels, table sets, rigid groups, planned guests | yes | yes | yes | yes | yes |
| Notes on pieces | yes | a mark in place of each | yes | yes | yes |
| What the document does not carry as stored (`decisions`, 3.4) | yes | yes, but this answer never says that a note could not be read | yes | yes | yes |
| The brief (from S3) | yes | withheld | yes | yes | yes |
| The venue's note with a review, such as what it asks to change, and no word of the sender's own (3.4, the build's note) | yes | no | yes | yes | yes |
| When the plan was sent to the venue, which version went, whether the plan was saved since, and which version was approved (3.4, the build's note) | yes | no | yes | yes | yes |
| Frozen versions (from S3) | yes | no | yes | yes | yes |
| A newer version made by someone else | when | when | when | who and when | who and when |
| Which seats hold a card (from S6) | no | no | yes | yes | yes |
| Guests' names and needs (from S6) | no (ruling 1) | never | yes | admin, manager and staff; not the hallkeeper (ruling 2) | never |
| `carried` keys | never | never | never | never | never |

An owner who works at the venue is told who and when, as today's rule has it (E9).

Who may change it: a plan is editable in the review states it is editable in today, and the venue's own admin and a platform administrator are never locked (E7). A `link` reader may save the sections they are shown.

### 3.4 The answer

```
200 { data: {
  envelope: "plan-envelope.v1",
  plan:    { id, code | null, name, class: "preview" | "owned" | "venue",
             format: 1 | 2, revision, removals, guestCount, savedAt,
             removedAfterHours: number | null },
  venue:   { id, slug, name },
  space:   { id, slug, name, widthM, lengthM, heightM, floorPlanOutline },
  access:  { as, mode: "edit" | "view",
             viewReason: null | "sent" | "in-review" | "approved" | "archived"
                         | "snapshot" | "saving-not-open" | "room-not-furnished",
             withheld: ("notes" | "brief")[],
             can: { claim: boolean, send: "enquiry" | "review" | null, withdraw: boolean,
                    share: boolean, changeUnderReview: boolean } },
  review:  { status, note | null, answeredAt | null, sentAt | null, savedSinceSent | null,
             sentVersion | null, approvedVersion | null },
  enquiry: null | { sentAt, version, savedSince, keyDigest },
  basis:   "live" | "snapshot",
  limits:  { pieces: 1000, bodyBytes, schemas: ["plan-document.v1"] },
  document: PlanDocumentV1,
  digest:  "<64 hex>",
  decisions: { id, kind, field }[],    // 1.8
  guests:  null,                       // null for ever: pages from before S6 admit nothing else here
  guestCards,                          // section 7, from S6: 7.4 and 7.9
  serverNow
} }
```

- **The answer is one picture.** The plan, its pieces or its document, its review, its version numbers and, from S6, its cards are read in one read-only, repeatable-read transaction, so `revision`, `removals`, `document` and `digest` always belong together. A save that lands during a load is wholly in the answer or wholly out of it. A test commits a save between a load's first read and its last.
- `format` is 1 for a row plan and 2 for a document plan. A document plan's document is read from where it is stored, in the same transaction, with each note from its piece's row; it is never worked out from the plan's rows. `removals` is the count of 4.6, for both kinds. It is 0 until the first S2 release begins to count, and the count begins at 1, so a copy read before then is never taken for a current one.
- `access.mode` is `edit` exactly when a save from this caller would be accepted now. The bridge never finds out what a person may do by trying it. A row plan that could not be adopted now is `view`: by 8.5, with `saving-not-open` or `room-not-furnished`; for a stored number the read had to replace (4.3, step 5), with a reason not yet named (10): the build's note below names it. In S1 every plan is `view`.
- `viewReason` is the first of these that holds: `snapshot`; the review state, as `sent`, `in-review`, `approved` or `archived`; `room-not-furnished`; `saving-not-open`.
- **The build's note (T-926, 26 December 2026).** A row plan that is not adopted as it stands, and a visitor's row plan (4.3, step 5, the build's notes), are `view` with `saving-not-open`, as one that adoption is closed to. There is no reason of its own for it: the person can do the same thing about either, which is to change the plan in the older planner.
- Whether Studio furnishes the room is read from the venue's and the room's slugs, never from `viewReason`, which names only the first reason that holds.
- `can.send` is `"review"` exactly when a send of the plan as this answer gives it would be taken from this caller now. The load and the send ask one rule (`planSendVerdict`), each in its own transaction: the plan is a document plan, sending is open, the caller is signed in and may act for the plan, and its review can be started from where it stands. Holding a public preview's link, or having made it, is not enough. It is `"enquiry"` for whoever made a plan that is nobody's, exactly when it would be taken with their enquiry (`planEnquiryVerdict`): the plan is a document plan, sending is open, its venue takes enquiries, and no review holds it. Else it is null.
- `can.claim` is true exactly when this caller holds what a claim asks for: the plan is a public preview, the secret of the browser that made it came with the request, and nothing of the venue's work hangs on it. It is true with nobody signed in too, and for the venue's own people who made the plan signed out: the claim itself needs a sign-in, and the bridge asks for one first (8.7). It gives nobody a plan.
- `plan.removedAfterHours` is how many hours after its last save the nightly clean-up removes the plan as it stands now, or null where something keeps it. The clean-up, the load and the state read ask one rule (`services/plan-keep.ts`): a plan in no account, in nobody's work and shown by no working link. The page says the day from it and from `savedAt`, and never works the rule out for itself. The state read gives it too, and beside it `canClaim`, which is the load's `access.can.claim`. So a page left open knows within the minute when a link is made or stopped, when the plan has gone into an account, and when the venue has begun to work with it.
- The room and the venue are given even when they have since been taken out of use, because their plans still open. They are given as they are kept now, to every reader who may open the plan, a reader by link too.
- A stored value that no writer makes and the answer cannot carry (a room's outline of fewer than three points, a room's measure that is not a number, a plan whose room is another venue's) is the server's failure: 500 `{ error, code }`, with the room named in the error log. It is never a 400, which would tell the person their request was wrong.
- `withheld` names the sections this class of reader is not shown, whether or not the plan holds them. From S1 it is `["notes", "brief"]` for `link` and empty for the others.
- `decisions` names every value of the document's own fields that it does not carry as it is stored (1.8), in the order of the pieces: `{ id, kind: "number-replaced", field }` with `field` one of the seven numeric fields; `{ id, kind: "group-opaque", field: "groupId" }`; `{ id, kind: "kept-on-server", field }` with `field` one of `sortOrder`, `groupId`, `clothed`, `clothStyle`, `tableSetting`, `chairStyle`, `centerpiece`, `label` or `details`; `{ id, kind: "note-unreadable", field: "notes" }`. Never a value. This answer gives a reader who is not shown notes no `note-unreadable`: to them the note is withheld either way. A plan with a decision is answered as any other; what the bridge makes of one is its own (a plan whose numbers were replaced is not as stored, and such a row plan is not adopted, 4.3 step 5). Empty for a plan read as it is stored.
- The revision is in the body. The `ETag` header is not used: the cross-origin policy does not expose it (E24).

- `enquiry` is the last version that went to the venue with an enquiry: when, which, whether the plan was saved since, and `keyDigest`, the digest of the key that its press was made with (`digestOfEnquiryKey` in `plan-enquiry-key.ts`). Whoever holds the key finds in it what became of their own press, and nobody can work the key out of it. It is made from the stored key at each reading, and the venue's desk is not told it. It is null for a plan of which none did, and for a `link` reader. It is no part of `review`, which an enquiry does not touch, and a plan that is claimed afterwards still says it.

**The build's note (T-1052, 24 and 25 December 2026).** What `review` and `savedAt` say, where the lines above say nothing:

- **`review.note` is the venue's.** It is given in `changes_requested` and in `rejected`, and is null in every other state. The plan's row keeps one note for the whole of a review, written over by every move but an approval, whoever makes it: what an organiser writes as they send the plan, or take it back, stands where the venue's answer does. A note given with an approval is kept in the review's history and not on the row, so it is not in this answer.
- **`can.share` says whether this reader may give out links that only show the plan** (6.5): whoever made a plan that is nobody's, the owner of an owned one, and the venue's staff, managers and administrators for one that is the venue's own. An API from before the field says nothing of it, and a page then offers no links.
- **`can.changeUnderReview` says whether a review leaves this reader free to change the plan.** It does so for the venue's own admin and for the platform's, and for nobody else: the venue's managers, staff and hallkeeper are held by it as the planner is. It is said in every state, because it has to be known before the plan is sent, and it is the lock's own rule (`canOverrideReviewLock`), not a second one.
- **`review.answeredAt` is when the venue gave the answer that stands,** in the same two states as the note, and null in every other. It is the time of the review's last move into the state the plan is in, from the review's own history; null when nobody recorded that move. The venue can send a plan back twice in the same words, and the state and the note are then the same: only this says that the second answer is another one, so whoever shows the note goes by it.
- **`review.sentAt` is when the plan last went to the venue,** given while its review holds it: `submitted`, `under_review`, `approved` or `archived`. It is null once the plan is its planner's to change again (taken back, sent back for a change, turned down), and when no time was kept. The row keeps the time of the last send through all of those states, so the state decides.
- **`review.sentVersion` is the version that went then.** It is null when `sentAt` is, and for a plan that went without a record of what was sent, as every row plan does. The send is the one whose time the plan's row keeps, and not the latest of the plan's sends by time: the clocks of two servers differ, so an earlier send can carry a later time.
- **`review.savedSinceSent`** says whether the plan was saved again after that send: whether its revision is another than the one that was sent. A new name, a step of the review and an erasure move no revision, so none of them is told as a change. It goes by the saves and compares no content: a change that was made and put back still counts. It is null whenever `sentVersion` is.
- **`review.approvedVersion`** is the highest version the venue has approved, of a plan of either kind, whatever its review has come to since.
- All five are null for a `link` reader, as the note is: not even that a version exists is said to them.
- **`plan.savedAt` is when the plan was last saved.** For a document plan that is when its stored document was: sending the plan, asking for a change to it or giving it another name moves the plan's own time and is no save. A row plan has no other time than that, so one that has just been sent says that it was saved then.
- **What a later release may add to an answer.** A planner stays open for a day and longer, and the platform is released under it; and for some minutes after a release a page can be newer than the API that answers it. So the shapes of the answers hold the platform to what they name, and a page reads more loosely (`readAnswer` in `packages/types/src/plan-answer.ts`): it leaves out a field that it does not know, anywhere in the answer but in the plan's document, and reads the rest as strictly as before. That goes for every answer on the plan's routes, the details of a refusal among them. What follows from it:
  - A field that an older page may overlook is simply added. A page of the same release reads it as missing from an older API, with a default that offers less and never more.
  - What an older page may not overlook is never one more field. It is a new value of a list the shape names (a reason in `viewReason`, a part in `withheld`) or a new name for the answer, and an older page then takes nothing from it.
  - The document is read whole or not at all. A part that this version does not know leaves the plan to look at, with "Reload to continue", and it is never saved from there.
  - A request is read strictly, whoever sends it. A page sends a new field only once the plan's load has told it that this API reads it.

Every refusal is `{ error, code }`. The bridge reports a failed load as `{ kind, code, message }` with `kind` one of `offline`, `not-found`, `sign-in-or-not-found`, `not-yours`, `signed-out`, `server`, `unsupported`.

**A plan is gone only when the code says `PLAN_NOT_FOUND` to a request that carried a valid token.** To a request with no token the same code is `sign-in-or-not-found`: the plan may be gone, or it may be saved to an account, and the server does not say which. The person is told both: "We can’t find this plan", and under it "If it is saved to an account, sign in to open it." Sign in.

A 404 with any other code comes from an API that does not have the route yet, or no longer (E6): it is `server`, retried, and never told to a person as a missing plan. A 429 is `server` too, tried again after the seconds it names (4.5).

### 3.5 Before Studio starts

1. The page's first module is a boot module (A1). It stands in front of both of Studio's entries. No Studio module reads a plan record, or the event, before the bridge releases the start.
2. The bridge works out the person and the reference, sends the one request with a limit of ten seconds, the wait for a token included, and decides between the server's copy and a device copy (3.8). Past the limit the server counts as not answering. While the sign-in library cannot say who is signed in, the person is the last one it named on this device who has not signed out since, or nobody.
3. It writes the records Studio will read (3.7), each read back and compared.
4. Only then is Studio's entry module imported.

If the load fails and the device holds no copy, Studio is not started on a guess. The bridge is a module in Studio's own pages. It is not a frame, and no Studio module calls the API.

### 3.6 Studio's working copy

Studio's builder chose **Option K** (21 December 2026): Studio's own device records, under a scope. **Option M**, a store in memory that the bridge fills, is kept below for the record.

| Concern | Option K | Option M |
|---|---|---|
| Start-up reads stay immediate | Yes. | Yes, if it is filled first. |
| A reload, a crash, a start with no network | The work is still there. | Lost, unless the bridge writes a journal at each commit, which is a device record again. |
| The 3D page and the 2D page | Share the records, as today. | Each page load is filled again. |
| Two tabs on one plan | One working copy. Studio's own checks for another tab keep working. One tab sends, under a browser lock: the one that is looked at (below). | Each tab is a client of its own. The second meets "Changed elsewhere". |
| A shared computer | Records stay under that person's scope until sign-out or their age. Nothing of them is read under another scope, the no-account scope included, before or after sign-out. What was made with nobody signed in is the one exception the other way: it can be named to whoever signs in there, and they can ask for a copy (row 60). A plan of nobody's goes into an account only by a press, and nobody's copy of it does not open here from then on (8.7). | Nothing stays. |
| The device refuses to store | Falls back to memory for this tab only, and says so. | The same. |

The scope has four parts: the person (the signed-in user's id, or a fixed word for no account), the venue, the event and the layout. In version 1 the event is the plan that holds the brief, so one person and one plan have one working copy.

Under K the records are reached only through one synchronous store that the bridge hands Studio before its entry loads (A2). It reads, writes and removes one record, lists the records present, and commits a change to several records whole or not at all. A write the store refuses throws; it refuses one while the plan is view only (A7), one made against held pieces that a later load has replaced (3.7), and one that writes a record which another tab has changed since this page was last told of it, because Studio writes the whole room from its screen. Another tab's change is announced: when the browser tells of it, when the page is looked at again or restored, because a browser may tell a sleeping page nothing, and at such a refusal, before it is thrown. The store tells the bridge of each committed change, once (A5). Nothing stands in front of the browser's storage. Undo records are kept in the tab, under the scope, and are never sent.

**Which of two tabs sends.** The one that is looked at. A tab left in the background keeps a browser lock for as long as its browser lets it, on clocks that slow down: in Safari on a Mac it still had it after five minutes (RUN). On an iPhone (a simulated one, Safari 18.6; RUN) a page that is left sleeps within a second, for more than a minute at a time, and keeps its lock while it sleeps, also when it is left by a link and kept for the way back. A lock that it gives back as it is left is another tab's at once, one that is taken from it is another tab's too, and it is told so. So:

- A hidden tab with nothing unsent, nothing on its way and no press in hand gives the lock back. One that owes a save sends it first.
- A tab on screen that waits for the lock asks the sender when it opens, when it is looked at again, at each change and press, and once a minute. A hidden sender with nothing on its way hands over when it is asked, also with work unsent or a choice standing: both are on the device, and the next sender judges them there.
- When nobody has answered for three seconds, the tab on screen takes the lock. A hidden tab never takes it.
- A tab that has lost the lock stops there. It drops what it had out, settles nothing and sends nothing until it has the lock again. A save it sent stands in the device's record as unanswered, and the next sender settles it by its id (4.3, 4.4), so nothing is saved twice.
- Where the browser gives no locks, each tab sends for itself, and the revision keeps the two apart.

A press made in a tab in the first three seconds after the other one fell asleep chooses nothing, and has to be made again. "Keep it as a new plan", pressed in the tab that does not send, is carried out by the one that does, and both go to the new plan.

A plan that the room cannot show as it is stored (3.9) opens view only in every tab, also in one that has it from the device with no answer from the platform.

No bridged Studio is shown to anyone outside the team before A1 to A4, A6 to A8, A21 and A22 stand on the build Studio's builder names as current. Without A7 a plan that cannot be saved would still offer its tools. Without A8 the bundled 2D editor could put `local-` ids into the room, which the document refuses, and saving would stop.

### 3.7 What the bridge writes into Studio's records

1. Only before Studio starts, or just before a reload the bridge makes itself. Studio compares the stored text with the text it last read or wrote, letter for letter, so any other write reads as another tab's change (E33).
2. A replace before a reload is made under the browser lock and compares first: if the records are not the ones the bridge judged, it stops and judges again.
3. Every room record it places carries a counter of 2 or more. Studio's sample room has counter 1 (RUN). A room record whose counter is 1 was not made from the loaded plan and is never sent.

| Record | Written as |
|---|---|
| Room | `{ objects, groups, rev, when, selected }`: numbers as in the document; `groups` left out when the document has null, and the document's list otherwise, an empty one included; `when` the server's save time; `selected` kept from the device when that piece still exists. No mark of a held note is put on any object, and no held piece is given a note. |
| The held pieces | Beside the records, by id, with a token that only a fresh load sets. |
| Rigid groups | `{ version: 1, current, prior }`, or no record when the document has null. |
| Event (from S3) | `{ plan, stops, linen, reduced }`: `stops` from Studio's `uniqueStops`; `linen`, `reduced` and held fields from the device's own earlier record. |
| Planned guests; sample-list marker | `{ n }`; `true` |
| Cards, guest list, undo records, lighting | Not written, not moved, not read for sending, until S6 for the cards. Apart from renewing ids wherever a record names them (section 2, 4.5), the tab's undo records are emptied when ids are renewed (4.5) or words are removed (4.6). |
| The bridge's own record | Of the base: its revision, digest, `withheld` and `removals`, the listed texts of 4.6 by id and, from S6, its cards. Of each unanswered save: its id, its digest, and the same texts and cards as it carried them. Where the work is kept. What is set aside, each version with such a record of its own. Which words are in doubt (4.6). |

Once there is unsent work, the base's words and cards are nowhere else on the device, and 4.6, 7.4 and 7.6 compare with them. In the record they follow the same rules of removal, sign-out and age as the working copy does.

### 3.8 A device copy that already exists

A copy is clean when no save of it is unanswered and the digest of the document composed from it equals the digest the bridge recorded for its base. Otherwise it holds unsent work. A copy with an unanswered save holds unsent work even when it equals its base, because the person may have undone a change that did land.

| Device | Server | What happens |
|---|---|---|
| Nothing for this scope | 200 | The server's plan is placed. Saved. |
| Clean | the same revision and digest | Studio starts on it. Only the held pieces are written: the server's set replaces the device's. |
| Clean | anything else | Replaced by the server's copy. If the copy was this device's own last save, it is set aside first, in the place of an earlier one, and a line says so. Once they have saved from this device again, the next page that opens speaks of it no more: it is kept until its day, and the platform has every version. Bringing an earlier room back is such a save: the page that opens after it says where what stood before is, and does not offer it a second time. |
| Any copy | `removals` has moved | 4.6 first, then the rows here. |
| Unsent work, a save unanswered | 200 | That save is settled first (4.4), then the rows below. A copy that equals its base shows no line about restored changes. |
| Unsent work | the revision it descends from | The device's work opens. "Restored changes from 14:05 on this device." Saving. The line offers "Open the saved version", which sets the work aside. |
| Unsent work | newer, with the same digest as the work, and with every note that was written here | The work is already there. The revision is adopted with the server's held pieces, which are given to Studio before anything is sent. Saved. |
| Unsent work | newer, with another digest | The device's work opens as Changed elsewhere, with its choice. |
| Records with no base recorded | 200 | Judged by digest: the same as the server's is adopted, anything else is Changed elsewhere. Never replaced unasked. |
| Unsent work | locked; 404; 403 | The work is kept. Rows 55, 57 and 58. A copy that equals the server's version has nothing to keep, and opens as that version. |
| A copy | no answer | Opens from the device. Offline, with "Not checked against Venviewer since 14:05." |
| Nothing | no answer | Studio is not started. |
| Studio's own records outside the scope: its present, unscoped keys and each local event of its own | any | Never read as this plan, altered or deleted. Offered as a choice: open this plan, or open the draft kept on this device, which is Studio with no bridge. From S3 a third choice saves the draft as a new plan. |
| A draft the older planner kept for this plan | any | Left where it is. "This device holds changes made in the earlier planner", with a link that opens them there. While the plan is still a row plan, the first change here asks first, because after it those changes can no longer be saved there. What that planner kept before anybody had signed in counts only while the plan is a visitor's (`plan.class` is `preview`), as it does there: once the plan has an owner it no longer opens it, and at a shared computer it may be a stranger's. |
| Work of nobody's, made here before this person signed in | 200, or no answer where they have a copy of their own | Row 60. |
| Work in another person's scope | any | Never shown to this person, never touched. |

### 3.9 An empty plan, and what the room cannot show

**Empty opens empty.** Studio writes sample tables only when the room record is missing. Given a record with no pieces it returns an empty layout and writes nothing (RUN). So for a plan with no pieces the bridge writes `{"objects":[],"rev":2,"when":…,"selected":null}`, with `groups` as 3.7 says: left out when the document's `tableSets` is null, as for every row plan, and `[]` when it is `[]`, so the two stay apart. Studio reads `groups` as a list that may be absent (READ, `room.groups?.`); that a record with no `groups` opens empty is for the first browser check below. The bridge writes the sample-list marker, and reads both back, before Studio starts. If that cannot be verified, Studio is not started. The first browser check of S1 sees an empty plan on screen with no table and no sample record.

**A piece the room cannot show.** Studio refuses a whole room for one piece it does not allow. At load the bridge gives each piece, with its stack, to Studio's own `decode`, imported from its package, then the whole record. A piece refused alone is held aside, and so is a stack tied to a dining table, the one fault only the whole can show. What is held aside stays in the server's document and is not placed. Such a plan opens to look at, and the person is told how many pieces this room cannot show yet and that they are kept. The lasting fix is A10.

**Drawn as stored.** A plan from the server is drawn as it is stored. Studio can move the chairs of an older theatre clear of the main doors as it reads them. On a bridged plan no read applies that correction: not the room's, the miniature's, a preview's or a restore's. It is offered as an edit the person makes, only where the plan can be edited (A4). Loading makes no group record by which the plan would be taken for one of Studio's older kits.

A plan in a room Studio does not furnish opens in the older planner (ruling 6), and the save route never adopts it (8.5).

### 3.10 Learning of a newer version

```
GET /plans/:id/state  ->  { revision, removals, notesRemovedAt, reviewStatus,
                            answeredAt | null, sentAt | null, savedSinceSent | null,
                            access: { mode, viewReason, withheld }, savedAt,
                            removedAfterHours | null, canClaim,
                            guestCards: { revision, removals } | null }
```

**The build's note (1 January 2027).** The mark of the plan's guests is there for whoever may see names (7.3), and null for everybody else and while keeping guests is not open. It stands under `guestCards` and not under `guests`, for the reason 7.9 gives.

**The build's note (T-1052, 24 December 2026).** `answeredAt`, `sentAt`, `savedSinceSent` and `savedAt` say here what the load says of them to the same reader (3.4), worked out by the same functions. The venue's note is not in this answer, so a page that learns here that the venue has answered, or has answered again, reads the plan again for its words. It does the same where the plan was taken back and sent once more since: the word is the same then, and the version may be another.

**The build's note (T-1052, 26 December 2026).** An answer to a send or to a withdrawal is followed by a load, and what can be done next is taken from there. Both answers name the state that the plan is in, and that is believed at once, so a line that cannot read the plan does not go on saying the opposite. A withdrawal that is refused with `INVALID_TRANSITION` from a state in which the plan is theirs is no refusal: an earlier press did it and its answer was lost, or the venue has given the plan back. A page that still says of its own send that the plan did not go stops saying so once it reads, here or in the load, that the venue has it. And where `access.withheld` holds nothing back from a page that read the plan by its link alone, the plan has become this person's since: it is read again, for the notes and for `can.send`.

Whether the venue has the plan moves without a new version, so two windows can read it in one order and write it down in the other. Where the device's record says something else of it than an answer just read, and the page did not know that when it asked, the answer is not used: the plan is read once more, and that one is believed. It costs one load at the first opening after the venue has answered, or after the plan was sent from another device. A window that begins to send, with a record that knows of a withdrawal only by the platform's word, reads the plan too: only a load says whether it can be sent again.

Read when the page becomes visible, when the connection returns, and once a minute while the page is visible and Saved. Not before a send, which names the version it means and is refused when the plan is another (6.1). It is the one mechanism for all four users. The layout socket can be added later as a faster signal for staff.

A newer version comes in by itself only while this device holds nothing unsent, and by the third row of 3.8. Otherwise it is a clash and the person chooses. It comes in by a reload, when Studio's busy signal says nothing is under way (A5). Until Studio gives one signal that covers gestures, pieces in hand, forms, previews, undo, staging, uploads and pending writes, one line offers it and the person presses.

**The build's note (2 January 2027).** Where the page would be no other one for it, the newer version comes in as the page stands, with no reload: the device's copy and its record are replaced in one step (3.8), and Studio is told of it as of every change that isn't its own. The line then says "Changed elsewhere. The newer version is on your screen." The same rules decide when: nothing unsent, and Studio at rest. While it waits for that, the line says "A newer version is ready. It opens here when you have finished, or reload to open it now." Where it doesn't open by itself, the line says only "Reload to open it.": Studio can't say whether it is at rest, the device keeps nothing, or they were asked which version stands and have taken their own change back.

- **Where the page would be another one, it is loaded again as before.** That is so where the reader is shown less of the plan than it has, where words were taken out of it, where the plan is still in the older format, where its room, its reader, its limits or a number the platform had to replace are others than at the opening, where Studio can't draw the newer version, where the plan can be changed now and couldn't before or the other way round, and where the device doesn't take it.
- **This device's own last save is set aside first**, like at an opening, and the newest one is kept. Setting aside takes a moment. Whoever begins something in that moment isn't interrupted: the version waits until they let go.
- **A change made in that moment is not written over.** It is saved like any other, is refused because the plan is another, and the person is asked.
- **The newest one comes in.** While one waits, the minute's question goes on, and a newer one still takes its place.
- **Two tabs at one plan take it in once.** The one that saves does it, and the other draws what the device then has. Where neither can tell which of them saves, whoever comes second finds it done.
- **Undo begins anew**, as after a reload, and what was chosen or copied is let go of. A newer version is found by the minute's question, when the page is looked at again, when the connection comes back, by a save that is refused, and by the sheets of links and of earlier versions. While somebody works on undisturbed, that is at most once a minute.
- **What was heard of this same version while it waited stays:** that it was taken back, or what the venue answered. And whoever is not given the plan any more is shown no version of it that was read before.

Somebody who is asked which of two versions stands can take their own change back. Then nothing of theirs is left to choose: the page asks no more and the newer version is offered. It does not come by itself, because what they took back was saved nowhere, and only Studio's redo, which a reload ends, brings it back. Done again, it is a clash again. While the page asks, it offers no reload to a newer version, which would only ask the same.

### 3.11 A plan that nobody has named yet

Two addresses name no plan: `?plan=last`, for whoever simply comes to the planner, and `?plan=new`, for whoever asks for another one. An address with no `plan` at all is Studio by itself, as before, and nothing of the bridge is loaded for it. Before Studio starts, the bridge finds the plan or makes it, sets the page's address to that plan's own without leaving the page (`history.replaceState`, so Back leads where it led before), and opens it as any other. A reload, a bookmark or a link copied from the address bar is of that plan from then on.

**`last` opens the plan that this person worked on last in this browser.** The device keeps a list of those that were begun here: up to twenty for each person, and as many for nobody, who is whoever is not signed in. Where one more is begun, the empty one that was begun first goes from the list, and one with work in it only once there is no empty one. Of each it has the id, when it was begun and when something was last done in it: a change of the plan, or of what stays on this device, such as a guest's name. Looking at it is none. It has nothing of the plan. The list stays when they sign out, so that they find their plans when they are back. A new plan with nothing in it never stands before one with work in it. A plan is taken for an empty one only once the platform has answered and no newer version waits: a page that was opened from this device alone may show nothing of what is in it.

| What this browser holds for them | What opens |
|---|---|
| Nothing | A new plan. |
| Plans they began, with something in them, and the platform has them, or says nothing | The one they worked on last. The line says "This plan was begun here on Monday at 14:02." and offers "Start a new plan", because on a shared computer it may be another visitor's. |
| Plans they began, and nothing is in any of them | The newest. It opens without a word. |
| A plan they began with work of theirs on this device | That plan, whatever the platform says of it. Its page says what has become of it, and keeps the work (rows 57 and 58). |
| A plan with nothing of theirs here that is removed, or is somebody else's by now | The next of theirs, or a new plan, and nobody is told of the other. It is struck off the list. Only the platform's word that it is gone counts: no answer, or an ended sign-in, is none. |
| Nothing of their own, and one that was begun with nobody signed in and has something in it | Neither. A card asks: "A plan was begun here before you signed in", with "Open that plan" and "Start a new plan". It is never opened, and never put in an account, by itself (8.7). Where the platform has removed it and this device still has it, the card says that too, and "Open that plan" opens it as nobody's, to be kept as a new plan. Where nothing of it is here either, nobody is asked. |

**Each page names one other plan with work in it**: "Another plan was begun here on Friday at 09:30.", with "Open the other plan". It is the next of theirs, and after the last of them the first again, so that each can be come back to. Somebody signed in is told of what was begun here with nobody signed in too, because it may be what they did a moment ago. For 72 hours after it was last worked on it stands next after the one of their own that they worked on last, whatever they go on with, for as long as the platform keeps such a plan (8.7). Later the platform has probably removed it, and it is named only until they have worked in one of their own. Both lines, and what they offer, are over once something is changed in the plan.

**A plan of nobody's that somebody signed in goes on with is theirs to come back to as well**, and still in no account. One that another tab has struck off the list meanwhile goes back on it with the first change made in it.

**Over work that is nowhere else "Keep it as a new plan" comes first** (section 5): the platform has not got the plan any more, or it is not open to them. "Start a new plan" stands beside it. The list goes on naming the plan with the work, so another one hides nothing.

**The page of a plan that was begun here, and that can't be found or isn't open to them any more, leads on**: to the plan with work in it that they worked on last ("Open the last plan"), where there is one, then to a new one, and to the sign-in where the plan may be in an account. Where this device still has what was laid out in it with nobody signed in, whoever is signed in reads that, and "Open that plan" opens it as nobody's, to be kept as a new plan. Of a plan that was not begun here the page offers what it always did.

**A new plan is made once.** Its id is kept on the device before the platform is asked, and the platform makes one plan for one id (`POST /plans`). A lost answer is asked for again under that id, three times in all, and so does "Try again", a reload halfway, and for `last` another tab. `new` keeps its id in the tab, because two tabs that ask for another plan mean two. With nobody signed in the id is the one that the plan's secret gives, and the secret stays in this browser; in an account it is a random one and no secret goes with it. The id is let go only once the page has the plan, so one that was made while somebody signed in or out is not left behind: whoever asked for it is given it the next time.

**Whoever signs in, or out, while a plan is being found or made is asked for again**, before anything opens. What was begun for the one before stays theirs.

**Where no plan can be begun nothing of Studio starts**, and the card says why and what can be done: no connection, no answer, too many asked for from this network (429, with the time from which on it can be tried when that is more than a few seconds away), new plans not open just now (409 `SAVING_NOT_OPEN`, `ROOM_NOT_FURNISHED`), a sign-in that has ended or cannot be checked, or a browser that keeps nothing, whose visitor could not open the plan again. Whoever has a plan here already is led back to it from there ("Open the last plan"), but not from an ended sign-in or a browser that keeps nothing. Somebody signed in whose browser keeps nothing is not given one more plan at each visit: the card says that their last one couldn't be found here and leads to their home page, and "Start a new plan" makes one.

**Saved to an account, the plan is on that person's list** and nobody's no longer. "Keep it as a new plan" puts the new one on it as worked on just now, in the place of the one that they can't reach any more.

Every new plan is of the first room of `STUDIO_FURNISHED_ROOMS`. A plan for an event of the diary is begun from the event's own link, on the venue's web application (8.1). One in a room that Studio does not furnish is begun in the older planner.

### 3.12 Who else has the plan open

A venue's own people see who else of them has the plan open, in the planner and in the older one alike: both stand on the same live line of the API, which tells a layout's own room who is in it.

- **Who is told, and of whom.** The live line admits the venue's own people, the platform's, and somebody of the role "sales" to a plan of their own. Only a page of the venue's or the platform's asks for it. A page reads somebody of "sales" as the plan's owner, so it does not ask: they see nobody, and nobody sees them. A client is told of nobody, and nobody is told of a client. Somebody of the platform who does not belong to this venue is named "Venviewer support", and no name of theirs goes to a venue: all of them together are one. Two people of one name are two.
- **What is said.** "Ben Fox is also in this plan." Names stand in the page's memory only: in no record of the device, no message between tabs, no log and no error.
- **The person is left out by their account, not by their page,** so their own second tab is nobody. Where who sits here is not known, nobody is shown.
- **Whoever goes is shown for ten seconds more.** A colleague's reload, or a release of the platform, then changes nothing that anybody sees. Whoever comes in those seconds is shown at once.
- **When the line is lost** it is tried again after 2, 4, 8, 16, 30 and then every 60 seconds, each time after between half and the whole of that, so that not every page comes at once. The names stay through the first try and go with the second that fails: a name that may be untrue is not shown. The count begins anew only once a line has stood for twenty seconds. Nothing is said of it. A line that is not there claims nothing, and saving doesn't wait for it.
- **A line that is silent** for 45 seconds is given up at the page's next look at it and made anew. The page asks every 20 seconds, because a browser does not notice by itself that a line has died, so it finds one out after 60 seconds at most. A name can so stand for 72 seconds after a line has died, and for 122 where the next line hangs as well.
- **A sign-in that has run out** is asked for anew at once, and only once before the line counts as lost.
- **A page that is put away** leaves after two minutes and comes back when it is looked at again. Then it shows nobody until the line has said who is there, also where the computer slept and no timer rang.
- **Nothing of the room is heard on this line yet.** What is sent of it is not read, and no page sends anything but its sign-in and the question whether the line still stands.

## 4. The save

### 4.1 Composing

The bridge learns of a change from the store, once for each committed transaction, never for one that failed or was rolled back, and never for a part of one (A5). A room edit with its groups, a chair count change with its cards and list, either restore, and a change to the running order each count as one. It waits for the quiet interval, reads the records and builds the document field by field from an allow list. It never copies an object, so nothing rides along. A record that cannot be read is a fault, not an edit: an unreadable room is never sent as an empty plan. One save is in flight at a time, and only the latest complete layout is ever sent.

A save goes one and a half seconds after the last such notice, and no later than five seconds after the first unsent one. What keeps work when a page closes is the device copy, once the device has given it back, not a last request. Under the memory fallback work lasts only as long as the tab, and the person is told before they leave it.

### 4.2 The request

```
PUT /plans/:id/document
  Idempotency-Key       the save id
  Authorization         when signed in
  X-Plan-Claim-Secret   when this browser made the plan
{ expectedRevision: integer >= 1,
  baseDigest:       "<64 hex>",          // the digest this copy was given at expectedRevision
  previousSaveIds:  "<uuid>"[],          // this device's unanswered saves, all sent against expectedRevision; up to 20
  withheld:         ("notes" | "brief")[],   // as the load gave it for this copy
  removals:         integer >= 0,        // as the load gave it for this copy
  digest:           "<64 hex>",
  document:         PlanDocumentV1,
  client:           { bridge: string, studio: string } }

200 { data: { revision, currentRevision, digest, savedAt, replayed: boolean } }
    Idempotency-Replay: true | false
```

The save id is a UUID worked out from the plan's id, `expectedRevision`, `digest` and `withheld`, by the name-based method the catalogue's ids use (E46). `withheld` is in it because the same pieces mean two things: read with the notes, a piece without one has had it cleared; read without them, it keeps the one it has. One save has a random id instead (version 4), kept in the bridge's record before it is sent: that of a copy read without notes that carries one. An id worked out from such a note would let a stranger test a guess at it. The header and the replay answer are the house convention for a keyed write (E24). The answer carries no pieces, because every identity is the device's own. Its `digest` is that of the saved version as this caller is given it. `currentRevision` is where the plan stands now; on a replay it can be later than `revision`.

### 4.3 The server's order of work

1. Request limits and size: the general limit, or at once the smaller one when no token is sent. 429, 413.
2. Shape. The bridge sends only a complete document: every piece of the plan, stack members counted towards the 1,000. A plan the device could read only in part is never sent. A body nested deeper than the schema is refused before the schema reads it. 400 `VALIDATION_ERROR`, 422 `PLAN_DOCUMENT_INVALID` with each path and rule; 422 `FIELD_HELD` for a field 1.7 keeps on the device; 400 `DIGEST_MISMATCH` when the digest or the save id is not that of the document received.
3. The plan and the caller, by the rules of 3.2. 401, 403, 404. Then what depends on the caller's class: the smaller limit for `maker` and `link`, 413; a brief from a caller it is withheld from, 422 `FIELD_HELD`.
4. **Replay.** A recorded save id answers 200 with that save's revision. If its id was worked out from a document with notes or a brief, only a caller who is shown them gets the replay, or is told by a conflict where that save landed.
5. For a row plan, that it may be adopted (8.5), named first so that nobody is offered a choice that cannot work: 409 `SAVING_NOT_OPEN`, 409 `ROOM_NOT_FURNISHED`. Then the review lock, the revision, the catalogue ids, and that new or moved top-level pieces stand on the floor by today's rule (E9), unchanged: the tolerance Studio's reader takes for a stored centre (A10) is for reading, never for placing. A row plan for which the read had to replace a stored number (1.8) is not adopted; the code of that refusal is not yet named (10). 409 `CONFIG_LOCKED`, 409 `REVISION_CONFLICT`, 422 `ASSET_NOT_FOUND`, 422 `PLACEMENT_OUT_OF_BOUNDS`.
6. For `maker` and `link`, signed in or not, the allowance in bytes of the address they save from. It goes by class because today's route for saving a public preview charges every caller it admits (E7). Charged here, as today: a save refused before this step costs nothing, and one refused in step 7 has been charged. 429, with the seconds to wait in its body (4.5).
7. One transaction, undone whole by any refusal:
   1. Hold the plan's row FOR UPDATE before reading anything. The note-retention pass, an erasure, a claim, a submit, a write by an older route and another save each wait for this save, or it for them, so no note is read before a removal and written back after it (E7, E12).
   2. Under that lock, judge again: the class the caller was admitted under, whether a row plan may be adopted, the lock, the revision, and the save id, so two copies of one request end the same way.
   3. For both kinds of plan, `removals` is the plan's; if not, 409 `WORDS_REMOVED` (4.6). Then the plan as it stands still gives `baseDigest`, read as this copy was read; if not, 409 `REVISION_CONFLICT`. The revision says that a version is the latest. The digest says that this copy was made from it.
   4. Settle the notes, and the brief when it is withheld.
   5. Advance the revision and `updated_at`, record the save id, store the document with its content digest, write the projection, keep the facts of 1.9, and write the history entry. At adoption, set `plan_format` to 2.
8. After the commit, announce `layout.changed` as today, and answer.

**The history entry** holds the stored document once, and under `objects` only the pieces that hold a note, as `{ id, metadata: { notes } }`: the place and shape the note-retention pass already searches (E12). It is about the size of today's entry. The entry written at adoption holds the plan's whole rows under `objects` as they stood, so one plan can be put back by hand. A note that is not text is copied to no entry.

**The build's note (T-926, 24 December 2026).** What the writer settles where the steps above say nothing:

- **Step 4.** A replay answers the digest of the document received, less its notes for a caller who is not given them, whatever the plan is now; `currentRevision` says when it has moved on. An id does not always say what was stored under it, so the record says that too, in `stands_for` (8.1): the id worked out from the plan, the version the save was made from, the document received, and every section its sender was not shown, by the request's word or by the server's. An id that comes again is answered as saved for that and for nothing else. A random id recorded for any other save, made from another version or of another document, is 400 `DIGEST_MISMATCH`, because a new piece of work would otherwise be called saved. A worked-out id is recorded for another save only when somebody who is not shown the notes has said that nothing was withheld: theirs was stored with the notes kept, and the same document from somebody who is shown them clears them. That one is judged as the conflict it is. A worked-out id over a note this copy was not shown is 400 `DIGEST_MISMATCH` too (4.2).
- **What a conflict says of an earlier save.** `cannot-say` for every caller who is not shown notes when the save that made that revision had its id worked out from a note, whichever ids they name: an answer that differed when a guessed id was right would say so. Also for a worked-out id whose record stands for another save (step 4), because two people may have sent it, and when the record is gone and the history says that a document save made the revision, or says nothing. And when that revision was stored under the id of the very save that is judged, which was not answered as saved: its sender may be the browser that made the plan, without its claim secret by now.
- **Step 5, a row plan that is not adopted as it stands** (25 December 2026). Five things keep a row plan from being adopted, whatever the switch says, and each is asked of the plan's own rows, before the transaction and again under the lock: a stored number that the read had to replace; a note no document can hold, too long or not text, because nobody in Studio is shown it and, once the plan is adopted, the planner that shows it can no longer change it; a group that would go under an opaque id (10); a name that the first save would change (the next note); and more than the 1,000 pieces a document may be saved with (1.10, item 6). The refusal is 409 `SAVING_NOT_OPEN`, as for a plan that adoption is closed to, and the load says it beforehand (3.4). The older planner still changes such a plan, and once the thing is mended there the next save in Studio adopts it. A room Studio does not furnish is 409 `ROOM_NOT_FURNISHED`, with `room-not-furnished`.
- **Step 5, the names of an older plan** (26 December 2026). The venue's sheet prints the name on a piece's row, and an allergy note goes by it: "Table 3, seat 4" puts a ring round the table that is called Table 3. So a row plan is adopted only when the rows that a save which changes nothing would write wear, to the letter, the names they wear now. What the person changes in that save counts as it does in every later one: a table taken out moves the numbers after it up (1.9), and a note in the event's details that names one of those by its number then means another table (section 10). That keeps out a dining table whose label is not the number Studio would give it, and equally one with no label, since `tableLabel` (1.9) would give it one, in an order nobody saw (1.8): the older planner stores a table placed in its default frame so, and the number beside it there is worked out on the screen and stored nowhere (E42). It keeps out, too, a piece that is not a dining table and wears a table's number, taken or free: Studio shows no such name (E44) and would give the number to the next dining table that is added. Every other name is kept as it is. Until section 10 says how an older plan keeps the numbers its organiser saw, a dinner whose tables wear no name therefore stays with the older planner; once each is named there, by the number that is its place or by words, it is adopted like any other. `tableNumbering`, by which a reader may tell the person that numbers would change, compares the numbers that are worn and says nothing of a table that wears none.
- **Step 5, a visitor's row plan** (26 December 2026). A public preview kept as rows, which belongs to nobody yet, is not adopted, whatever the switch says and whoever saves it: 409 `SAVING_NOT_OPEN` as above, until it is in an account. Put in one, in Studio (8.7) or in the older planner, it is adopted like any other.
- **Step 7, the base of a row plan.** Its rows are read once, under the lock. That one reading is judged, is what `baseDigest` is compared with, gives what is kept as `carried` and the notes, and is what the history entry holds. The older planner's routes for one piece change a row and make no new revision, so a conflict can stand at the very revision the save names. It then says no name and no time: whoever made that revision did not make this change.
- **Step 5, opaque group ids.** An opaque group id is refused in a piece and in a table set, 422 `PLAN_DOCUMENT_INVALID` with the rule `opaque_group`, until section 10 is settled.
- **Step 7.** A caller whose class has changed since step 3, as when the plan was claimed meanwhile, is answered 409 `RETRY`, and the request sent again is judged whole. So is a save that PostgreSQL ends to undo a deadlock. A document plan whose own stored document cannot be read is 409 `SAVING_NOT_OPEN`, logged for whoever has to put it right, and nothing of it is written. Each insert and update is held to the rows it had to write: a write that the database passes over with no error undoes the save, and is answered as a failure of the server.
- **The history entry** holds the document under `document` and, when a move made them untrue, the earlier layout style and gangway review under `earlier`.
- **The entry of an adoption** (25 December 2026) is that and more. `objects` is every row the plan had, whole, as it stood, whether or not the save kept the piece. `earlier` holds what the plan's own row said, whether this save changed it or not: `guestCount` always, `layoutStyle` unless it was `custom` already, and `gangwayReview` when it had one. A later save may change each of them, no document says what the older planner counted, and so the plan can be put back from this one entry. No other entry has an `earlier.guestCount`, and that is how this one is known. People's words stand in it as they stood on the rows, so the note-retention pass, an erasure and the 24-month pass each take theirs out of it, and the plan's `removals` moves. The allergy note of Event details stands on the plan's own row, which an adoption leaves alone, and in no entry. How a plan is put back is in [the runbook](../RUNBOOK.md).

### 4.4 The lost answer

The same document against the same revision has the same save id, so step 4 answers with the first result. While the page is open the bridge repeats the same request until it is answered, and only then sends what the person has done since.

A page that closes first leaves the save unanswered, and the bridge's record keeps its id, digest, texts and cards (3.7), when that record was read back after it was written. Under the memory fallback nothing survives the tab, and the person was told so. The document that was sent is gone, and the person may have undone the change in it. So at the next opening the save is settled before the copy is judged:

1. The server's digest is that of an unanswered save. It landed, and it is what stands. It becomes the base, no choice is shown, and the device's work is sent on top of it when it differs.
2. Otherwise the device's work is sent against the revision those saves were sent against, with their ids in `previousSaveIds`, even when it equals the base. Accepted, it settles them: they all named that revision, so none can land any more.
3. Refused as a conflict, the answer says in `previousSaveLanded` whether one of them landed, and where; at most one can have. If it is the current revision it becomes the base and the work is sent again, with no choice shown. If another version stands on top of it, that is a real clash. If none landed, 3.8 judges the copy by its digest alone. If the server cannot say, because this caller may not be told or because it keeps no record of saves from so long ago, the copy stays unsent work and the person chooses.

A device keeps at most twenty unanswered saves. At the next one the oldest id is dropped and its texts are kept, and from then on the answer that none landed counts as "cannot say".

No save is ever left unanswered behind the word Saved. A bridge that has lost its own record of a save loads the plan and compares digests. Rows 27 to 31 and 91.

### 4.5 Every refusal, and what the person sees

In every row the work stays in the working copy, and the words say where it is: "kept on this device" only after the device has given it back, "kept in this tab" under the memory fallback. A refusal never resumes sending under a scope other than the one the work was made in. Wording is a proposal for the founder to judge from frames.

| Answer | The bridge | The person sees |
|---|---|---|
| No answer, a timeout, no token from a library that does not say the person is signed out (3.1), 500, 502, 503, 504, or a 404 whose code is not `PLAN_NOT_FOUND` | Sends the same request after 1, 2, 5, 15, 30, then every 60 seconds, and at once when the connection returns | Saving for up to ten seconds, then Offline: kept on this device |
| 409 `RETRY` | The same request at once, up to three times. Nothing was written. | Saving |
| 429 | Waits the seconds in `details.retryAfterSeconds`. Every 429 of this API carries them there: a page on another origin cannot read the `Retry-After` header, and an error answer has no other place for them (E24, E43). With none given, the waits of the first row. | Saving, then "Saving is paused for a moment. Kept on this device." |
| 409 `SAVING_NOT_OPEN`: the save route is closed, or adoption is closed to this row plan (8.5) | Stops. Asks again at the next state read. | "Changes stay on this device" |
| 409 `ROOM_NOT_FURNISHED` | Should not occur: such a plan opens in the older planner. Stops. | Not saved: kept on this device, with a link to the older planner |
| Signed out, by the library's own word (3.1); 401; a 403 other than `PLAN_NOT_YOURS` | Stops until sign-in, then goes on | Not saved: kept on this device. "Your sign-in has ended. Changes save when you sign in." For a 403, the server's own sentence. Sign in |
| 403 `PLAN_NOT_YOURS` | Stops. Asks again at the next state read. When the plan is open to them again it is read first: what they may do with it can have changed meanwhile. | Not saved: kept on this device. "You can no longer change this plan." Keep it as a new plan |
| 404 `PLAN_NOT_FOUND`, to a request with a token | Stops. A device copy is never deleted on a 404. | Not saved: kept on this device. "This plan is no longer on Venviewer." Keep it as a new plan |
| 404 `PLAN_NOT_FOUND`, to a request with no token | The same. | Not saved: kept on this device. "This plan was not found. If it is saved to an account, sign in to save these changes." Sign in. Keep it as a new plan |
| 409 `REVISION_CONFLICT`, with `currentRevision`, `changedAt`, `previousSaveLanded`, and who when this caller may be told: of a change of their own, that it was they | Loads the newer version once. The same digest: adopts it. This device's own unanswered save, still current: 4.4, with no choice. | Changed elsewhere, with the choice |
| 409 `WORDS_REMOVED`, with `removals` and `notesRemovedAt` | 4.6 | Saving, then one line. With words in doubt, Not saved: kept on this device, and the question |
| 409 `CONFIG_LOCKED` | Stops. The plan becomes look only. | Row 55 |
| 409 `PIECE_IDENTITY_TAKEN` | Renews the named ids before Studio next starts, in every record that names them; the tab's undo records, which name them too, are emptied (section 2) | Not saved: kept on this device. Try again, which restarts the room |
| 409 `NOTE_HELD`, `HELD_PIECE_OMITTED` | Should not occur: the bridge refuses first. Stops. For "Keep mine" the choice stands. | Not saved. "A piece with a note that cannot be shown here was removed. Put it back to save." For "Keep mine", Changed elsewhere: "The other version has a note that cannot be shown here, and yours would take its place. Show the other version to go on." |
| 422 `PLACEMENT_OUT_OF_BOUNDS` | Stops until the plan changes | Not saved. "3 pieces are outside the room as Venviewer has it. Move them in to save." The answer lists them by their row (`details.invalid`), and the page says how many there are. |
| 413, or over 1,000 pieces or the request limit | Should not occur: Studio checks on every path that adds a piece, stack members counted, and the bridge checks again before sending. There is no partial save, because a part would remove the rest. | Not saved: kept on this device. "This plan has 1,012 pieces. Venviewer keeps up to 1,000. Remove 12 to save." |
| 400 `DIGEST_MISMATCH` | The request was altered on the way. Sent once more, then as the next row. | Saving |
| Any other 400, 422 `PLAN_DOCUMENT_INVALID`, `FIELD_HELD`, `ASSET_NOT_FOUND`; or a field this contract does not name | Should not occur: the device checks first. Stops. Reports the failing paths, never their values. | Not saved: kept on this device. "This plan could not be saved as it is. Nothing is lost." |
| 409 `PLAN_FORMAT_NEWER`, on the older routes only | n/a | In the older planner, the server's own sentence, which its pages show as it stands (E29): "This plan was last saved in the new planner. Open it there to change it." Its review panel says in its own words that the layout has not gone to the venue, that this page cannot send it, and to open it there. It does not promise that it can be sent there, because sending can be closed. |

The answers to a send are not in this table. They stand in 6.1, because they say nothing of a save: a send that fails takes nothing from Saved.

"Keep it as a new plan" arrives with saving, in S2. Wherever this contract names it, it is offered only when it would work: in a room Studio furnishes, and when `GET /plans/new` has just said that a new plan can be made and saved. Otherwise the words say only that the work is kept on this device. The device writes the copy under a new plan's scope first, with every id renewed, then makes the plan, then saves. It takes along what a save sends: the room, its groups and the count. What was asked for and taken off the floor stays with the plan it was asked of, and does not keep the work from going on. Where a guest list, cards or stalls name its seats it is not offered: they would be left behind, tied to seats that the new plan does not have. The original plan's working copy is left as it was, also once the new plan is saved: it is still that plan's unsent work, so the page of the original goes on offering to keep it, and a sign-out goes on naming it.

A making that nobody answers is asked for again under the same id, three times in all. Then the page says that it is not known whether the new plan was made, and offers the button again; pressed again on that page, it asks for the same plan, so that one is made however often it is asked for. Sixty new plans an hour are made from one network. A 429 that asks for ten seconds or less is waited for. A longer one is said at once, with the time from when it can be asked for again, and no plan is made until the person presses again. After a refusal that is known to be one, the copy under the new plan's scope goes.

### 4.6 Words a reader is not shown, and words removed

**The server goes by what the caller may read now, not by what the request says.** `withheld` in a save can only add to that: it says the copy was read without a section, so a copy kept on a device and sent later by someone better placed still changes nothing it never held.

- Notes withheld. Today's rule, by piece id, across pieces and stack members (E11): a piece sent without a note keeps the one it has; changing a note that was not shown refuses the save; so does leaving out a piece that holds one. From S8 such a reader can write a note on a piece that has none. It is sent once. The answer's `digest` has no note in it, the bridge takes that as its base, and from then on it composes the piece without the note, which the server keeps. That holds for as long as the server has one there. Where a later version has none, because somebody cleared it or took the piece away, that version is not the same as a copy that still has the note: unsent work beside it is asked about, whatever the digests say, and "Keep mine" sends the note with the piece again (T-1044). "Keep mine" never takes the place of a version that has somebody else's note on a piece the copy has not, or on one where the copy has a note of its own: nothing is sent, and the page says so. How the same person goes on changing their note, as today's rule allows, is settled in S8.
- Notes shown, and the copy read with them. Taken as sent. A piece marked `noteHeld` only because the schema cannot hold its note keeps that note unless the save gives it a new one, and the server's rule lets it be removed; Studio's builder has undertaken that Studio will remove no held piece meanwhile, in work not yet installed (A22), and whether the server refuses its omission too is open (10).
- Notes shown now, and the copy read without them: somebody worked by the plan's link and then signed in as one of the venue's people. The save says `withheld`, so no note it never held is taken for one that was removed. Where nothing but the notes sets the copy and the plan apart, nobody is asked to choose. Once the work is saved, one line offers a reload that shows them (T-1044).
- Notes withheld now, and the copy read with them: somebody who has left the venue's team and still has the plan's link. Unsent work made from the version that stands is saved, and the notes stay in the plan as they are. A copy with nothing unsent gives way to the plan as they are given it now (T-1044).
- The brief withheld. The stored brief stays. A brief in the document refuses the save with 422 `FIELD_HELD`, at `document.brief`, whether or not the plan has one, and also from somebody who may read it when the save says that its copy was read without.
- **What somebody says of the event beside a brief they are not shown** stays on their device, and the standing line says so. It is in no request and in no digest. A colleague's version that comes in leaves it where it is, and so does a version of theirs that is brought back: it is never set aside, so it stands as they last had it. A version that was read with the plan's own event would take its place, so such a one is not brought back over it: the page says that it could not be, and offers the reload. That sets what they had said aside and opens the plan with its own event, and then the version can be brought back.
- The brief shown now, and the copy read without it. Where they had said nothing of the event, it comes in with the plan. Where they had, their copy is set aside whole before the plan is placed ("Restore your version"), and nothing of it is saved unasked. Brought back, what it says of the event is part of it from then on: "Keep mine" sends it, and "Open the newer version" lets it go with the tables. Where nobody has changed the plan meanwhile the question says that the saved plan differs from their version, and not that it was changed. A version that says nothing of the event takes nothing of the plan's away. Where the device refuses to set a version aside, the page opens as they had it, says so, and offers the reload; it does not load itself again.
- The brief withheld now, and the copy read with it. A copy with nothing unsent loses it with the version that had it. Unsent words of their own about the event stay on the device and are not sent. The texts that the plan had once given stay known, so that somebody who is erased goes from them.
- A sign-out. What the event is goes with a copy that has nothing unsent. What somebody wrote down for themselves beside it stays, by the keys of its activities, and nothing of the plan with it. A copy with an event of theirs beside a brief they are not shown is kept whole, as one with unsent work is: that event is on no server, and only the version beside it can say later whose it is.
- Work of nobody's (row 60) that says something of the event. Whoever asks for that work is asked about its event with its tables only where they are given the plan's brief and it has none. Beside a brief, and beside words of their own about the event, nobody's stays with nobody.

Studio's room writes an empty note on each new piece. At its later builds it reads notes and labels only to count them for the replacement warning (A11, E44); under A22 it counts a held note from the held pieces (3.7), never from its words. It keeps a note and a label it is given through every in-place edit (E35). Writing a note arrives with the 2D editor built from source.

**Words removed for privacy stay removed.** `configurations.removals` counts the times words were taken out of any copy the platform keeps of a plan: its pieces, its document, its history, a sheet. The note-retention pass advances it, and so does an erasure, each in its own transaction under the plan's lock. Neither moves the revision or `updated_at`, so nobody is told of a change nobody made and no keeping period starts again. The count is on every plan's own row, a row plan's too, from the first S2 release. So a removal is still seen after a colleague's save or an adoption has moved the revision.

A save names the value its copy was read at. If the count has moved, nothing is stored: 409 `WORDS_REMOVED`. "Keep mine" never skips this.

**What can have gone.** The retention pass takes every note of a plan at once, and no other words. An erasure puts "Erased" where a full name, of two words or more, an email address, or a phone number somebody is filed under in place of a name stood, and changes no other word. Each does so in every copy the platform keeps, in one transaction (E12, E14). So a listed text that the server's copy still has at any place was not erased, and nor was one with neither two words, nor an email address, nor six digits or more in it, such as the chair style `chiavari`.

**An old text** is a listed text of the base, or of an unanswered save that landed. What a save that did not land carried was never on the server. None has landed while the plan's revision is the one it named. Otherwise the bridge asks first, by step 2 of 4.4, with every listed text left out: that save names an old revision and can only be refused.

A stored save of this device's own takes texts off the plan too, and an undo on this device can bring them back after words have gone. So the record keeps the last thousand of those, the notes and the texts that can hold a name. They count as texts of a save the server cannot speak for (T-1044).

The base says what the plan had when the copy was made from it, and nothing of what a colleague has written since. So whenever the page has read the plan as it is now and the copy goes on from an older version, the record also keeps which of these texts the plan has by then and the base has not. A version set aside keeps them when words are taken from it, and when it is brought back. Otherwise somebody who goes from the plan only after that, and before the work is saved, would come back with the work and nobody would have been asked (T-1044).

The bridge learns that the count has moved from a load, a state read, a conflict or that refusal. Words cannot be taken out of a room that is open: that page sends nothing more, and offers the reload that takes them out. At the loading the bridge goes through the working copy and each version set aside, each by its own record (3.7), and empties every tab's undo records of the plan, before anything else. `notesRemovedAt` is the count at which the pass last ran.

1. If the pass has run since the copy was read, every old note goes, and every copy of one under another id. A new note of the person's own in the very same words goes with them, because nothing tells it from a copy. If that was the only move, from a count of 1 or more, no name was erased and no text but the notes is looked at.
2. Where the server has an old text with "Erased" in place of some of its words, those words become "Erased" wherever the device holds them: as the erasure takes them, an address in any case and a name however its words are spaced. An erasure makes one "Erased" of what then stands side by side, so the old words are taken apart again at each address, at a phone number, at an earlier "Erased" and at "&", and each name is looked for by itself. The rest of each text stays, and once somebody has gone from it for certain nothing more of it is asked about, unless somebody else is named in it. A name that the plan says still at another place is not taken that way, whatever stands beside it there ("Cousin Mary Smith"): a colleague may have written it over an older text, or written it again since. Where it stood the plan's words stand, and anywhere else the person is asked (T-1044).
3. No other text is changed. What the plan still has somewhere, word for word, is left as it is, also where a name has just gone from it by step 2. For a name that is so only where it stands by itself: "Mary Ann Lee", "Ann Lee-Smith" or "Ann Lee van Dyke" in the plan does not keep an "Ann Lee" there. A title is no part of a name ("Dr Ann Lee"), and nor is a word that plans are full of. In capitals, or in a script that has none, the words behind a name read as more of it, so the person can be asked about somebody whom the plan names still (T-1044). Some texts are in doubt, because an erasure cannot be told there from a colleague's change: any other old text that can have been erased and that the server has nowhere, as it was or without who went by step 2; a text the person has changed since, when it still shares a word with the old text of that very place, one that the plan has there no more, and that text went by step 1 or is in doubt (after an erasure only a word that can be of a name or a number: not "door", and not the "8" of "8 seats"); the texts of a save the server cannot speak for; a text with a part of what stood where one "Erased" stands now, when that was four words or more, or more digits than a number has, and may have been two side by side; and a text of the person's whose place on the server now reads as that text with "Erased" in it: a save of it may have been stored that a full device kept no note of, or a colleague's own name went there. That last one is asked about only where more than the removal lies between the two versions, and where what "Erased" would stand for is written as a name, an address or a number is, and not in words alone that plans are full of ("Kids table by the door"). At another place only who is named in it is looked for, and a text that says just what the person has written over one that went. "Nut allergy" behind the name of somebody who went is the person's own there, and so it is where the plan had it behind that name. A name that the person has typed by themselves, in work the platform never had, is not among them where a colleague had put the same name in the plan and it was erased there before this device had read the plan with it, or where the plan had it only in a note that went on the notes' day, or where an ordinary change had taken it off this device before: then nothing on the device says whose name went. The person's own words stay, and go up with their work (T-1044).

   **Words in doubt are asked about before anything else** (T-1044). The doubt is worked out once, as the words are gone through, from the plan as it stands at that moment. Until the person has answered, the plan takes no change on this device, in any of its tabs, and nothing is sent. Where a colleague has changed the plan as well, that choice comes after this one. The page says on how many pieces such words stand, and whether some stand in what is said of the event, and names what would go: each name in a text that the person has written, or that text as it is where all of it would go, however many there are, and of the plan's own old texts ten, or three where there are many names, and how many more there are. It says that the plan can be changed again after the answer, but not where something else holds the plan as well, such as saving that is closed. One answer is for all of them. Words that stay are the person's own from then on, until somebody else is erased from the plan before they are saved: what stays may name them too, and is asked about once more. No more is at stake then than the first time. Where a whole text goes, what the plan has at that place by then stands, a colleague's newer text too. A version set aside keeps its question until it is brought back.

   A copy that has been written on is known by who is in it, and by nothing else: an address, a number, or words side by side that stand so in what is in doubt, two of them or more with a capital letter, or in a script that has no capitals. A letter by itself between them is part of the name ("Mary J Smith"). A dash with room on both sides stands between two people ("Mary Smith - Tom Reid"). Two words that plans are full of are nobody ("Gluten Free"), so somebody whose name is two such words is not known there either; one beside another word may be ("Lee Child"). After a comma stands a first name ("Hall, John"), unless a whole name ends at it ("Ann Smith, Tom Reid") or begins after a thing ("Flowers, Tom Reid"). A dish or a firm of two unusual words can be taken for a name; the page has named it before anybody answers. What the plan says of another piece in the same writing is nobody who went. Of such a copy only the name goes: "Erased" stands in its place, and what the person wrote beside it stays. Two notes that both say "nut allergy", or "2 vegetarians" and "3 vegetarians", are not copies of each other, and the new one is the person's own. A name written in small letters is not known in a copy that has been written on.

   A note of their own that the plan holds and does not show to a reader by link (E11) is not asked about, and is not sent. Whoever is named in it goes from this device at once, and the plan's note is left alone.

   The bridge's record holds the words in doubt beside the copy, which has them too, for as long as the question is open. After the answer it keeps none that went.
4. Where a text goes, the server's text for that place stands, if it has one. The record is rewritten to match. The work is then sent, and one line names the pieces that changed.

**The listed texts** are all those in the document that can hold a person's name, because an erasure takes a name out wherever it stands (E14): the `notes`, `label`, `chairStyle` and `centerpiece` of a piece or a stack member and, from S3, `brief.title` and the `use` of each activity, by its `key`. The list, and the word an erasure leaves, are constants in `packages/types`, used by the bridge and by the erasure, and T7 fails for a text field nobody has placed. Guests' cards have a guard of their own (7.6).

### 4.7 What is never sent

The records and fields 1.7 keeps on the device, and:

- a picture of the room that shows any guest's words. Studio paints names into the room (E36), so a picture made for the platform is drawn with no card name, table name or label, overlay or picker text; the room is put back afterwards, on failure too; and a test with marker names checks the picture and every field sent with it (A17). Pictures without them may go;
- the `noteHeld` mark, and `carried`, which no device has;
- the claim secret anywhere but in its own header, or in the body of the one request that puts the plan in an account (8.7), and anything about a plan in an address beyond its id or code;
- the values of a document that failed validation. Only the paths are reported.

## 5. The four states a person sees

### 5.1 What each state claims

| State | It is true that | Shown as |
|---|---|---|
| **Saved** | The server has confirmed, to this device, a version whose digest equals the working copy's, and no save of this device is unanswered. From S6, the cards too. | "Saved" |
| **Saving** | There is unsent work. It is kept, on this device or in this tab. A save is on its way or due within seconds. Nothing has yet shown that it cannot succeed. | "Saving", with the shared activity indicator and no invented progress |
| **Offline: kept on this device** | There is unsent work. It is kept. It cannot be saved now, and the cause is named. | "Offline: kept on this device" when the cause is the connection or a server that does not answer. "Not saved: kept on this device", with the reason, for every other cause. "Kept in this tab" when the device cannot keep it, and then leaving the page asks first. |
| **Changed elsewhere** | There is unsent work, and the plan on the server is no longer the version it descends from, or has been sent. Sending waits for the person. | "Changed elsewhere", with who and when as far as this caller is told, and the choice |

The third state's causes: `offline`, `unreachable`, `paused`, `signed-out`, `sign-in-or-not-found`, `no-access`, `gone`, `refused` with its reason, `words-in-doubt` (4.6), `too-large`, and `saving-not-open`.

Beside the four, and not save states: **Opening**, and **View only**, which says why. Where the plan stands somewhere, that comes first, by one name wherever it is said: "With `<venue>` · view only", "Approved · view only", "Archived · view only", "The version that was sent · view only". Otherwise it says what is in the way: "View only: saving is not open yet". The venue's own people, to whom it was sent, read "Sent for review · view only", when it was sent, and that it stays as it is until they reply or the sender withdraws it.

"Kept" always means read back: the bridge says a change is kept on this device only after the device has given it back.

### 5.2 Every transition

Events: `commit`; `due`, the quiet interval has passed; `ok(r)`, 200, new or replayed; `lost`, no answer, no token (3.1) or a server fault; `wait`, 429; `denied`, 401, 403, `PLAN_NOT_FOUND`, or signed out (3.1); `refused`; `own`, a conflict that was this device's own unanswered save; `conflict`, one that was not; `same`, the newer version has this digest; `locked`; `removed`, `WORDS_REMOVED`; `newer`, from the state read; `online`; `retry`; `mine` and `theirs`, the choice; `storeFailed` and `storeBack`.

| From | Event | To | What happens |
|---|---|---|---|
| Opening | loaded, nothing unsent | Saved, or View only when the load says so | Straight from Opening, never through an editable moment. |
| Opening | loaded, unsent work | Saving, or Changed elsewhere | By 3.8. |
| Opening | no answer | Offline, or Opening failed | From the device copy when there is one. Otherwise Studio is not started. |
| Opening | the load fails, no device copy | Opening failed | Studio is not started and no sample is drawn (A1, A3). |
| Saved | `commit` | Saving | Shown at once. |
| Saved | `newer`, `removed` | Saved | Brought in by 3.10 only when the person presses, until Studio's one busy signal exists (A5); then at a moment it allows. One line says so. |
| Saved | `locked` | View only | One line says why. |
| Saving | `commit` | Saving | The interval restarts, within the five seconds. |
| Saving | `due` | Saving, or `refused` | Compose and validate. Record the save id, then send. |
| Saving, Offline | `ok(r)` | Saved, or Saving when there is more | The base becomes `r` and the digest answered. A replay of a plan that has moved on counts as `newer`, or as `conflict` when there is unsent work. |
| Saving, Offline | `own`, `removed` | Saving, or Offline while words are in doubt | A new base, or words taken out, then sent again. |
| Saving, Offline | `conflict` | Changed elsewhere, or Saved on `same` | The newer version is read once and held in memory. The working copy is not written. |
| Saving | `lost`, `wait`, `RETRY` | Saving, then Offline after ten seconds | The same request is repeated. |
| Saving | `denied`, `refused` | Offline, with its cause | Sending stops until the person acts or the plan changes. |
| Saving, Offline | `locked` | Changed elsewhere, cause sent | The plan becomes look only. |
| any with unsent work | `storeFailed`, `storeBack` | the same | The words change with where the work is kept. |
| Offline | `commit` | Offline, or Saving | For a `refused` cause the change may clear it: validate again. |
| Offline | `online`, `retry`, sign-in, words in doubt settled | Saving | The unanswered request first, if there is one. For `signed-out` the library is asked again. What was made on this page with nobody signed in stays nobody's after a sign-in, and is named (row 60). |
| Offline | "Keep it as a new plan" | Opening, then Saving | 4.5. |
| Changed elsewhere | `commit` | Changed elsewhere | The person may keep working, unless the cause is a lock or a send: then the plan is look only, and the controls, the store and the server all refuse a change. Nothing is sent. |
| Changed elsewhere | `mine` | Saving | The other version is set aside on this device. The work is sent against the revision the person was shown. |
| Changed elsewhere | `theirs` | Opening, then Saved or View only | The person's version is set aside and read back. Only then is the other written and the page reloaded. "Your version from 14:05 is kept on this device until 18 January." Restore |
| Changed elsewhere | `conflict` again, `newer` | Changed elsewhere | The choice is shown again against the newest. "Keep mine" never saves over a version the person has not been shown. |
| Changed elsewhere, cause sent | the plan is withdrawn, where they may | Saving | Sent against the current revision. |
| View only | the lock lifts | Saved | After a reload. |
| Saved | this reader may now be shown notes that the copy was read without (4.6) | Saved | "This plan has notes that can be shown to you now. Reload to show them." |
| Saved | "Open that work", for work made here with nobody signed in (row 60) | Opening, then Not saved with the choice, or Changed elsewhere where the plan has moved on | A copy of it is placed and the page reloaded. Nothing is sent before the choice. Where the device cannot hold the copy, one line says so and nothing is replaced. |
| any | the person changes | Opening | The device copy is made safe first, read back under its own scope, then the planner reloads under the new scope; nothing of the first scope is read under the new one, but for a copy of nobody's work that they ask for (row 60). |
| any | the bridge's own record is missing, the room's record is gone, or the room's counter is 1 | Opening | Nothing is sent and nothing is seeded. The plan is loaded again. |

No transition discards unsent work, none leads from Changed elsewhere to Saved without sending the work or setting it aside, and none leads to Saved while a save is unanswered.

### 5.3 Words that must stay true

- **A question about two versions is asked by itself.** While the status is Changed elsewhere it carries `asks` beside `words` and `detail`: what has happened ("Ben changed this plan today at 14:32"), and a line for each thing that hangs on the answer, "Your changes are only on this device until you choose." among them, and where the other version is found afterwards ("Ben's version stays in "Earlier versions"."), for whoever may look there. A page draws `asks` in the place of the two, at the size of what is read, with the answers and nothing else beside it.
- **"Saved on this device"** appears only while that is the whole truth: Studio with no bridge, and records this contract keeps on the device and nowhere else. For anything the bridge carries, the four states speak.
- **"Saved"** speaks for what the server holds. While any record of the plan is on the device only, one standing line names each kind the person has used, all of them in one sentence: "Guest names stay on this device", or "Guest names, stall lists and light scenes stay on this device", and what only this tab has in a second one, "… stay in this tab"; team notes, activity notes and table names (ruling 3); "Event notes stay on this device" for the event's notes; "Questions for the venue stay on this device", by the name that their field has, because whoever wrote one and sends the plan would believe that they had asked; and "Event details stay on this device" where an event does not travel, beside a brief the reader is not shown (4.6). How a room was asked for (Studio's record `request`) has no line: every guided layout writes it, and nobody has written anything in it. Help, menu, status and the notice about guests change together (A6). Drawings on the floor are not in that line either: the tool that draws them says where they are kept for as long as it is in the hand, and a line that came with the first stroke would push the room down under it. The form before a send names them with the rest. The bridge's status carries the list, so a screen cannot forget it.
- Studio's fixed lines about where work is kept are replaced, for a bridged plan, by the bridge's status (A6).
- New states follow the shared activity convention. The founder judges their look from real frames.

## 6. Sending, locking and freezing

### 6.1 Sending

One operation, offered only in the state Saved.

1. With unsent work the bridge saves first. If that fails the send does not start, and the save's own state says why.
2. It sends by the way the load named: `"review"`, for a signed-in owner or the venue (E22), or `"enquiry"`, for a public preview (E23). Both carry the `revision` and `digest` of the version on screen, and the count of `removals` its copy was read at. An enquiry carries the questions for the venue as its message.
3. Both carry an `Idempotency-Key` the bridge makes once and keeps with the send until it is answered. The same key gets the first answer: no second version, enquiry, email or notice.
4. In one transaction the server freezes that revision and files the send. If the plan is at another revision, or another document stands at this one, nothing is sent: 409 `PLAN_MOVED`. If words were taken out of it since the copy was read, nothing is sent either: 409 `WORDS_REMOVED`, as a save is told (4.6), because nobody has changed the plan. What the person saw is what is sent.
5. The answer carries `snapshot: { version, revision, contentDigest, frozenAt, created }`. An unchanged plan sent again keeps its version, with `created: false`, and goes to the venue all the same, from a draft too: its sender pressed Send. One that went before its gangways were worked out, and narrows one, gets a version more: that version carries the list (6.10). Only a row plan's draft that is as it was last frozen still stays a draft, by today's rule.
6. "See what was sent" opens that version among the plan's earlier ones (6.6), to look at.
7. A refused send is held by the bridge as `{ kind, code, message }` beside the save state.

An enquiry freezes and does not lock (ruling 4). The organiser sees "Sent 14:32" and, once the plan differs from what was sent, "Changed since it was sent", with a way to send the update. That is worked out from the content of the frozen document as it now stands, and not from the digest that names it, so an erasure, which rewrites both, is never shown as a change. The enquiry keeps the version it was sent with, and a version that a send or an enquiry names is never pruned.

**The build's note (T-1052, 25 December 2026).** The send for a review is built, and closed by a switch of its own (8.5). The send of a public preview with an enquiry has a note of its own below. What the server settles where the lines above say nothing:

- **The route is today's submit**, `POST /configurations/:id/review/submit`. A document plan is sent by `{ revision, digest, removals, name }`, strict, with the key, a UUID, in the header; `name` only when the person typed another. It carries no note and no message.
- **A submit of a document plan that names no revision is an older planner's** and is never taken. It is told where the review stands when the plan cannot be sent from there (`INVALID_TRANSITION`), and otherwise 409 `PLAN_FORMAT_NEWER`. A submit of a row plan that does name one is 409 `SENDING_NOT_OPEN`. Every other submit of a row plan is as it was.
- **The order**, once the plan's row is held: who may act for the plan; then the key; then whether sending is open; then the review; then the revision, the removals and the digest. So a send that was answered is answered again whatever has become of the plan since, with sending closed too. A key is answered only to the person who sent with it, and only for the revision it was sent with; anything else under it is 409 `IDEMPOTENCY_KEY_REUSED`.
- **The removals are asked whether or not the digest differs.** An erasure can change the plan's name alone, which no digest covers, and a screen that still holds the old one must not send it back.
- **The name is written in the send's own transaction**, after every check and before the version is made, which carries it.
- **One moment** is the version's `frozenAt`, the send's `sentAt` and the plan's own time of sending. Its own time is how the load knows which send stands (3.4).
- **What a refusal carries.** `PLAN_MOVED`: `details: { expectedRevision, currentRevision }`, the same number twice when only the digest differed. `WORDS_REMOVED`: a save's details. `INVALID_TRANSITION`: `currentStatus`, and `details: { sentAt }`, when the plan went, as the load says it (3.4).
- **The emails are asked for again by a replay**, and only while the plan is with the venue by that very send. Each has a key for the send and the person, so nobody gets a second.
- **`RETRY`** means that nothing was stored, and the same request may be sent again under the same key.
- **A plan whose stored document cannot be read** is 409 `SENDING_NOT_OPEN`, in a sentence of its own, with a line in the error log.

**The build's note on the send with an enquiry (28 December 2026).** The platform's half is built, behind the same switch; the page's has the note after this one. What the server settles:

- **The route is the public enquiry's,** `POST /public/enquiries`, with `plan: { revision, digest, removals, name }` beside the enquiry's own fields and `configurationId`. It is the request of a send for a review, read by one schema (`PlanSendRequestSchema`), so what a page has on screen is named in one way. An enquiry without `plan` is what it always was, and so is a page that sends none.
- **The key is required once there is a `plan`,** and is the enquiry's and the version's in one: 400 without it. The same press again gets the first answer while the plan is still its maker's and nobody's, whatever has become of the room since, with sending closed and past the hour's allowance too. **A 404 after an unanswered press means that nobody knows, and never "not sent":** once the plan has an account, was removed, or its venue takes no enquiries, the route no longer finds it, though what went before is with the venue. Under the same key, other words of the guest's, another version, another plan or an enquiry that brought none are 409 `IDEMPOTENCY_KEY_REUSED`: they were not sent, and an answer that said so would lose them.
- **Both or neither.** One transaction holds the plan's row, asks what a send for a review asks (6.2: who, the key, the switch, the review, the revision, the removals, the digest), keeps the enquiry and freezes the version. Where the version cannot be written, no enquiry is kept, nobody is written to and the hour's count is given back. The refusals are those of a send for a review, word for word (`services/plan-send-refusals.ts`).
- **Who may.** The browser that made the plan, by its secret, while the plan is nobody's. Whoever only has the link or the address is 403 `FORBIDDEN`: they may still write to the venue about it, without sending a version of it.
- **It changes nothing of the plan** but its name, and that only while nobody has given it one. The page sends the title of the plan's event and asks nobody for a name, so the platform takes it where the plan is still called "Untitled Layout", or goes by a title that its event had in a version that went. A name that somebody chose stays. The review is not begun, `submitted_at` stays empty, and the plan stays theirs to change.
- **"Changed since" goes by the revision,** as `savedSinceSent` does (3.4), and not by the content of the frozen document as the lines above have it. An erasure moves no revision, which is what they ask for; a plan that was changed and changed back is told as changed.
- **The version says `cause: "enquiry"` and names nobody as its sender:** `frozenBy: { userId: null, role: "visitor" }`. Who they are stands in the enquiry, once, where an erasure finds it; and an erasure of whoever sent the enquiry rewords the version with the plan (section 7).
- **The version is a part of the enquiry, and goes when it does.** Once an enquiry is removed, with the person or after its two years, the next clean-up takes the version that came with it, before anything else (`services/enquiry-versions.ts`). So a visitor's plan that nothing else uses goes with that night's sweep, and a plan that is somebody's by then stays as it is, without the version. A version that has another use stays: one that was approved, that was also sent for a review, that another enquiry brought too, or that a handoff pack, an evidence pack or a comparison was made from. A plan that somebody holds at that moment is left for the next night, and the job says how many were.
- **The venue's desk** says beside "Open their layout" whether the layout is still what came with that enquiry (`planSent` in `GET /enquiries`). That is read again whenever an enquiry is opened, because a layout changes without its enquiry; "as it was" is said of no older reading. Where that cannot be read, nothing is said of it.
- **It draws the version that came with the enquiry** (`GET /enquiries/:id/plan`, `packages/types/src/enquiry-plan.ts`): what stood where, and how many of each, as that one press froze it, whatever was saved, sent or approved since. It is for the venue that answers the enquiry (whoever reads its enquiries there, and the platform's administrators), and not for the customer who sent it, who has the plan itself. It names what it takes of each piece, and holds nothing that anybody wrote: no note, no name of a table, and nothing of the event. Of a version that cannot be read any more it says that it came (`drawing: null`); where none came, or the plan was removed, it answers 404 `NO_LAYOUT_SENT`. On the page its place is held from the start, so that nothing that can be pressed moves when it comes. Where it does not come the desk says why in that place: the layout was removed since (then no way to it is offered), the sign-in has expired, their role does not open it, or it could not be read. An enquiry that is open keeps its drawing when a later reading of the list leaves the layout out. "Open their layout" opens the plan as it stands now.
- **For a page.** A refusal keeps neither half. Only the answer's own `plan` says that the version went: an older release answers 201 without it. The older planner's sentence that later changes reach the venue too must not stand beside such an enquiry.

**The build's note on the page's half of it (30 December 2026).** `core/protocol/enquiry.ts` is a machine of its own, beside the plan's state and beside a send for review: what is typed is somebody's address, and the plan's state is written to the device and told between tabs. What it settles:

- **What they type stands on the page and in this tab, and nowhere else:** not in the plan's record, not in the device's store, not in what tabs tell each other. The tab has it so that a reload finds it again, for the same person only. It is gone from both with the enquiry that took it, and when whoever wrote it signs out: a page clears the tab of anybody else's as soon as it knows who is here, whether its plan opens or not. A press is therefore never passed on to the tab that saves: the tab it was made in sends it.
- **One press is one enquiry.** The key is made at the press and stands in the tab before the request leaves. An answer that is lost, a `RETRY` and a page that was loaded again all ask under it, with the waits of 4.5 and for two minutes after the press at most. After that the page says that it is not known, and the same words pressed again go under the same key: it is an answer to what became of the first. Other words are another enquiry, with a key of its own, and the form says before that press that the venue may then have both. With the words of the last one that nobody can speak for put back, a press asks after that one again, and the form says so, whatever has stopped another since. Of two that had no answer the page knows the later one only.
- **What an answer proves.** The platform looks for the key before it asks anything of the plan's state, so `PLAN_MOVED`, `WORDS_REMOVED`, `SENDING_NOT_OPEN` and `INVALID_TRANSITION` prove that no earlier asking arrived. It looks for the plan and at the hour's allowance before the key, so a 404, a 403 or a 429 after a lost answer proves nothing, and the page says that it does not know. A refusal stands there until the next press or the next page, whatever was read of the plan before it. A 404 says no more than that no such plan can be sent from here: it may be in an account.
- **What nobody can speak for is read from the plan.** As soon as it is not known what became of an enquiry, when somebody looks at the page again and when they open the form, the plan is loaded for that alone, beside whatever else is asked, and where the minute's question is out (3.10) as soon as that is answered. The plan names the last enquiry that went with it by the digest of its key (3.4). Where that is this press, the page says "Sent". Where it is the one that was last at the press, or there is none, this one has not arrived. Where it is another, nobody can say whether this one went before it, and the question stays. Every reading of the plan counts for that: one that a tab has while another tab saves and keeps the record, and one that a later version overtook before it was judged. What they have changed or begun anew since is still there to be sent. Shut by then, the form stays shut, also in a page that is loaded again.
- **Another tab may have sent the version that stands here.** An enquiry changes nothing in what the minute's question answers (3.10). So the page that sent one reads the plan for it, and so does a page that somebody looks at again while another version stands there than the one that went, all of it saved. A page that is behind, because another tab saved a later version and sent that, never says "It has changed since then.": it says when the last one went, and a press there is refused by the platform as `PLAN_MOVED`. What a page has read of the last enquiry it keeps, whatever older record another tab writes after it.
- **Nothing leaves within three seconds of the form.** The platform keeps such an enquiry as a program's and emails nobody (`TRAP_LEAST_OPEN_MS`). A browser that fills in what it knows can be as quick, so a press waits for the rest of the three seconds. Until then nothing has left, and a page that is loaded again says so. When that time is over the plan is looked at once more: where it has been changed meanwhile nothing goes, and the form opens to say so.
- **What is on the screen goes, or nothing.** A change that is not saved goes first, within ten seconds or not at all: a page that slept meanwhile sends nothing when it wakes. The digest is taken at the press, and where another one is saved by then nothing leaves. With nothing in the room there is nothing to send. While the plan is being put in an account (8.7) nothing looks at the screen, so the page cannot tell what stood there at the press from what came after it: a change then ends the press, and the page says that the plan changed.
- **The form opens while a change is being saved,** and says that it goes first. Where nothing could be sent once that is saved, it does not open.
- **The plan's name is not asked for.** The enquiry has the person's. A plan that nobody has named goes by its event's, also once that has another name. Which of the two it is, the platform knows and not the page: the event's title goes along, and is taken as the note before this one has it.
- **The questions for the venue are the message.** They begin it as they stand in Studio, and follow a change of them there for as long as nothing else was written in the form. After that only questions that were not there before are added, and one that they took out does not come back. A line that the page put there, that nobody touched and that Studio asks no more goes out again, or the venue would read two numbers of one thing. One that the page took out itself, such as the question of a price, does once they ask for it again. So nothing says that they stay on the device while a plan goes this way.
- **A wrong address can be put right** from the page that says that it went: "Change the address" leads back to the fields as they were, and what goes then is another enquiry. For that the page has the words, and the tab does not, until the form is shut. Where they leave the fields as they were, what stands there has gone already, and nothing of it is left behind either.
- **Once the plan is in an account this way of sending is over,** also for one that was on its way: no asking finds it any more. The plan's own load says which enquiry went last, and read after the claim it is a definite answer: "Sent to `<venue>`", or "Not sent to `<venue>`" and that the plan goes to them from there. Where another enquiry went last and it is not the one that was last at the press, nobody can say whether this one arrived, and the page says that it could not find out. A message that they had begun is shown to copy, once, also where the form had been shut, because a send for review takes none along. Where one had gone before it, the title says when that one went and the line that nothing has since: "Not sent" is an answer to a press, and beside an enquiry that the venue has it would be read of that one.
- **When a sign-in ends** over an enquiry that nobody can speak for yet, the page says that and shows none of the words, with "Sign in" beside it. Of that enquiry it keeps the digest of its key and nothing they wrote, so whoever signs in again at the same page is told there whether it went.
- **Whoever signs in from this page to save the plan** comes back to what they had begun as nobody. Anybody else who signs in here is told nothing of it.
- **There is no way to send the words alone.** Where the plan cannot go the form says why, and keeps what they wrote.

| What came of it | The person reads |
|---|---|
| 201 with `plan` | "Sent to `<venue>` today at 14:31", with the address that the answer goes to, so that a slip in it is seen |
| 201 without it | The same, and that they open the plan as it was last saved |
| No answer | "No answer yet. It may have arrived. Checking again." |
| The same after two minutes, and the plan says nothing of it | "Did it reach `<venue>`?", and "Try again", under the same key; with other words "Send it now", and that they may then have both |
| `PLAN_MOVED`, `WORDS_REMOVED`, `SENDING_NOT_OPEN`, `INVALID_TRANSITION`, and 403 or 404 with nothing unanswered | "Not sent to `<venue>`", and why |
| 400 for a field | What is wrong with it, beside that field |
| 429 | "Not sent to `<venue>`", whether too many enquiries went in the hour or too much came from this network at once, and the minute from which it can go, where the platform says it |
| Any of these while an earlier one is still not known | The same, and that the earlier one got no answer |

Beside the plan stands "Sent to `<venue>` today at 14:31.", and "It has changed since then." once it has, for as long as no review of the plan says more. A send of it again is theirs to press, and never by itself.

**The build's note on the bridge's half (T-1052, 26 December 2026).** Built for the send for a review, and as closed as the platform's: while the load says that `can.send` is null there is no button (8.6). What the bridge settles:

- **The state of 5 stays the plan's own.** A send stands beside it. The save's own words are not used for it.
- **The press.** A change that is not saved yet goes first, and the send follows by itself once the plan is Saved: two minutes after the press at most, and only while what is saved is what was on the screen at the press. Where another tab has changed the plan and Studio has not been told yet, Studio is told at the press and nothing goes: nobody sends what they have not seen.
- **The key and what it stands for** (the revision, the digest, the removals, and the name if the person typed another) are kept in the plan's record on the device and read back before the request leaves. On a device that keeps nothing the tab has them.
- **What a page has not shown does not go from it.** There is no button while words are asked about, while a copy of work from when nobody was signed in waits for "Keep mine" (row 60), or while the page is to be loaded again first: for a newer version, for words that were taken out, for notes that it was read without, or for pieces that it cannot show and was not told of. A press that waits for a save ends there, with the reason. So does one that waits while the plan is being put in an account, at the first change after it: until that is over nothing looks at the screen, and nobody could tell the two apart. A page that read the plan by its link alone, and whose plan it is by now, finds that out within the minute (3.10): it reads the plan again, so there is a button, or the notes first. A page whose records on this device are gone sends nothing more, and of a request that had left it says that it is not known.
- **One tab sends**, the one that saves (row 48). A press in another tab is passed on to it, and both say the same. In a browser without that lock each tab sends for itself, and the platform takes one.
- **An answer that is lost** is asked for again under the same key, with the waits of 4.5, while the page stays open. No request leaves later than two minutes after the press. Then the plan is read, and the page says what stands.
- **A page that is opened again never sends by itself.** It finds the key, reads the plan, and says whether the venue has it. Another person's record is not read here at all (3.6).
- **Withdrawing** is one of the status's actions while the load says that it can be and this device holds nothing unsent. With unsent work it is row 55's.

**The form, before the press.** It says what comes next, what they can no longer do, and what goes, in that order. The owner reads that the answer comes by email and on the page, because the platform writes to the owner alone when the venue answers, and an email can fail; the venue's own people read that colleagues who review plans are written to; anybody else, that the answer shows on the page. It says that sending books nothing. Where a line stands that something stays on this device, the form says that this does not go. A plan that nobody has named has an empty field, and goes once it has a name: the platform's "Untitled Layout" is no name for a venue to find it by.

**The title says what became of it.** "Not sent to `<venue>`" where nothing went, "Did it reach `<venue>`?" while nobody can say, and "Sent to `<venue>` today at 14:31" also where the plan was there already. The line under it is told apart by `first`: "stopped", or "news", which is no fault (they asked for changes, approved it, or it was taken back). While a send is under way the form says that it can be closed, and the button says that it goes.

What came of a send, and what the person reads. `<venue>` is the name the load gives. The words are drafts for the founder to judge from frames.

| What came of it | The person reads |
|---|---|
| 200 | "Sent to `<venue>` today at 14:31", with how the answer comes. Whoever the review holds also reads that they can look at it here, and withdraw it first to change it |
| 200 for a key whose send has been taken back since, or answered by the venue | "This plan went to `<venue>`, and they have asked for changes.", "... and they have turned it down." or "This plan went to `<venue>`, and has been withdrawn since.", as the load has it |
| No answer, a timeout, or one that is not the API's | "No answer yet. The plan may have gone. Checking again." Never sent, and never not sent |
| The same after the two minutes, or in a page opened again | Where the plan is with the venue: "Sent to `<venue>` today at 14:31". Where it is a draft still: "This plan is not with `<venue>`. A send today at 14:31 was not finished." Where the venue has given it back or it was withdrawn: what became of it, as in the row above, because only a plan that went is ever anything but a draft |
| The same, and the plan had been given back before that press, and stands so again | "The send today at 14:31 got no answer", and under it "The plan is not with `<venue>` now, so you can send it again." Nobody can tell the two sendings apart from what is read, so neither line says whether it arrived |
| The same, and the plan cannot be read either | "Did it reach `<venue>`?", and "It is not known whether this plan has gone. Reload to see." |
| `PLAN_MOVED`, or a change on this device after the press, or one before it that the screen did not show yet | "The plan changed. Check it and send again." |
| `WORDS_REMOVED` | "Some words were taken out of this plan for privacy. Look at it and send again." |
| Words of this copy are asked about (4.6), before the press or after it | "Words may have been removed from this plan for privacy. Say first whether they stay." Nothing leaves before the answer, and the send does not follow by itself after it |
| `INVALID_TRANSITION` | "Sent to `<venue>` today at 14:31", and "It was with them already, so it was not sent again."; or that the venue has approved it already, or that it is archived |
| `SENDING_NOT_OPEN` | "Sending a plan from here is not open yet." |
| A sign-in that has ended, after one fresh token | "Sign in to send this plan." Where an earlier asking had no answer: "Sign in to see whether this plan has gone." |
| `FORBIDDEN`; `NOT_FOUND` | "You can no longer send this plan."; "This plan is no longer on Venviewer." |
| `RETRY`, three times again at once; a 429, once more after the wait it names, where the two minutes allow it | Then "Venviewer was busy. Try again." Where an earlier asking had no answer, it is one more lost answer |
| The changes before it were not saved within the two minutes | "Your last changes were not saved in time." Where nothing was unsaved, and only the plan could not be read in time: "Something went wrong. Try again, or come back to it later." |

**What the venue has answered (28 December 2026).** The venue's mail leads the planner to the plan, so the plan says what it asks.

- **The last answer, and no earlier one.** The status and the time of the load's `review` say which answer it is (3.4). The note stands only beside the answer it was read with. An answer that the plan's record here tells of, and that this page has not read, stands as "`<venue>` asked for changes today at 12:01. Their note has not loaded yet. It will show here.", and the page reads the plan for it, once, or again after a minute. The small question of every minute is not enough for that line: a page that has only heard there that the venue has answered, and cannot read the plan, goes on saying that the plan is with the venue until it has read it.
- **The note is kept in the page and nowhere else.** It is not in the plan's record on the device and not in what one tab leaves there for another: it is somebody's own words, and the device is not where they are kept. So each tab reads it for itself, and a page that is opened with no connection says that the venue asked and that the rest follows.
- **Who sees it.** Whoever the load gives it to. A reader by the plan's link reads that the venue asked for changes, and neither when nor what. When the sign-in ends, or the plan is no longer theirs to open, all of it goes from the page.
- **An approval is said there too:** "`<venue>` approved this plan.", with no time, beside "Approved · view only". The end of it is told as plainly as a question.
- **It tells two sendings apart.** Where a press had no answer and the venue has answered since at another time than before, that press went. Only without a time, or with the same one, does the page still say that this is not known.

**A second sending says that it is one.** After an answer that asked for changes or turned the plan down, and after a withdrawal, the form asks "Send it to `<venue>` again?", its button says "Send it again", and what the venue had written stands in it ("They wrote: ..."), cut after a hundred letters. It is the note that this page has read; without one nothing is said of it.

A form that offers to send again says nothing of a reason that has ended: an empty room, a question about words, sending that was closed, a sign-in, a plan that was not theirs just then. It asks as it did at first.

### 6.2 Locking

The load and the state read carry the mode and its reason. After a send that locks, the plan is look only. A lock from elsewhere is seen by the state read or a refused save: with nothing unsent, View only; with unsent work, row 55. Withdrawing is today's route. Work found on a device for an approved plan has one way forward, "Keep it as a new plan" (ruling 5).

### 6.3 The frozen version: `plan-snapshot.v1`

One typed record in one optional field, `plan`, inside the payload the sheet's snapshot row already holds. Every stored snapshot stays valid and the field needs no migration. The sheet's schema does not name the field, on purpose: it drops a key it does not name (E21, E22), so whatever reads a sheet through it is never given the plan by accident. Whoever wants the plan reads the stored payload and parses this field with its own schema (`readFrozenPlan`), so a sheet never fails because of it. No route returns it yet.

| Field | Type | Notes |
|---|---|---|
| `schema` | `"plan-snapshot.v1"` | |
| `configurationId`, `version`, `revision` | UUID, integers from 1 | |
| `contentDigest` | 64 hex | Of `document` as frozen. It names the version. A later removal of words changes the words and not the digest, as the sheet keeps its source hash today (E14). |
| `cause`, `frozenAt`, `frozenBy` | `"review-submit"` or `"enquiry"`; time; `{ userId or null, role }` | |
| `venue`, `space` | ids, slugs, the room's name, size and outline, as at the freeze | |
| `catalogue` | for each catalogue id used: slug, name, category, size, seat count, shape | So a reader needs no live catalogue. |
| `document` | `plan-document.v1`, without notes | Every record kind, typed. No `carried`, no guest. |
| `facts` | `plan-facts.v1`, or null | 6.4. Worked out once, at the freeze. |

S3 adds the field with its document; S5 fills `facts`. A send makes a new version when the content digest, a note, the heading, the event details or the list of narrow gangways (6.10) differ from the latest version's, so a change to a stack or a table service alone makes one.

A row plan is not frozen this way: its document could hold an opaque group id, which no copy the server keeps may store yet (10). Its versions have no `plan`, and neither has any version frozen before this. Nothing frozen is rewritten, but for the words an erasure takes out.

**The build's note (T-1052, 24 December 2026).** An erasure is the one thing that rewrites words in a frozen `plan`. `document` is reworded by the rule of a stored document, each text cut to its field, so one that could be read still can; one that cannot be read is reworded in every text. `venue`, `space` and `catalogue` are the venue's own words and stay as they were frozen, and any other part is reworded in every text. `contentDigest` stays. The words frozen with a version and the plan's own are one removal in the count of 4.6. The note pass and the allergy pass take their words out of the sheet around it and leave `plan` as it is, since it holds no note.

**The build's note (T-1052, 25 December 2026).** `document` is the stored document less `carried`, and holds no note and no mark that a piece has one. It is read back by its schema before the version is made, so no version is sent that cannot be opened. Whether the plan is still what the latest version holds is asked of that version's document as it stands now, by a content digest worked out anew, and not by the digest that names the version: an erasure rewords the version and the plan alike, and is no change. `frozenBy.role` is the part the sender takes in the plan's review. A version made before versions held a plan has none, so the next send of that plan makes a new one.

### 6.4 Facts, from Studio's own functions

A sheet must call a table what the organiser saw it called. So `facts` are worked out by Studio's own `decode` and `optionsFor`, run on the server from Studio's package, and not by a copy of their rules. A plan those functions refuse, or one in a room Studio does not furnish, has `facts: null`, and its sheet is made as today.

| Part | Shape |
|---|---|
| `pieces` | One for each physical piece, stack members included: `id`, `assetDefinitionId`, `x`, `y`, `z`, `rotationY`, `scale`, `order`, `stackBaseId`, `stackLevel`, `seatOfTableId`, `label` |
| `tables` | `id`, `number`, `seatIds` in piece order, `service` as `{ plates, cutlery, glasses, napkins, flowers, candles }` or null, `clothed`, `clothStyle`, `chairStyle`, `centerpiece`, and `label` when it is a person's own words (1.9) |
| `stacks` | `baseId`, `assetDefinitionId`, `levels`, `memberIds` from the bottom up |
| `rigidGroups` | rows of ids, limited to pieces present |
| `takenSeats` | `tableId`, `tableNumber`, `seatId` (from S6). No names. |
| `counts` | pieces, tables, seats, and a quantity for each catalogue id |
| `brief` | `title`, `date`, `guests` as an integer or null, `exclusive`, the schedule with each room's space slug or null, and the flow |

**Where a frozen version has `plan.facts`, the facts govern what the plan says about a piece**: table numbers, services, cloths, chair styles, centrepieces, stacks, labels and counts. `phases` governs the order of setup, the zones, and the accessories the plan does not speak of. Linen that an accessory rule implies is left out for a table whose cloth the plan states. One frozen version never says two things about one table, and goal 23's sheet tests check that on the fixtures.

Clockwise seat numbers wait for A18. Grouping decks into stages is not in `plan-facts.v1`: each deck has its level and place.

### 6.5 Links that only show the plan

Somebody who may share a plan (`can.share`, 3.4) can give out links to it. Whoever opens one sees the room as it was last saved, where each piece stands and the plan's name; no guests, notes or event details, and nothing can be changed. A name that is typed later shows on a link that is out already, and the sheet says so while the plan has none ("once it has one"). It quotes the name as this page last read it: one that was changed on another device since is quoted as it was until the plan is loaded again. The routes, who may use them and how long a link lasts are in [the note on a visitor's plan](visitor-plan-handoff.md).

- **The page chooses a link's id and its secret part**, 32 random bytes of the browser's own source, and the platform keeps only a digest of the secret. So a request whose answer was lost is sent again with the same two, and there is one link with one address however often it is asked for. While nobody can tell whether a link was made, the next press is for that same link.
- The address stands in the page that made it, until that page is closed or loaded again, and nowhere else: not on the device, not in what one tab tells another, not in a log. The sheet says so beside it. A link whose address is not here is listed with the day it was made, and can be stopped.
- **A page that waits to be loaded again waits on while an address stands on the open sheet,** and while a link is being made or nobody can tell whether one was: the address would be gone before it was copied. It is loaded once the sheet is shut. A stop does not do it, so that the line that says "stopped" can be read.
- **Each link says for itself how long it lasts.** One of the older planner's ends as the plan is saved to an account, as its maker was told there; one that was made here goes on. Beside a plan that is nobody's, the platform says of each which it is (`outlivesClaim`), and the sheet says it of the ones that end.
- What stands in the way of a new link is said in the place of the button, before anybody presses: the plan has its five links, or the venue is not using this room (`roomInUse` beside the list). Links to a room that is out of use open nothing until it is used again, and can still be stopped.
- A press that surely did nothing says so, also after the list has been read again: "The link was not stopped. Press again to stop it." A refusal for asking too often says for how long.
- The links have a small state of their own beside the plan's (`core/protocol/sharing.ts`). Neither waits for the other: a link can be stopped while a save is failing. One request is out at a time, asked three times at most, a second and three seconds apart. After that the sheet says that no answer came, reads the list, and lets the list say what it can.
- An answer of 401 is asked once more with a fresh token. After that, and after a refusal that the plan is not theirs to share, the page forgets the links and their addresses, and asks at once how the plan stands with them. It forgets them too when their sign-in ends.
- The list is read when the sheet opens, and again whenever they come back to the page or its connection returns while the sheet is open.
- **Below the links stands the plan's own address** (`sheet.address`): `/plan/` and its six-character code, which 3.1 takes in the place of the id, so that it can be read out or typed on another device. A plan that was begun in an account has no code, and its address has the id. It opens the plan itself and not a view of it, so the sheet says whom it opens for, as 3.2 and 3.3 have it. A plan in no account opens for whoever has the address: they can change the room and are shown no note and nothing of the event. The venue's signed-in people and a platform administrator read both, before the plan is sent too. Only the browser that made it can send it or put it in an account, and the address ends when the plan is removed, 72 hours after its last save. One in an account opens for its owner, the venue's people and a platform administrator; the venue's own for its people. Unlike a link it cannot be stopped, does not run out, and is no secret of this page.
- `packages/studio-bridge/src/__tests__/protocol/explore.sharing.test.ts` looks at every order in which presses, answers, lost and late requests and another page's doings can follow each other, up to a length, and holds what the sheet says against the links that the platform has.

### 6.6 Earlier versions of a plan

Every accepted save writes a row of `configuration_layout_revisions` with the whole document. These addresses go by those rows, and no table or column is new. One small migration (`*_earlier_versions_brought_back.sql`) lets a row say that it is a version that was brought back; it lands before the code that writes one.

```
GET  /plans/:id/history[?before=<revision>][&each=save]  ->  { current, entries[<= 30], before, begins }
GET  /plans/:id/history/:revision                        ->  { revision, savedAt, document, withheld: ["notes","brief"], current, notesThatGo }
POST /plans/:id/history/:revision/bring-back  { expectedRevision }  ->  { revision, currentRevision, savedAt, replayed }
```

The shapes are in `packages/types/src/plan-earlier.ts`, strict at every level. They take the plan's id only, answer `private, no-store`, and refuse a caller who may not open the plan as the load does.

- **An entry is a sitting, not a save.** A planner saves every few seconds. A sitting is one person's saves with no pause over ten minutes, inside one half hour of the clock, and it ends at a version that was sent. A version that was brought back is one by itself, so the version whose place it took ends the sitting before it. The entry is the version it ended with: when it began and ended, how many saves, whose, what stood in the room (pieces, tables, chairs, the room's own number of guests), when that version was sent and approved, and which of the venue's numbered versions it went as. For the venue's people and the platform's, a version that a part of the event's day goes by (6.8) ends the sitting too, and the entry names those parts, each with its event (`acts`, at most twenty; the page says the event only where the list has parts of several); a client is told nothing of them, not even by where a sitting ends. `before` asks for what is older, and `each=save` for every save by itself: what was wiped and laid afresh within a minute is found there.
- **It is the room's history.** No answer holds a note or anything of the event, for any reader, and a version does not say which piece had a note. What somebody took out of a plan is not shown again to whoever opens it. An erasure rewords the stored versions themselves (4.6), so a name it took is not in them either.
- **Who is shown it.** Whoever is shown everything of the plan: its owner, the browser that made it, its venue's people and a platform administrator. A reader by link is answered 403 `PLAN_HISTORY_NOT_YOURS`. Of a client's or a visitor's plan the venue is shown what stood from the first time it was sent to them; a version from before that is answered as one that is not there. Of its own plans, a colleague's included, the venue is shown everything.
- **Who saved.** `you`, `owner`, `venue`, `someone` (an account that is none of these) or `signed-out`. A name is given only for somebody of the venue's own team, and only to those who see each other's names while they work in the plan (`canJoinLayoutLive`). The plan's owner and anybody else are never named here: a name that was taken out of a plan for privacy would stand in its history again.
- **Its end is not taken for the beginning.** `begins` says whether the list begins with the plan, after a time in the older planner, or when the plan was first sent. `missingBefore` on an entry says that versions between it and the one before are not in the history. Versions that the older planner wrote are not opened here: they hold rows and no document.
- **A plan that was taken over (8.5) and put back by hand** (`docs/RUNBOOK.md`) stands in its rows again and keeps the versions it had here. They can be looked at. Bringing one back takes the plan over again, so it needs adoption open to that plan, and is refused as any save is while it is not.
- **A version nobody can read** (409 `PLAN_VERSION_UNREADABLE`) is said to be one, and takes neither the list nor the others with it.

**Bringing one back is a save of its own, which the server makes**: the pieces, table sets and rigid groups of then, with today's note on each piece that stands today, today's event and today's number of guests. The one writer of a plan judges and stores it, so every switch, lock, limit and refusal of a save holds for it. What the server alone keeps for a piece comes back with the piece. The request names the version whose place it takes, and is refused (409 `REVISION_CONFLICT`) when another stands: so what it replaces is always a version of the list, and a page asks only when nothing of its own is unsaved. Its save id is worked out from what it is, so the same request sent again after a lost answer is answered as the one that stands.

- A note on a piece that was not there then goes with that piece, and the history does not show it. `notesThatGo` counts them as the plan stands at `current`, and the page says how many before the press. It offers the press only over that very version: when the plan has moved on, the count is asked for again first.
- A piece with a note that nobody can read is never taken away (409 `HELD_PIECE_OMITTED`, 4.6).
- The entry it makes says when the version it was made from was saved, unless its reader is not shown that one.
- The history calls such a version `plan_document_back` in its `source`, which a check of the table allows since the migration above, and names the version it was made from in its `payload`.

**In the page** (`core/protocol/history.ts` and `history-sheet.ts`). The sheet "Earlier versions" is offered to whoever may be shown the history, and has a small state of its own beside the plan's, as the links have (6.5).

- One request is out at a time, asked three times at most, a second and three seconds apart. Reading gives way to the next press. A request to bring a room back never does: shutting the sheet does not take it back, and how it ended is then said at the plan's own line.
- **A room is brought back only over what this page shows and the platform has:** nothing unsaved, nothing on its way to the venue, no newer version that the page has heard of, and no page that waits to be loaded again. Otherwise the sheet says why in the place of the button. Before the press it says what is replaced, what stays as it is today, and how many notes go; the question itself says so again, because on a low window the lines above it can be out of sight, and no page can bring such a note back.
- **A refusal is said to be one, also where the page has no words of its own for its reason:** the room could not be brought back, and nothing was changed.
- **When no answer came, nobody says that it was done or that it was not.** The list is read again, and it settles that: a version made from the one that was asked for, right after the one it replaced, is theirs. A list that does not reach back that far settles nothing. Until it is settled the same press asks for the same save, whose id is worked out from what it is, so it is not done twice.
- **"As it is now" stands on a line only while the page would hear of a newer version and the list is not older than what the page has.** The list is read again once for each newer version the page saves or hears of, and when they come back to a page that may have slept: until that is answered no line claims it. An open sheet in a tab that does not send reads the list itself once a minute. What was read further back is kept if the two lists meet, and is let go if they do not.
- Once a room was brought back the page is loaded again, like after "Open the saved version" (3.10): the older version enters a running Studio in no other way. It waits for Studio to be at rest, as every reload does. With a change made meanwhile it is a clash, and they choose. The page that opens says what it shows only if the version it opened on is that one.
- A page that waits to be loaded again waits while the sheet is open.
- When their sign-in ends, or the plan is no longer theirs to see, the list, the version looked at and its room are forgotten at once.
- **What the venue has is one press away.** While the page shows another version than the venue has, it offers "See what was sent", or "See what was approved" where the venue approved that very version (`see-what-went`; `isAnotherThanWent` in `enquired.ts`). Which one that is: while a review holds the plan, the version it was sent as; in a visitor's plan that nobody's review holds, the one that came with the last enquiry, also after the venue itself has sent the plan on and answered. The plan's line speaks of the same one, and the sheet opens at it by the venue's number for it (`theOneThatWent`), reading further back when it has to. Where a platform names no number, the newest that went is taken. An administrator's own change counts as soon as it is made. There is no such button where what stands on the page is what went, where nobody kept which version it was, while an owner's plan is the owner's to change again after an answer, while the page waits to be loaded again for a newer version, offline, or for whoever is not shown the plan's earlier versions. What became of a room that was being brought back with the sheet shut is told first, whichever button opens the sheet. The list says beside the time which of the venue's own numbered versions it is (`sentVersion`), as the setup sheet and the reviewer's desk do.
- **A part of the day leads here too.** "See that version" in 6.8, and the address `?plan=<id>&act=<the part's id>` from any other page of the platform, open the sheet at the version that the part goes by, as "See what was sent" does. The address holds the part only until the plan has opened: a page loaded again shows the plan itself. Where the part goes by another plan by then, the sheet says so over the list.
- `explore.history.test.ts` looks at every order in which presses, answers, lost and late requests and a colleague's saves can follow each other, up to a length; `sessions.history.test.ts` plays made-up days with it.

### 6.7 The plan on paper

Whoever may give out a link to a plan (6.5) can take it away as a PDF, in the same sheet and below the links. It is the page that a link offers its reader: the plan's name, the room, where each piece stands, how many there are of each, each table's number, who drew the plan and whether the venue has approved it, and when it last changed. The numbers are the ones that this planner shows; a name that somebody has given a table is not on it, because it may be a guest's. It holds no guest, note, price, event detail, id or address (I7). `GET /plans/:id/paper` answers with the file itself, in base64, and says which version it shows and by whose clock it tells the time (`packages/types/src/plan-paper.ts`). The platform reads the plan and what stands in it at one moment, so that both are of that version, and keeps nothing of it.

- **The platform draws what it holds.** So a press waits for the last change to be saved, up to ten seconds, and says that it does. Where the change does not get there, or the page is asking which of two versions stands, nobody is given a PDF: they are told that their last changes would be missing. Where no save can be taken now (the plan is with the venue, or saving is closed or was refused), it says that at once.
- **It takes two presses: one that makes it, and one that takes it.** A browser opens a device's own way of sending only within a press, and the file is not there yet at the first. "Send it…" is offered only where the device says that it takes such a file; where it does not open after all, the sheet says so, and the file can still be downloaded.
- The file stands in the open sheet and nowhere else. It goes when the sheet is shut, when the plan stops being theirs to share, and with the page. A page that waits to be loaded again waits on while a PDF is made or stands there.
- **A file is never handed out as a plan that it does not show.** When the plan changes after the PDF was made, here or elsewhere, or is approved, renamed or has words taken out of it for privacy, the sheet says so and offers to make it again. After such a removal the file is let go of at once: the page is to load itself again and doesn't wait for it. Where somebody else has saved since this page read the plan, the PDF shows more than the page does, and the sheet says that too. The time is the one that stands on the file, by the venue's clock, and the sheet says so where the reader's own clock says something else.
- **What the sheet says goes once it is over**: no connection, changes not saved yet, a sign-in that had ended, a way of sending that did not open, and asked for too often (after the time that the platform names, else five minutes).
- It has a small state of its own (`core/protocol/paper.ts`), as the links have. One request is out at a time, asked three times at most, a second and three seconds apart. It writes nothing, so one that is lost has done no harm. An answer that comes after the sheet was shut counts for nothing.
- An answer of 401 is asked once more with a fresh token. After that, and after a refusal that the plan is not theirs to share, the page asks at once how the plan stands with them. A 404 means that only where it names the plan; any other says nothing of it, and is asked again like an answer that was lost.
- `packages/studio-bridge/src/__tests__/protocol/explore.paper.test.ts` goes through every order in which presses, saves, answers and the shutting of the sheet can follow each other. In the made-up sessions (`sessions.paper.test.ts`) the judge holds each file that is taken to the room that the person sees at that moment, and to the plan's name and approval.

### 6.8 The venue's diary beside a plan

A plan says for itself what its event is (1.6). The venue may also have linked it to an event in its diary. Then the plan's owner, the venue's people and the platform's are told beside the plan what the diary has: the event's name, whether it still goes ahead, the rooms that are kept for it and when, and its other layouts that they can open. Today the venue can link only a plan of its own, so no client has an event here yet; who would be told is decided already. The venue's people are told besides where the plan has more of something than the hall can use. `GET /plans/:id/around` answers with all of it, read at one moment (`packages/types/src/plan-around.ts`, `services/plan-around.ts`).

- **Neither puts the other right.** The diary is the venue's and the plan is theirs. Where the plan's day, or the times of an activity in a room, are not those that are kept, the page says so in a sentence, and changes nothing: at most three over all events, then how many more there are, and where there are several events each says of which it is. The sentences follow what is on the screen, saved or not.
- **An event that the venue has called off** is said to be, before everything else on the page, and no times are held against it. The plan's owner reads whose diary says so and that they should ask before planning further; the venue's own people read that the diary says so, and no advice to ask themselves.
- **It is told to nobody else.** Whoever has the plan by its link, or made it with no account, is given nothing, and their page does not ask. Whoever may read the event is decided where it is decided for every page (`readEventScheduleGrant`), and a link to an event that no longer counts tells nothing. An event that has no name of its own is called by its day.
- **Nothing on the page waits for it.** It is asked for once the plan stands open, again when somebody comes back to the page after a minute, and every five minutes while the page is in front. Where no answer comes it is asked for twice more, five and thirty seconds later, and then nothing is said: a line that is not there claims nothing. What was read before stays until a newer answer comes. An answer comes late and can be longer than the last, so it stands where nothing that can be pressed is below it, and moves no button.
- It goes with whoever it was told to. Once they are signed out, or not given the plan any more, the page forgets it, and an answer that is still on its way counts for nothing. It is kept nowhere on the device, stands in no document, version, link or PDF, and is never sent back.
- Times are the venue's own, whatever clock the device goes by; so is the time at which a layout was chosen for a part of the day, and where the device's clock says another, the sentence says whose it is. A time that is only held is called that.
- **A plan can be the layout of more events than fit beside it.** Five are told: the next to come first, then those with no day yet, then the past ones, the latest first. How many more there are is said after them (`further`). For the venue's people and the platform's an event belongs here also when nobody linked the plan to it and a part of its day goes by the plan. One that was called off is told only where the plan is linked to it.
- **What counts as agreeing.** An evening that ends in the small hours belongs to the day it began on, so a time before six o'clock may be of the morning that the plan's day begins with or of the night it ends with, whichever is nearer to what is kept. Bookings of one room that touch are one time. Where all of an activity is kept and part of it is only held, it says from when. A room of the plan that the diary does not have for the event on that day is said once, unless the plan has the whole house. Rooms that nobody can book (the foyer, the stairs) are never missed. A plan may be linked to two events that both go ahead: nothing is said to be wanting for one of them that the other has, its day, a room or a time. An answer holds a hundred layouts and two hundred bookings: with as many as that, nothing is said to be missing.
- **What the hall can use** is what it has in good order, with what it has hired for as long as this plan's room is kept for the event. What other events take of it on the same day is not in the number, and the sentence says so. A count that was made after that time says nothing of it, and a stock record that cannot be read is left out. It holds nobody back.
- Another layout is an ordinary address, opened like any other: what is unsent here stays on the device. One of a room that this planner does not furnish leads to the earlier planner, and says so.
- **What each part of the day goes by.** An event's day has parts (its phases: drinks, dinner, dancing), and the venue keeps for each the layout that its room is set to. The venue's people and the platform's are told, under the event, each part that has a room, with one of four sentences: no layout yet; this plan as it is now; this plan as it was at a time; another layout as it was at a time, by its name. A client is told of none, and an event that was called off shows none (`acts` is null for a client and for an answer of an older platform).
  - **"As it is now" is about the room.** A part goes by an earlier version when the pieces, tables or number of guests are others by now. A new note, or a new word of the event, is no other room (`layoutMoved`). It is said only while the room on the page, saved or not, is the one that the diary was read beside (`revision` says which version that was): from the first change on, the part goes by the plan "as it was", with the time at which it was chosen, and taken back, it is "as it is now" again. Nobody has to wait for the diary to be read once more.
  - **Another layout opens at the version that the part goes by where its page can show it** (`isShown`): a plan of this planner. One of the earlier planner opens as it is by now, and that is said beside its name before anybody goes there.
  - A layout whose plan was removed, or that is of another room than the part is in by now, counts as none. Parts that only turn a room over, and parts with no room, are left out.
  - **Choosing.** Whoever may write the venue's events (`canWriteEvents`, told as `mayChoose`) can choose this plan for a part that is in its room: "Use this plan", "Use it as it is now", "Use this plan instead". It is the venue's own route for this, `POST /events/:eventId/phases/:phaseId/layout-snapshots`, with one new field: `revision`, the version that stood on the page. Where another version stands by the time the request arrives, the answer is 409 `CONFIGURATION_CHANGED_DURING_FREEZE` and nothing is kept. The kept layout says which version it was made from (`phase_layout_snapshots.plan_revision`, one small migration that lands before the code that writes it). For one that was kept before that column, the version is known only where the plan has not changed since; otherwise the page says that the plan is another by now, and offers no way to that version.
  - What is chosen is always what was saved. A press waits for the last change to be saved, up to ten seconds, then names the version on the page. It is asked three times at most, a second and three seconds apart, and each time it names the version that stands on the page at that moment; asked twice it is not kept twice, because the same version of the same plan is answered as the one that stands. Pressed for several parts, one is asked for after another.
  - **The diary says what a part goes by, and the press does not.** After every answer the diary is read again, and until then the part says that it is being chosen. Where the diary cannot be read, the page says that the plan was chosen and that what stands there is from before. Where no answer came, it says that nobody can tell yet, and that pressing again does no harm.
  - Where somebody else has saved a newer version nothing is chosen, and the page does not load that version by itself under the words that say so: it offers it, and they load it. A page that has to be loaded again for any other reason waits for a press that is on its way, and no longer.
  - Words that were taken out of the plan (4.6) make no new version and no other room. A press from a page that still shows them chooses that version, which holds them no more, and then the page is loaded again without them. They do not stay behind either where a newer version waits for the person to have read why nothing was chosen.
  - A press within half a second after a line of the card came, went or changed its height does nothing: it was meant for what stood there before.
  - A layout that was kept takes no later change of the plan, and holds no note of a piece. `core/protocol/acts.ts` is the state of this.
- `core/protocol/diary.ts` is its state and `diary-words.ts` its sentences. In the made-up sessions (`sessions.diary.test.ts`) the judge holds what each page says to what the platform has told that person.

### 6.9 A plan's pages in the web application

Whom to call on the day, access, deadlines, accessibility, dietary counts and doors are no part of the plan's document. They are kept beside it, where the event's crew reads them, and only the web application's page `/plan/<id>/details` reads and writes them. The bridge says where that page is (`pages.details`), to the plan's owner, the venue's people and the platform's, for as long as this page shows them the plan. A plan in no account has none, for nobody: that page would send its maker to sign in, and could only tell the venue's people that whoever made the plan has to save it to an account first.

The setup sheet that the venue's crew works from is the web application's `/hallkeeper/<id>`. The bridge says where it is (`pages.sheet`) to the venue's own people alone, whose roles are the ones that page lets in. A client is offered no way to a page that would turn them away.

Both are links, and for both:

- They are there also while the venue has the plan. What was told can still be read then, and the page of the details says why it cannot be changed.
- They leave this page. A change that is being saved is given a moment first, and one that could not be saved keeps the page. After four seconds without an answer Studio goes on to the details, which hold nothing of the room. It does not go on to the sheet, which prints what the platform has: there it says that the last change is not in it, and only a second press opens the arrangement from before that change. The same holds for the sheet when the save had already failed, or the plan was changed elsewhere, before the first press.
- Whoever is about to send the plan reads beside the first what its page holds, and that it cannot be changed while the venue has the plan.
- The page of the details goes live before a build of Studio that shows the link.

Beside them stands the way to another plan (`pages.anew`): "New plan", at `?plan=new` (3.11). Everybody has it but whoever has the plan by its link alone, who came to look at one plan. It leaves this page as the other two do, and waits for the save as they do. While a sign-in has ended it is not offered: this page still holds work that only that person can send.

### 6.10 The gangways of a plan that is sent

Where a layout leaves less than 1.10 m in one of the hall's gangways, nobody is stopped: the venue's staff say whether that will do. The older planner works out the list of those places on its page and keeps it with the layout (`configurations.metadata.gangwayReview`). Studio measures nothing of the kind, so the platform works the list out for a plan kept as a document.

- **When.** In the send itself, for a review and with a visitor's enquiry, once the plan stands as its sender saw it and before the version is made. The version and the setup sheet made from it carry the list, and nobody has to have opened a page.
- **How.** `@omnitwin/types/gangway-measure`, by the older planner's own rule, names and ids. A test in the web application compares the two over many made-up layouts, and goes red when either changes alone. A stack counts once. Cloths and place settings take no floor.
- **How much.** At most 500 pairs of pieces are measured over the middle, those that can be closest, and at most 300 places are listed, the narrowest found (`GANGWAY_LIMITS`). A list that is not known to be the whole says so (`hasMore: true`): what it leaves out may be as narrow as what it lists, and a place between two groups may be narrower than the width it gives. The hall with 32 round tables of ten compares fewer than 400 pairs and lists 34 places; 396 loose chairs in rows list 254. Without the limits a plan of a thousand pieces, piled on purpose, would have kept the whole API waiting for most of a minute.
- **Where.** Only in the Grand Hall with the outline that is recorded for it. Its gangways run along the fireplace wall, along the wall with the doors and down the middle. In any other room nobody has recorded them, and nothing is written.
- **What is written.** The one key, and neither the plan's revision nor its time moves. A plan that narrows none and has no list is left as it is, unless it is too crowded for the platform to say that it narrows none: then the empty list is kept with `hasMore`, and the sheet's data carries it. What the venue decided on a place stays with it while no piece has moved or changed its group (`withGangwayDecisions`). A save that moves any piece takes the whole list off with its decisions (1.9), and the next send makes it anew with every place open.
- **Who is told.** The setup sheet's data holds it, as for a plan of the older planner. No page draws it yet, neither the setup sheet's nor Studio's, and Studio's page doesn't tell the plan's own planner of it.

## 7. Guests' names and needs (slice S6)

### 7.1 The rules

Decided by the founder on 19 December 2026. Guests' names, dietary and access needs may be kept on the server with the plan, under these rules: seen only by the plan's owner and that venue's staff; never in a view-only link; removed 30 days after the event; erased on request; said plainly before the first save; the privacy page updated first.

Until S6 opens they stay on the device. The document has no field for them in any slice and refuses one with 422 `FIELD_HELD`; the route of 7.4 answers 409 `GUESTS_NOT_OPEN`.

### 7.2 Where they are kept

Beside the document, never in it, for the reason notes are kept out: a name has to be able to leave, and words cannot be taken out of a store that is identified by its content.

- `plan_guest_cards`, one row for each card: the plan, `seat_id`, `table_id`, `guest_name` (one line, up to 80), `guest_needs`. Needs are Studio's: `wheelchair`, `diet` (`""`, `vegetarian` or `vegan`), `halal`, `allergy`, and its `allergens`, kept as `guestAllergens` (one line, up to 120, only with an allergy). A card has a name, a need or both. One row a card, so a name and its needs always go together. At most 1,920.
- `plan_guests`, one row for each plan that has or had cards: `revision`, `removals`, `changed_at`, and the notice given: its version, time and person.

Both go with their plan (ON DELETE CASCADE) and are listed as the plan's own pieces in the sweep's key test.

They are written nowhere else: not in the document, a row, a history entry, a frozen version, a save's id or digest, a picture, a log or error report, an address, an email, a proposal, an export or a request to an AI service. A view-only link and the public PDF read rows and no metadata (E23), and stay so. Their field names, `guestName`, `guestNeeds` and `guestAllergens`, are used for nothing else and join the list the server's log and both error reporters already blank (E31). A bare `name` on that list would blank most of a log line.

### 7.3 Who may read and change them

A check of its own, not the plan's: the plan's owner; and the admin, manager and staff of the plan's venue. So the check that opens the plan is not enough. A platform administrator is shown the plan and not the guests, unless they hold one of those roles at that venue. When an owner's account goes, the plan becomes the venue's own and its cards stay with the venue until their day.

Working defaults while two rulings are open: the browser that made a plan with no owner does not count as its owner, so cards leave the device only once the plan has an owner (ruling 1); the hallkeeper does not count as the venue's staff for this, and is shown which seats hold a card, without names or needs (ruling 2).

### 7.4 Reading and saving

In the load, `guestCards` is:

- for a reader who may see them: `{ as: "names", revision, removals, event: { day, inDiary } | null, removeOn | null, hasCome, noticeVersion | null, saves, cards, waiting }`
- for any other reader of an owned plan or the venue's own: `{ as: "seats", revision, removals, taken: [{ tableId, seatId }] }`
- otherwise null.

```
PUT /plans/:id/guests
{ saveId: uuid, expectedRevision: integer >= 0, removals: integer >= 0,
  removal: boolean, noticeVersion: string, cards, waiting }        the whole set, both halves
200 { data: { revision, removals, removeOn, savedAt } }

PUT /plans/:id/guests/day
{ eventDay: date }        the day of the event, for the guests alone (7.5, 1)
200 { data: { event, removeOn } }
```

- `removal` is true when somebody has asked for everybody to go. Whoever goes by that save is gone for good, as after an erasure: `removals` moves with it, and the answer says what it is now. Taking guests out one by one doesn't do that, the last one neither.
- `hasCome` says that the removal day is here, by the venue's own calendar. Nobody is named any more then, and a device needs no clock of its own to know it.

- It has a revision of its own and does not move the plan's. Typing names and moving furniture never clash.
- The review lock does not hold it. Cards are not part of what was approved, and they settle late.
- The document goes first, then the cards. The state is Saved only when both are.
- A card whose chair or table has left the plan is kept, without a seat, and shown to those who may see names. No document save removes a card.
- A clash, 409 `GUESTS_CONFLICT` with `currentRevision`, asks nobody anything: a question would stop a person in the middle of a list for somebody they can't see. The bridge reads the guests again and joins the two sets, each against the set that both began with (the base in the bridge's record, 3.7). What one side alone changed stands. Where both have put somebody at one seat, whoever was saved first keeps it, and the other waits for a seat and is named. Of one guest both have written about, every need and every food of either stays.
- **An unanswered save is known by its number.** The bridge gives each set over one revision an id, `saveId`, random and its own, and the same set over the same revision keeps it. The server keeps the ids of the saves that made the last twenty revisions, one for each, and names them in the load as `saves`, the newest first. So after a save with no answer the bridge reads the guests and sees whether that save is the one that made the revision after the one it named. Comparing sets would not do: a colleague may have saved since. If it was made, its set is the base from which this device's changes are worked out, and a name that was typed, sent and then taken out does not come back.
- A refusal says nothing of an earlier sending of the same save. The first may have been made although the second was refused for it, so only what the server names settles it.
- A save that arrives after its page gave it up is a save like any other. The bridge counts it as possible for a minute after the last of them, and as never made once the server still has the same revision then.

### 7.5 The one date

One function, `planGuestRemovalDay`, gives the day, and the load carries it as `removeOn`.

1. **The event's day** is the day the latest live event or booking the plan is for ends, read from the Diary exactly as the allergy note's rule reads it (E13). With none, it is the later of the brief's date and the preferred date of an enquiry sent with the plan that was neither turned down nor withdrawn. Where the Diary has no day, whoever may change the guests can say one for the guests alone: a client whose plan is with the venue can't change its date, and the Diary doesn't know the plan as a rule. What was said counts for as long as the plan's own date is the one it was said in place of.
2. **Removal is 30 days after it**, and never more than three years (1,095 days) after the cards last changed. Only a day from 2000 to 2199 counts as a date: two digits typed for a year are no event.
3. **With no date at all**, removal is 90 days after the cards last changed. The decision of 7.1 does not speak of a plan without a date, so this is a working default (ruling 8). It is the period both planners' guest lists keep on a device today (E30, E36). Moving furniture does not extend it. With nobody kept there is nothing to count from and no day: whoever is written down next has the ninety days from then. The notice says so, and says that adding the event's date keeps them until after the event.
4. The day is worked out each time, so a moved booking moves it, where the plan is tied to the Diary. **A day that becomes another one leaves a week.** The record notes the day it was found to be and from when the guests may go by it. Where it turns out to be another one, by a date that was typed wrong, moved or taken out, they stay for seven more days at least, and everybody who opens the plan reads the day on which they go.
5. If the day has already passed, a save of cards is refused, 409 `GUESTS_DAY_PASSED`, with the date shown, to correct it or to start a new plan for the next event. Nothing is kept for one night and then removed unseen.

### 7.6 Removal, erasure, and the guard

| When | What goes |
|---|---|
| The removal day, by the nightly job, after the allergy note's pass | Every card of the plan. The log has counts only; the audit log names the plan. |
| A plan is deleted by its owner | Every card, the same night. |
| The plan's owner closes their account, and the plan isn't with the venue | Every card, with the account. |
| The owner or the venue's staff press "Remove all names" | Every card of the plan, in the save that asks for it (7.4, `removal`). |
| The person the plan belongs to is erased: its owner, or whoever's enquiry or deal it was made for | Every card of the plan, whole rows, not by matching words. A plan that belongs to someone else's deal loses only the cards that bear the erased name. |
| A guest asks | The venue finds cards by name, at that venue or in one plan, and removes the card: the name with its needs. The runbook for erasure requests gains the store and the finder. |
| The owner or the venue's staff take somebody out | That card, at any time. It is a change like any other, and moves `removals` by nothing. |

`plan_guests` keeps its row, with the notice record and no name.

**The guard.** Each of these but the last advances `plan_guests.removals`. A save of cards names the value its copy was read at. If it has moved the save is refused, 409 `GUESTS_REMOVED`, whatever revision it names. The bridge then drops each card of its base, and of any unanswered save of cards that can have landed because their revision has moved past the one it named, that the server no longer has (its record keeps both, 3.7), and any other card it holds with the same name, wherever it holds them. Only after that may it send what the person has typed since. "Keep mine" is not offered across a removal.

**Devices.** Every device copy carries `removeOn`, and the bridge removes the cards at the first opening on or after it, with or without a connection. Where the server has said a day, the device goes by that one and by none of its own. Sign-out removes cards the server holds. A device that is never opened again keeps its own copy, which no server can reach, and the notice says so.

### 7.7 The notice

Before the first save of a card in a plan, the bridge says four things: what is kept; that the plan's owner and the venue's staff can see it; the day it is removed, or the rule of 7.5 when there is no date; and how to remove it sooner. The person presses to keep the cards with the plan, or to keep them on this device only. Without the first press nothing is sent and the standing line says so. The server records the version of the words, the time and the person, as it does for a remembered allergy note (E30), and refuses a save that names no notice or an old one, 409 `NOTICE_NEEDED`. Beside the cards a line always says who can see them and until when. The words are the founder's to judge.

### 7.8 The order of release

1. The privacy page says it, is live, and has its new date. It covers names and needs by seat, who sees them, the 30 days, the period ruling 8 gives for a plan with no date, and how to ask for removal. Its present advice to give no guest's name beside a layout's allergy note (E32) is reworded with it.
2. The two tables, the removal pass, the erasure and the finder are live, with the route closed, and proven on a copy.
3. Studio's builder has agreed A16 and A17, because Studio's screens promise today that names stay in the browser.
4. The read, the save and the notice open together.

### 7.9 What was built (the build's note, 1 January 2027)

The server's half: the tables, the load and the state answer, the save, every removal, and the finder. All of it is closed until an operator opens it, and nothing of it has been opened. The bridge and the page come after it. Where this note and 7.1 to 7.8 differ, this note says what the server does.

**The set has two halves.** Since 7.2 was written the planner keeps two records: a card for each seat, and the guests who wait for one. Somebody whose chair is taken out of the room moves from the first to the second. A server that held only seated cards would lose that person on every other device. So a set is `{ cards, waiting }`, saved and answered whole, under one `revision` and one `removals`:

- `cards`: `{ tableId, seatId, guestName, guestNeeds }`, one a seat, at most 1,920. The seat is the key by which two copies are laid together.
- `waiting`: `{ id, guestName, guestNeeds, guestParty, was }`, at most 600. `id` is made by the browser and is the key. `guestParty` is whom they came with, "" or one line of up to 60: a name like any other. `was` is the seat they lost, `{ tableId, seatId }` and no other key, or null. Somebody else may have that seat by now.
- `guestNeeds`: `{ wheelchair, chairAway, diet, halal, child, allergy, guestAllergens }`, strict, every key there. `chairAway` only with `wheelchair`, `guestAllergens` only with `allergy`.
- A text's length is counted as the planner counts it, in UTF-16 units: a name that fits its card there fits here, and no other.
- A text is one line with no space at its ends. The server refuses one that isn't (422 `GUESTS_INVALID`, with the place and the rule, never the text) and doesn't mend it, so the bridge trims what the planner hasn't.
- Everything 7.1 to 7.7 asks of a card holds for a guest who waits.
- **What stays on the device**, and is refused with a set: which guests are to be kept apart, what a table is called, and the older planner's guest list.

**One table.** `plan_guest_cards` holds both halves, told apart by `seated`, keyed by the plan, the half and the guest's key. Every rule that protects somebody is about guests and not about seats. With two tables each removal would be written twice, and one day only once. A card hangs on its plan's row in `plan_guests`, which hangs on the plan, so no guest is there without the record that dates them. That a card has a table, and that only a guest who waits has a party, the database holds too.

**Where the answer stands.** In the load and in the state answer the field is `guestCards`. `guests` stays null for ever. The pages that are out today admit nothing but null there, and would refuse the whole plan, and not only its guests. A key they don't know they leave out (3.4). A page from after this release reads a missing `guestCards` as null, so it understands an API from before.

- `as: "names"` has what 7.4 says, and nobody in it once the day has come, also before the night in which they go; `as: "seats"` has `{ revision, removals, taken }`. Guests who wait are not counted or told in the second, and neither is `chairAway`. Whether the hallkeeper should be told of it, to set out the room, is an open question: it says something about a guest.
- It is null for a public preview, for a reader by link, **and while the switch is closed**. So null never says that guests were removed. Only `removals` says that.
- A stored guest who can't be read doesn't shut the plan. The load says null and the server's log says so, by the plan's id. A page that can't read the answer's guests drops them, and says so to itself (`guestsUnreadable`).

**Who sees names:** the owner, and the admin, managers and staff of the plan's venue. Whoever else opens the plan as the venue's or the platform's reader sees seats, and for them no name is read from the database. The browser that made a preview would own it: a save from it is told `GUESTS_NEED_AN_ACCOUNT`. Everybody else with the link is told `GUESTS_NOT_YOURS`, which doesn't say whether there are any.

**The order of a save's questions:** the body's size and shape; the sign-in; the plan; `GUESTS_NOT_YOURS`; `GUESTS_NOT_OPEN`; `GUESTS_NEED_AN_ACCOUNT`; `NOTICE_NEEDED`; `GUESTS_REMOVED`; `GUESTS_CONFLICT`; `GUESTS_DAY_PASSED`. It is asked once without a lock, and again with the plan held.

- **An empty set needs no notice and has no last day.** Nobody has to read how names are kept in order to take them away.
- **Only what differs is written.** A save that changes nothing moves no revision and no day, and answers with what stands. The order of the list says nothing.
- **The notice's record** is the first press for one version of the words, for as long as somebody is kept. A colleague who types a name later doesn't replace it. New words are a new version, and the next press is written down. So is the first one after everybody has gone: it is another person's yes, to other names.
- **A removal by the server moves `removals` alone**, never `revision`, never the ids of the last saves and never the time from which 90 days are counted.
- **Each save that makes a revision leaves its id** first in `save_ids`, at most twenty of them. One that changes nothing leaves none.
- The allowance is sixty saves a minute for a person, and the body's limit 2,000,000 bytes. A full set of the longest names in Latin letters fits. One in which every name has the full length in Chinese or Japanese characters doesn't, and answers 413.

**Locks.** A save holds the plan's row, `FOR NO KEY UPDATE`, and then the plan's row in `plan_guests`. So does everything that takes guests away. The first says whose the plan is and that it is there, so a claim, a deletion and an erasure wait for a save or it for them, and the second asks everything again. It also keeps two first saves apart, where there is no record yet to hold. A row that only points at the plan waits for neither.

**The day** is worked out from the venue's own calendar, in summer and winter time. The guests go in the night that begins their removal day, so they are there through the day before. Where the planner counts from the date in the plan and the diary says another, the server's `removeOn` is the one to show. The allergy note's rule keeps a note while an enquiry for a later day is open; 7.5 has no such exception, and none was added. A date typed wrong, in a year gone by, leaves the guests there for the week of 7.5, 4. The next load says the day (`removeOn`), and names it beside the event's (`event`). The first guest of a plan whose day is past is refused (`GUESTS_DAY_PASSED`).

**Saying the day** for the guests alone is a route of its own, for whoever may save them. It is refused with 409 `GUESTS_DAY_IN_DIARY` where the Diary has the event, with `GUESTS_DAY_PASSED` for a day by which they would be gone already, and with `GUESTS_CONFLICT` where nobody was ever written down. Saying the plan's own date takes back what was said.

**Removals**, each a transaction a plan, each moving `removals` by one. A save with `removal` does too, where somebody went by it:

- The nightly pass, after the allergy note's: by the day, and a deleted plan's the same night. It asks again with the plan held, since the event can have moved. One that fails is counted and tried the next night.
- The closing of a client's account takes the guests of their plans that are not with the venue. Somebody who worked at the venue leaves theirs to it.
- The erasure of a person. A plan is theirs when one of their records or their account leads to it, and no other live person's event, proposal or enquiry does: every guest goes. In any other plan their records lead to, a guest whose name bears theirs goes; where their name stands in another guest's party or foods the words go, and that guest keeps their seat and their need. It doesn't search the venue's other plans, because one name can be two people's. That is what the finder is for.
- **The finder** is two routes, as the erasure of a person is: nobody runs a script on the live database from their own computer. `find` looks for every word of a name on a guest's name, party and foods, in any case and with or without accents, and after those that have them all it names those that have only some (`fits`): a card says a first name where the letter is signed with a full one. `remove` takes away the guests the office names, or only a party's words, and only as they were found: somebody else may have been given that seat since. Where one of them has changed nobody goes (409 `GUESTS_CHANGED`). For the venue's administrators and managers, at their own venue alone; a platform administrator isn't let in. The runbook is [erasure requests](../operations/erasure-requests.md).

**The switch** is the fourth in the row of `plan_save_switches`, after saving, adoption and sending (8.5): `guests_route`, turned by `set-plan-switches.ts --guests open|closed`. It opens only where the tables have the triggers their migrations put there and no other. With it closed nothing is shown, told or saved, and **every removal goes on**.

**Blanking.** `guestName`, `guestNeeds`, `guestAllergens` and `guestParty` are on the list of E31, and a plan's document refuses all four. One statement of 7.2 doesn't hold: `guestName` is also a field of the older enquiry, so it is blanked there as well, which is no loss.

**Not in version 1:** the guest list. Studio reads its first version and the platform's kit writes its second (E30), and guest records are goal 23's. When it comes to the server it keeps the rules of 7.1.

### 7.10 The bridge's half (the build's note, 1 January 2027)

Where this note and 7.1 to 7.8 differ, this note says what the bridge does. The planner goes on writing its two records, `cards` and `people`, in its own keys. The bridge reads them, keeps a record of its own beside them, and sends.

**What the page is told.** `plan.guests` is null without an account, for a reader by link, and wherever the server tells this reader nothing. Otherwise it gives where the names are (`device`, `plan`, or `seats` for somebody who may only know which are taken), whether a guest can be written down here (`canWrite`: also while the venue has the plan, whose room stands still then, and never with `seats`), one line that always stands beside them, one for what is in the way, the offer with the whole notice in it, and the way to remove everybody. The bridge has the words; the page prints them.

**The day that the plan cannot say.** While the venue has the plan, and once the plan is archived, its own date is shut to whoever that holds. Where the Diary has no day for it either, and somebody is kept with it, the page offers one thing more: "The event has moved", or "Give the day of the event" where nobody has given one. It asks for a day and nothing else, filled in with the one that counts now. It says that only the guests' names go by it, and to the plan's owner that the venue isn't told of it this way.

- The day goes once for each press, before anything else of the guests and after what is on its way. It is never kept for later: offline, the page says so, and that it was not saved. A second day, given while the first is on its way, goes after it, and counts where the first was answered for.
- A refusal says that the day was not saved. Without an answer the page says that nobody can tell, reads the plan again, and says that the day was taken where the plan goes by it now.
- No version of the guests tells a day from the one before it. So a plan that was read before the day was taken or refused is read once more, and what a tab has held for longer than three seconds, as one that did not save until now, isn't laid down but read again. For twelve seconds after a day was answered for, nothing counts that this page had not asked for since. A tab that takes over the saving reads the plan where the device was told another removal day than the tab was: its window then has the day that counts.
- What became of a day is said no longer than it is so, and nobody is told to give it again where they can't. A yes in a window that has stood open since then says in that window that nothing was saved.
- A day by which the guests would be gone changes nothing. Where the Diary has got the event meanwhile, its day counts: both are said. What is no day, or has a year before 2000, is said before anything is sent.
- A second tab offers nothing: the one that saves does. Once the plan can be changed again the button goes, and a new date of the plan's own counts from then on.
- The guests' line has the day on which they go from the answer. Where a day has become another one that is a week from now at least (7.5).

**The yes.** It belongs to one plan on one device and one person, and to one version of the words. It is asked for when a name is there and nothing else: no name leaves before it, and until then the line says that the names are only on this device.

- Names that somebody typed before signing in come along when that work is opened in their account, each to the seat they had unless somebody else has it. They are on this device only until the yes is given there.
- Where the server already has guests of this plan under the same words, a device that has none of its own counts as having said yes, a colleague's too: the line there says from the first moment who sees them and until when. One with names that the server has never had asks.
- **"Remove all names" takes the yes back.** Whoever is written down afterwards stays on the device until somebody says yes again. So does every other device of this plan that has nobody of its own, as soon as it hears of it. Otherwise the next name typed after "remove everything" would leave without a word. It takes out everybody whom this device knows the plan to have, in an unanswered save too, and whoever somebody else has changed meanwhile under the same name. Another name stays, at the seat of somebody who went as well: nobody here has ever seen it.
- Taking the last guest out by hand does not take it back.
- Without a yes, somebody who is taken out on this device still goes from the server. Taking away needs no notice (7.9). A corrected name or another seat waits for the yes.

**Saved means both.** The plan's line says "Saved" when the document and the guests are. When only the guests are not, it says so in those words, and the room isn't called unsaved.

**What is said is what is known.** The line says that others can see the names only of those the server has. While something holds a save up, the rest are named as being on this device only. The day in the line and in the notice is the server's own, or the rule without a day where nobody is kept yet and no date is there. What has become of "Remove all names" is told by where it got to: gone, on its way, waiting for a connection, or not possible here.

**When the page is put away** a name that was just written goes at once, and a hidden tab keeps its turn among the others until it has gone. A page that the browser had put aside asks again when it comes back: no answer comes to what it had asked before.

**When somebody isn't given the plan any more**, or only its seats, whoever the server has goes from this device, and whoever was never sent stays. So does whoever was only in a save that was plainly refused.

**While the venue has the plan** its room takes no change and its guests do, for whoever may write them (7.4). The store takes `cards` and `people` then, and nothing else.

**While a newer version of the plan waits for a reload.** A page whose person has been at work is not reloaded under their hands (5.2). Who is written down there meanwhile is saved all the same, over the guests that the page last read. Where somebody else has written guests too, the two are not laid beside each other before the reload, because the seats may be other ones by then. The line says that these guests are saved with the newer version, and offers the reload. A page that waits for a reload for another reason, such as words that were taken out for privacy, counts as one of these as soon as it reads guests of a later version of the plan. Who was read from the server in that time is laid down nowhere: only the day on which they all go is noted, and the guests are read again with the plan.

**When nobody answers a save of the guests,** it is asked for again after 1, 2, 5, 15, 30 and then every 60 seconds, like one of the room (4.5). Answers to anything else in between don't begin that count anew.

**What can be done with the plan** does not depend on where the names are kept. A new plan made of this room would be without its guests, so it isn't offered while anybody is written down.

**One name that was given one seat is one guest.** Where somebody else was saved at that seat first, each tab or device that finds it out puts the same guest on the waiting list. They wait once. And where nobody was known to both, because one list was typed on two devices before either had heard of the other, a full name that stands once on each side is one guest. A first name alone isn't.

**Taken out here, changed by somebody else meanwhile:** they stay, and the page says so by name.

**What the bridge writes down.** For each plan: the set, revision and removals that both sides began with; up to three saves that nobody has answered; the yes; the removal day. Of a record that has gone it keeps that it went, and when the day has passed the day, and no name. It goes with the sign-out, with the removal day, and with the plan. A record it can't read is never written over, and says so.

**When a record is missing.** A device can lose one of the planner's two records and keep the other. Names that are missing on a device are never taken for a deletion. They are put back from the base, ten times on one page at most. Then it says so and stops.

**After the day** (7.5, 5) whoever was kept with the plan goes from the device too, and the yes with them. A name that is typed then stays on the device, and the line says that it isn't kept with the plan. If the date was wrong and is corrected, the person is asked again.

**"Remove all names" can't be undone**, in this tab or in another one of the same plan: a mark in the store tells the others that guests were taken away for good, and the planner lets go of its steps back.

**What is known to remain:**

- Whoever sees only taken seats sees them as they were when the plan was opened.
- Where one person takes a guest out while two others each change that same guest, both versions stand and the name shows twice. Nobody is lost by it.
- One guest typed on two devices is one guest only while the two have no other guest in common. Once they have, a name that each adds is two guests, because two people can share a name, and it shows twice.
- On a device that takes nothing more, a page goes on in its tab and nothing can be noted. Somebody who was sent from that tab and was taken out elsewhere since can go to the plan once more from the older record there.
- An allergy that was written here and isn't saved yet can be dropped where somebody else corrects that guest's name and another guest is erased at that moment. Of two guests of one name, a need can come to stand beside the wrong one.
- "Remove all names" without a connection, and then the sign-out, leaves the names in the plan, and in the bridge's record on that device, until the same person is back there. The page says that they are still with the plan.
- The day in the line is the one of the last load or save, until the plan is read again. Looking at the page again doesn't do that.
- A day that nobody answered for within ten seconds can still arrive after a later one, and then the earlier one stands. The page says the later one until the plan is read again. The window shows which one counts after the next load.
- A 503 or a 400 to the day is told as "nobody can say" and not as a refusal. The plan is read again either way, and the page says what it finds.
- Giving the day twice in a row without a connection says the same sentence twice, and a screen reader doesn't read the second one out.
- After more than twenty saves by others a lost answer can't be judged any more. The guests are then joined as if the save had not been made.
- A tab that read the plan less than three seconds before it takes over the saving goes by what it read. Where the event's day was given in those seconds, its line has the day before until the plan is opened again. The server has the right one.
- A server set back to an earlier day is not followed: the devices keep what they have.

## 8. What changes, and what is asked

### 8.1 On the platform

**Types**, in `packages/types`, which exports every source file it holds (E47): `plan-document` (both forms, limits, digests); `plan-envelope` (load, state, save, codes); `plan-rows` (`documentFromRows` in S1, `projectPlanDocument` and `tableLabel` in S2); the listed texts of 4.6 and the word an erasure leaves; the table setting tokens and dining tables; the room keys against space slugs, with the rooms Studio furnishes; `plan-snapshot` (S3) and its facts (S5); `plan-guests` (S6).

**The bridge**: a new package, built to one module that Studio's pages load before their entry and before anything reads a plan record or the event (A1). It hands Studio the store of 3.6, gives each load's access, held pieces and decisions, and is written against an interface and conformance fixtures for Studio's builder (8.6).

**Routes**, in `packages/api`:

| Route | Slice |
|---|---|
| `GET /plans/:ref`, sign-in optional. The resolver's route takes the shared limiter and answers as before. Every 429 carries its seconds in `details`. | S1 |
| `GET /plans/:id/state` | S2 |
| `GET /plans/:id/history`, `GET /plans/:id/history/:revision` and `POST /plans/:id/history/:revision/bring-back` (6.6) | After the first release |
| `PUT /plans/:id/document`, closed at first, answering 409 `SAVING_NOT_OPEN`, then open as 8.5 says | S2 |
| `POST /plans`: `{ id, venueSlug, spaceSlug, eventId? }`. It makes a document plan with an empty document, at revision 1, and answers with the revision and digest. For an event of the venue's diary the plan goes by the event's name and is linked to it. With a token the plan is owned; without one it is a public preview, and the device sends the claim secret it made in its header. The same request again answers with the same plan; an id that is anyone else's is 409 `PLAN_ID_TAKEN`, and the device makes a new one. The secret has 16 to 256 characters, as today, and without a token the plan's id is the one it gives. Limited as making a plan is today. Refused while the save route is closed, 409 `SAVING_NOT_OPEN`, and for a room Studio does not furnish, 409 `ROOM_NOT_FURNISHED`. It is called only to make a separate plan under a separate scope; the device's existing working copy is not touched until the answer confirms the new plan (A14). | S2 |
| `GET /plans/new`, for anyone: `{ data: { open } }`, true while `POST /plans` and the save route are open | S2 |
| `revision`, `digest`, `removals` and the key on both sends (6.1) | S3 |
| `PUT /plans/:id/guests` and `PUT /plans/:id/guests/day`, closed at first, answering 409 `GUESTS_NOT_OPEN` | S6 |
| `POST /guest-cards/find` and `POST /guest-cards/remove`, for the venue's administrators and managers: a guest who asks (7.9) | S6 |

**The build's note on `POST /plans` (T-926, 24 December 2026).** What the server settles where the table says nothing:

- **A request's own plan** is a document plan under the id it names, in the room it names, not deleted, that is the caller's: their account's, or a public preview whose claim secret they send, signed in or not. It is answered as made whenever it is asked for again, with the save route closed too, and after it was saved on, renamed or sent. The answer is of its making: revision 1, the empty document's digest and the moment it was made. Only `removals` is the plan's as it stands, because an empty copy holds none of the words that were removed. The first save from it then learns where the plan is.
- **`PLAN_ID_TAKEN`** is one answer, in the same words, for everything else under that id: another person's plan, one that was deleted, one kept as rows, one in another room, and a preview that was claimed since, asked for with its old secret. A preview that the nightly sweep removed leaves nothing behind, so the same request makes the plan again, empty.
- **The id of a plan made with nobody signed in is worked out from its secret** (`planIdOfSecret`, `packages/types/src/plan-new-id.ts`): the first sixteen bytes of the SHA-256 of `venviewer.plan-id.v1:` and the secret, as an id of version 8. A preview's id is in every link to it. Without this rule, whoever held the link of a preview that was swept could make a plan of their own at that address, and everybody with the old link would open theirs. The server works the id out again:
  - without a token, any other id is `PLAN_ID_TAKEN`;
  - with a token, an id of version 8 is `PLAN_ID_TAKEN` too, unless the request carries the secret that gives it. So a request that began signed out and never arrived can be sent again as it was after a sign-in, and makes the account's plan;
  - the answer is the same whether a plan ever stood there or not, and it is judged where the id is, last in the order below.
- **The secret is random, of 128 bits at the least**, because whoever has the link can now try guesses at it on their own machine. Today's have 256. It is made for one plan and never used for another, so a device with nobody signed in that is told `PLAN_ID_TAKEN` makes a new secret, and with it the new id.
- **An answer the bridge cannot read says nothing (T-1044).** Only a refusal in the platform's own shape, from 400 to 499, means that no plan was made. An answer cut short, a redirect, somebody else's page, `RETRY` and 429 are asked again under the same id, 429 after the seconds it names. A refusal that follows an asking nobody answered is told as "It is not known whether the new plan was made". A withdrawal is judged by the same rule, and the plan is then read to find out: "not known" stands until then and no longer. What is said of a withdrawal belongs to the one time that the plan had gone, and goes once the plan is theirs again or has gone another time.
- **What the rule leaves.** A preview of today's planner has a random id. Once it is swept, somebody signed in can make a plan of their own under that id. It is an account's plan like any other: its own venue's staff can open it as that person's, and everybody else with the old link is told that there is no such plan, or that it is not theirs.
- **A device that asked with a token asks again with one.** Without it the plan it made reads as taken, and a new id would make a second.
- **"Made" does not say whose the plan is.** A plan begun signed out, whose answer was lost, is still a public preview when the same request comes again with a token: in no account's list, and swept like any preview. The device goes by the load's `access.as`. When that is `maker` it says that the plan is in no account and until when it is kept, and offers to put it in one (8.7). It never does so by itself: until 29 December 2026 this contract had it claim the plan for whoever is signed in, as the older planner does, and on a computer that others use that gives one person's plan to the next who signs in.
- **The order.** The request's own plan; then the switch, so that a closed route gives one answer whatever the room, the id and the secret; then the secret; then the room; then the id. The switch is read again once the new row holds the id, so a request that waited there while the route was closed is refused. Closing it stops no plan whose last reading of it came first: that plan is whole, and closed to saves like any other.
- **The secret.** Without a token, no secret or one that is not of 16 to 256 characters is 400 `VALIDATION_ERROR`. With a token the plan is the account's, and a secret that comes with the request is not kept.
- **`ROOM_NOT_FURNISHED`** also answers for a room or a venue that is not there or is out of use, and for a room of another venue than the one named.
- **The allowance** is sixty an hour. For somebody with no account, `POST /plans` and today's way of making a public preview draw on one count, their address's. For somebody signed in `POST /plans` counts for the person; today's planner makes its preview without their token, so that one counts at the address.
- A new plan is announced to nobody: an open page hears of a plan it has joined, and none can have joined one that was not there.

**A plan for an event of the diary (P-06).** `eventId` names the event, and the bridge never sends it: it is the web application's, for whoever follows an event's link and finds no layout in the room (`EventLinkedPlannerBootstrap.tsx`).

- **It is one step.** The plan, its name and its link to the event are one transaction (`packages/api/src/services/plan-for-event.ts`). There is never a plan that was made for an event and is not linked to it.
- **An event is given one first layout in a room.** The event's row is held from the look at its layouts until the link stands. Of two people who press together one makes the plan, and the other is told `EVENT_HAS_LAYOUT` (409) and opens it. A layout counts as whoever follows the link is offered it: linked, or a variant that is not archived, or the last one kept for a part of the event's day in this room, and not removed. Somebody who links a layout by hand at that same moment is not held up, and neither is a press that goes the older way. The event then has two, and its link shows both.
- **Who may** is whoever may link a layout to that event: the venue's staff, managers and administrators, and the platform's administrators. Anybody else at the venue, and whoever is not signed in, is told `EVENT_NOT_YOURS` (403). To everybody else an event that is there, one that is not, one that was removed and another venue's are one answer, `EVENT_NOT_FOUND` (404).
- **The same request again** is answered with its plan, as above, while the plan is linked to that event. Under the same id for another event it is `PLAN_ID_TAKEN`.
- **The order.** These are asked last, after the id, so that a closed route says nothing of an event.
- **What the plan takes from the event** is the name that a person gave it, or else its occasion ("Wedding"), and no more: neither its day nor its number of guests is written into the plan. The venue's lists call an event that nobody named by its day, and a plan would keep that day when the event moves.
- **The page asks for it only where it can be answered:** in a room that Studio furnishes, while the site says that Studio is open. Where the platform answers `SAVING_NOT_OPEN`, `ROOM_NOT_FURNISHED` or `VALIDATION_ERROR` (an API from before `eventId`), nothing was made, and the same press goes on in the older planner. Nothing of the press is kept on the device. After a lost answer the page says that it cannot know, and the next press asks the platform the same thing again, which finds the plan or makes it. Only a site that says that Studio is closed sends that press the older way, and not one that says nothing.

**The older write routes refuse a document plan**, 409 `PLAN_FORMAT_NEWER`. The test is part of the write, so no write can pass a check made while the plan was still a row plan:

- both batch routes, in the WHERE of the statement that advances the revision;
- creating, changing and deleting one piece, in the read that holds the plan's row to the end of the transaction;
- the plan's own PATCH when it carries `guestCount`, in the WHERE of its UPDATE (E10).

An early answer may stand beside it for speed, and nothing relies on one. The format is named before the lock and the revision, so nobody is offered a choice that cannot work. Their reads are unchanged, from the projection.

**Services**:

- `writePlanDocument`, the one writer of a document plan, an empty new one included. **The build's note (T-926, 24 December 2026).** An empty new one is written by a function of its own beside it, `makeDocumentPlan`. A test lists every writer of the two tables and of a plan's format, and what each may do.
- The verifier of I1. The nightly job prints a count only; the audit log names the plan. It repairs nothing. **The build's note (T-926, 24 December 2026).** It also holds the content digest kept beside a document to the document, names a row plan that has a stored document, and names a plan it could not compare and goes on to the next.
- The note-retention pass and the erasure service advance `configurations.removals` whenever they take words out of any copy of a plan, a row plan's included. The pass also writes the new count to `configurations.notes_removed_at`. It takes the plan's row FOR NO KEY UPDATE at its start, in place of FOR KEY SHARE, so it never strengthens a lock it holds. The erasure service also rewrites `plan_documents.document`, and clips every rewritten text to its bound in the schema, there and in a frozen `plan`, so a rewritten plan still opens. Saving does not open before both have landed. Those files belong to the lanes that own them.
- Snapshot pruning keeps every version a send or an enquiry names (S3). For a send it does, and the database refuses to delete such a version while its plan is there (T-1052, 25 December 2026).

**Readers of the rows that meet stacks from S2 on:**

| Reader | What it needs |
|---|---|
| The seat check at a phase freeze, and the seated capacity in the room's timeline | A stacked chair (a row with `stackBaseId`, or a base that has members) is stock and not a seat. The answer is the same for every layout frozen before S2. A new validator version would refuse every earlier proof until stored proofs are read at their own version, so the way it lands is agreed with that file's owner, and it lands before saving opens. **The build's note (T-926, 23 December 2026).** Both counted every chair (E19); the timeline was not named here before. Both now leave out a piece whose `stackBaseId` names another piece of the same layout, and the piece it names; a `stackBaseId` that names no other piece of the layout makes no stack. Stacked platforms are a raised stage in use and not stock; the seats are counted from chairs and tables, so a stage changes them neither way. In the same release the check's two rules of geometry measure a slanted piece as it stands, no longer as its mirror image (T-1027). All three rules are version 2 and the validator stays at 0.1.0, so no earlier proof is refused for it: a layout's proof is made again once, at its next freeze. A freeze keeps the number of the plan's version beside the layout (6.8), outside what its proof is made of. |
| The sheet's rows and drawn plan (E27) | One line and one footprint for a stack, with its height, in place of ten loose chairs on one spot. Asked of goal 23. |
| Stock and the pick list | Nothing. Ten is right. |
| A proposal's drawing (800 pieces), guest-flow replay (500 obstacles), a sheet row's labels (500) (E26) | To hold 1,000, or to say what they leave out. Asked of their owners before S5. |

**Tables and migrations**, all additive:

| Slice | Migration |
|---|---|
| S1 | none |
| S2, first release | `plan_documents` (`configuration_id` as key, `schema`, `document`, `content_digest`, `updated_at`, `updated_by`); `plan_document_saves` (`configuration_id` and `save_id` as key, `revision`, `notes_in_id` for step 4 of 4.3, `saved_at`; rows older than 30 days are deleted nightly); `configurations.plan_format`, not null, default 1, with a check that admits only 1; `configurations.removals` and `configurations.notes_removed_at`, both not null, default 1, kept from this release for every plan; `plan_document` among the sources a history entry may name, the check replaced in place, as an earlier migration did; the row guard of 8.5 (E17) |
| S2, second release | the check on `plan_format` admits 2; `plan_document_saves.stands_for`, what was stored under a save's id (4.3, the build's note on step 4), never answered and deleted with its row; `plan_save_switches`, the one row of 8.5's switches |
| S3 | `plan_sends`, the record of keyed sends: the version that went, the plan's revision, the account that sent it, by its id, and when; `plan_save_switches.send_route`, the switch that opens sending, closed from the start (8.5) |
| S6 | the tables of 7.2, and `plan_save_switches.guests_route`, the switch that opens them, closed from the start (7.9) |
| S9 | none for the schema (8.5) |

Every table that points at a plan has ON DELETE CASCADE and is listed as the plan's own piece in the sweep's key test (E15).

**Settings**: Studio's pages are served from the web application's origin, where the sign-in and the claim secrets are, or from one the API's allowed-origins list names, with every asset at the relative path it has today, subject to the hosting rights check. On a bridged plan the bundled 2D editor is reachable by no link or direct entry until S8 (A8).

### 8.2 Asked of Studio's builder

Each is a seam, not a design, built by Studio's builder against the interface of 8.6 and checked by the conformance fixtures. The platform relies on one only from the build Studio's builder names as carrying it. "Agreed" is the day Studio's builder agreed the ask, not the day it was built.

| # | Slice | Ask | Agreed |
|---|---|---|---|
| A1 | S1 | **A start gate.** The 3D page and the 2D page load one boot module first. It stands in front of both entries, and in front of the arrival module's read of the event. When a bridge is present it waits for the plan, then imports the entry. If the bridge reports a failure, Studio shows its reason and starts on nothing else. Today the entry reads the event record at once (E38). | 20 December 2026; widened 21 December |
| A2 | S1 | **One door for plan records**: the store of 3.6. | 20 December 2026; widened 21 December |
| A3 | S1 | **No sample data in a bridged plan.** The bridge always places a record, so the sample is never reached; a switch makes that certain. | 20 December 2026 |
| A4 | S1 | **Drawn as stored.** On a bridged plan no read, preview or restore applies the former-theatre correction; it is an action an editor takes. | 20 December 2026; widened 21 December |
| A5 | S2 | **One logical change is one transaction of the store**, which is its own notice to the bridge; Studio tells the bridge nothing more. And one busy signal, true during a gesture, a piece in hand, an open form, a preview, an undo, staging, an upload or a pending write, so that a reload never lands in the middle of one. | 21 December 2026 |
| A6 | S2 | **Words from the bridge's status**, wherever Studio says where work is kept. | 21 December 2026 |
| A7 | S2 | **View only**: every control that writes a plan record is withheld or disabled, with one plain line saying why: Lay out, Replace draft, Tidy rows, guest cards, settings, the walk tools, scheduling and undo among them. The store refuses a write while the plan is view only, and the server refuses the save. | 20 December 2026; widened 21 December |
| A8 | S2 | **The 2D editor is not offered on a bridged plan**, by no link or direct entry, until it is built from source (E39), and "Reset demo" never is. | 20 December 2026; widened 21 December |
| A9 | S2 | **Two stack cases.** A replacement keeps a previewed stack whole, and "Restore previous layout" notices a change to a stack. | 20 December 2026 |
| A10 | S2 | **One piece must not hide a plan.** `decode` says which piece it refused and why, reads a stored centre within 10.571 by 5.296 m without widening placement, and never yields a partial layout. Every path that adds a piece refuses past 1,000, stack members counted. | 21 December 2026 |
| A11 | S2 | **A replacement says first**, in counts only, when it removes pieces or stack members that carry a note, a label or a held note, or seats that hold cards or assigned guests. It never removes a held piece (A22). | 21 December 2026 |
| A12 | before S3 | **The motion choice and the furniture toggle** leave the event record. | 21 December 2026 |
| A13 | S3 | **A key for each activity**, a UUID that `cleanPlan`, adding, reordering, undo, presets and merging all keep, through a move to another room too. Studio's own record may hold an activity without one; the document may not: a brief is placed or stored only when every activity has a key, never by its place in the list. **And room for the notes that come to the event's own when an activity goes** (1.7): on a plan the form takes 4,000 characters of `notes`, and `cleanPlan` cuts none that stand there already, where both stop at 500 today. No plan with an event is saved before Studio has both. | 21 December 2026 |
| A14 | S3 | **"New event"** asks the bridge for a new plan under a new scope. The current event's records are left as they are until the server has confirmed the new plan. | 21 December 2026 |
| A15 | S4 | **Table sets for a plan that has none**, which the chair count change needs (E35). Studio derives them, the table first, by the nearest-seat rule `decode` uses, with a check for an ambiguous chair before any edit. The bridge never writes table sets it was not given. | 21 December 2026 |
| A16 | S6 | **A place without a name**: a taken seat is shown and protected without its name, and cards without a seat are not dropped. | 21 December 2026 |
| A17 | S6 | **True words about names**, and a way to draw the room with no guest's words in it for a picture, put back afterwards even on failure (4.7). | 21 December 2026 |
| A18 | S5 | **Clockwise seat order**: `seatOrder` is shown to agree with `resolveSeats`, yaw and odd counts included, and one of the two is kept. | 21 December 2026 |
| A19 | S8 | **The 2D editor from source**: plain UUIDs, the store, and a page that can reach the API. No source exists today: the editor is made by patching a pinned bundle with Studio's modules (E39). | not yet |
| A20 | later | **A newer version without a reload.** | not yet |
| A21 | S1 | **The miniature and the invitation draw the accepted layout**, chairs and stack members included; an empty, refused or failed room never reaches a sample. | 21 December 2026 |
| A22 | S2 | **Held pieces stay in the render model**: counted by A11 without their words, protected from removal and replacement, and never copied to a new id. | 21 December 2026 |

Not asked, beyond what the asks above name: any other change to rendering, camera, motion, geometry, seating logic, undo or presentation.

### 8.3 Where Studio's own code replaces a copy

Studio's package is imported unchanged, so these are used as they are. Each loads outside a browser and touches no storage, page or network as it loads (RUN).

| Studio's function | Used for |
|---|---|
| `decode`, `catalogue` (`plan-link.js`) | Testing each piece and record before placing it (3.9); seats and dining tables in the facts (6.4); T5; the constants of 1.9 |
| `settingTokens`, `optionsFor` (`tableService.js`) | A table's service in the facts; the constants of 1.9 |
| `cleanPlan`, `uniqueStops` (`deskPlan.js`) | Checking a brief before it is placed; filling `stops` |
| `snapshotFrom` (`plan-link.js`), `generateRoom` (`roomPlans.js`) | Making fixtures |

Clockwise seat order is exported as `seatOrder` (`chairLayout.js`); the facts use it once a test shows it agrees with `resolveSeats` (A18). `packages/types` imports nothing from Studio; the bridge and the API do.

### 8.4 The slices

| Slice | What lands | What a person sees |
|---|---|---|
| S1, reading | Types: the document, the envelope, `documentFromRows`, the digest. `GET /plans/:ref`. The bridge's reading half. Fixtures. No table, no migration, no write route. The load is proven in CI on PostgreSQL for every class of plan and reader in 3.2 and 3.3, a plan released by a departed account included, and with a save landing in the middle of a load; and on the deployed API, read only, with three identities. | Nobody outside the team sees a bridged Studio yet. |
| S2, saving | The first and second releases of 8.5, then adoption. `POST /plans`, `GET /plans/new` and "Keep it as a new plan". A5 to A11, A22. | The four states. |
| S3, the send | A signed-in owner's or the venue's send for a review, with a frozen version that holds its document. The platform's half ships closed (6.1, the build's note), and the bridge's half gives no button while it is. Studio's button comes after them, and then the switch is opened. A14. | Send. The plan is look only while the venue has it. |
| S3, the enquiry | The send of a public preview with an enquiry, and putting a plan of nobody's in an account (8.7). | Send without an account. |
| S3, the brief | Event, schedule and guest flow in the plan's document. The privacy page says that an event's name, date and schedule are kept with its plan, before they are. A12, A13. | The event travels with its plan. |
| S4, S5, the venue and the sheet | Facts, and the version that was sent or approved among the earlier ones (6.6). A15, A18. | The same plan in the same room for staff; what was approved for the hallkeeper. |
| S6, names | Section 7. A16, A17. | Cards follow the owner to another device. |
| S8, the 2D editor from source | A19; A8 falls away. | One editor, two views. |
| S9, cut-over | 8.5, step 6. | Every stored plan opens in Studio. |

### 8.5 The order of release, and the guard on opening

A deploy migrates inside the new image before traffic switches, and the earlier container serves until the new one is ready. An image whose list of migrations is shorter than the database's is refused (E16).

**The guard on opening.** No write opens (the save route, `POST /plans`, adoption for named plans or for all) until Studio's builder has agreed the revised sections and these stand on the build it names as current: A1 to A11, A21 and A22; stacks compared by ordered member ids under each base; the 1,000 counted on every path that adds a piece; table memberships carried or refused, never dropped; and a difference between an older plan's table numbers and Studio's detected before display or guest matching.

1. **S1.** The load derives a document from any plan's rows. Nothing stored changes.
2. **S2, first release.** Its migration and the refusals of 8.1, in one commit, with the save route and `POST /plans` closed. With it come the erasure and retention changes, which need its columns and its table, the verifier and the inventory test. The count of removals starts here, on every plan. No document plan can exist: the database admits no `plan_format` but 1.
3. **S2, second release.** A migration that admits 2, in the commit that opens the save route and `POST /plans`, after the first release is confirmed serving. Adoption stays closed (step 4). From then on three locks hold, so that no image that can be deployed writes a document plan's rows by an older path:
   - the deploy refuses an image without this migration, and every image with it has the refusals, which came before it;
   - a guard in the database (E17) refuses any insert, change or deletion of a document plan's rows, unless the transaction has declared itself as one of three: the document writer, the note-retention pass or the erasure service. The last two change in the first release anyway, to advance `removals`. A plan's own deletion takes its rows with it and passes. A test on PostgreSQL shows each;
   - the deploy-flow document gains a standing rule: never roll the API back past this release, by the provider's own rollback or otherwise.
   **The build's note (T-926, 24 December 2026).** This release comes in parts. Its migration and the writer ship with the save route closed, and what opens the route is a row in the database and no deploy: `plan_save_switches`, turned by an operator (`packages/api/src/scripts/set-plan-switches.ts`), read in the transaction that acts on it, and closed when the row is missing or the table cannot be read. The writer that ships first saves a plan that is already a document plan, and none can exist yet. `POST /plans` comes in a release of its own after it, closed by the same switch: from then on opening the route lets plans be made in Studio and saved. Adoption comes after that (the note under step 4); until then it reads as closed whatever the row holds, so no row plan can become a document plan. The operator's command opens the route only on a database whose tables have the triggers this version's migrations put there, no other, and each of them running. Without the row guard the second lock is not there. And a trigger nobody here knows can pass over a write without a word: each save of that plan is then answered 500, rightly, since nothing was stored, and a device sends it again without end.
4. **Adoption** happens at a row plan's first accepted save through the bridge, in that save's transaction. After it only Studio can change the plan, and anyone who may change the plan can cause it, so it has a switch of its own, apart from the route's, with three positions: closed; open for plans named in the setting, which is how the team tries it; open.
   - It opens to all only when the bridged planner is what everyone who can open a plan in a furnished room is given, and the guard on opening above holds.
   - Until then a save of any other row plan is refused, 409 `SAVING_NOT_OPEN`, and the plan stays as it is, for the older planner to change.
   - A plan in a room Studio does not furnish is never adopted, whatever the switch says: 409 `ROOM_NOT_FURNISHED`. The older planner is the only one that opens it.
   - No public preview is adopted, whoever saves it (4.3, step 5). It is put in an account first: in Studio by a press (8.7), in the older planner as somebody opens it signed in. Left in none, the nightly sweep takes it, and the page says when.
   - A plan made in Studio needs no adoption: it is a document plan from the start, and no older planner holds work in it. The save route's own switch decides whether it can be made and saved, whatever this one says.
   - Both are judged again under the plan's lock. A plan nobody edits in Studio stays a row plan. There is no way back for a plan except by hand, from its adoption entry.
   **The build's note (T-926, 25 December 2026).** Adoption is built, and ships closed. Its position and its list of plans are in the row of `plan_save_switches`, read in the transaction that acts on them; a word this version does not know is closed, and a list counts only beside `named`. The operator's command closes it or opens it to plans named by their ids, which are the whole list each time, and refuses an id under which no plan stands and one of a visitor's plan (4.3, step 5). It refuses to open it while sending is closed: the older submit refuses a document plan, so its venue would never get one that was taken over. Naming a plan opens a write as opening to all does, so the guard above holds for it too: until every condition of the guard stands, the plans named are the team's own test plans. The command does not open adoption to every plan, whoever asks: the numbers people saw on an older plan's tables are not settled (10), and meanwhile a plan is not adopted when a save that changes nothing would change a name in it (4.3, step 5). An older planner that has the plan open is told of the new version when the save is stored, as of any other, and reads the plan as it is then; what it had not saved is refused with the sentence of 4.5. A plan adopted while it was named stays a document plan when its name is taken off the list.
5. **Backing out.** Before step 4 no row plan has changed; document plans made since step 3 exist and stay document plans. There are three switches, and they do different things. Closing sending is below. Closing adoption stops new adoptions; every document plan goes on being saved in Studio, and new ones can be made there. Closing the save route, or taking the bridged planner away, leaves every document plan look only in both planners, for everyone, with unsent work kept where the bridge last read it back and no new plan to keep it as, until it opens again. So adoption is closed first, and the route only for a fault in the writer itself.
   **The build's note on sending (T-1052, 25 December 2026).** The third switch is `plan_save_switches.send_route`, turned by the same command (`--send`), read in the transaction of the load and of the send, and closed when the row is missing or the table cannot be read. Saving and sending are two acts: with saving closed and sending open, a plan still goes to the venue as it was last saved. With sending closed, `can.send` is null and a send is 409 `SENDING_NOT_OPEN`; the plan stays saved, what the venue has can still be reviewed, approved and taken back, and an answer that was lost is still given. Sending is opened only once `/plan/<id>` leads a document plan to Studio, since the venue's emails lead there and the older planner cannot make the change they ask for. **From the first time it is opened the API is never rolled back past the release that brought it**, by the provider's own rollback or otherwise, and closing the switch first does not make that safe: an earlier API reads no such switch, and its submit passes over the revision, the digest and the key that a page sends, and sends the plan as it stands then.
6. **Cut-over, S9.** For each remaining row plan, on a copy of production first: derive its document, store it (an opaque group id only as section 10 allows), set the format. **No row is rewritten**, so a frozen phase's evidence still matches, the plan's "last changed" does not move and no keeping period starts again (E13, E19). The verifier treats three differences as equal until the plan's next save: the numbers of an unchanged order, a null `clothed`, and a table whose row wears no number or an earlier one. A plan that Studio's own `decode` refuses whole, a scale of 0 included, is not converted. Equal projections do not prove that Studio draws the plan as it stood, so each converted plan is also run through `decode`. A plan that differs in anything else, or whose room Studio does not furnish (ruling 6), is listed and left as a row plan for a person to look at. The older write routes are retired when the list is empty.

A data migration that changes pieces is a writer like any other: it changes the documents in the same file, or the guard refuses it.

### 8.6 The bridge's surface towards Studio

This is draft 1's surface. It does not yet carry the held pieces and decisions that 8.1 says the bridge gives; the interface that replaces it is still to be agreed with Studio's builder (10).

```
open({ ref })      -> { scope, store, access, limits, choice?, failure? }   // before Studio starts
committed(kind)                                                              // the store to the bridge, once a transaction, A5
status             // observable: { state, cause, words, detail, asks, since, keptOn, deviceOnly, actions }
choose(action)     // "mine" | "theirs" | "restore" | "open-device-draft" | "keep-as-new-plan" | "words-stay" | "words-go" | "bring-along" | "to-account" | ...
flush()            -> outcome                                                // before leaving; a send saves first by itself
sending            // observable: { button, isThere, form, answer }; open(questions), keep(ask), send({ name, ask, trap }), putRight(), close()
sharing            // observable: { button, sheet }; open(), make(), stop(id), close()
onRestart(callback)                                                          // once this page is over, never where the person may still stay on it
```

`open({ comesBack })` calls that function at once where the address leads to a plan that was there before, so that Studio can fetch what the plan's page will show while the platform is asked. It is not called for `new`, nor for `last` where nothing was laid out in any plan that was begun in this browser: those open at an empty desk.

`reader` is asked for afresh each time and says who reads the plan now: once a visitor's plan is in an account they are its owner, without a reload.

`open` also takes the two words of 3.11 in the place of a plan. Its answer then has the plan, whose id is in `about.id`, or one of two kinds more: `not-begun`, with a reason in `code`, and `begun-before`, whose code is `not-found` where only this device still has that plan. Both have their words and their actions like every other answer without a plan, so a page that draws those needs nothing new.

`sending` stands in place of draft 1's `send(kind, input)` (T-1052, 25 December 2026). The bridge gives the button's words, or null when there is no button, and the form as it stands: its title, its lines, the plan's name to look over, what is under way and what can be pressed. It gives no button while the load says that `can.send` is null, and none beside an open form that says that the plan goes. Studio draws them, writes no words of its own there and never names the way a plan is sent.

Before the press the form says whether the event's date goes, because that is what a venue asks for first, and what else of the event goes with it: the number of guests, the running order, the question about exclusive hire. Where no date is given it says so, and where one can be added. Somebody who is not shown the event is told nothing of it: for them the form says only that event details saved with the plan go too. It names what stays on this device by the standing lines of 5.3. A plan that nobody has named is offered the name of its event.

**As it is built (T-1052, 26 December 2026).** `sending` has `get()` and `subscribe(listener)` like the status, and what they give is

```
{ button: string | null,
  isThere: boolean,                                              // the venue has what is on the screen already
  form: null | {
    title:      string,
    lines:      string[],                                        // each a sentence of its own
    first:      null | "stopped" | "news",                       // the first of them says why nothing went ("stopped"), or what became of it, which is no fault ("news")
    name:       null | { label, value, maxLength, problem: string | null },
    ask:        null | { field, label, value, maxLength,          // what somebody with no account is asked, in this order
                         isNeeded, problem: string | null }[],
    working:    string | null,                                   // what is under way
    sendWords:  string | null,                                   // the button that sends; null when nothing can be sent
    sendsNow:   boolean,                                         // that press sends the plan as it stands now
    putRight:   string | null,                                   // the way back to the fields, once it has gone
    closeWords: string,
    actions:    { id, label }[] },                               // "sign-in" or "reload", for choose()
  answer: null | {                                               // while the venue asks for changes, or has turned the plan down or approved it
    words:      string,                                          // who asked for what, and when
    approved:   boolean,                                         // nothing is asked of anybody
    note:       string | null,                                   // what the venue wrote, as it wrote it
    missing:    string | null } }                                // said in its place while it has not been read here
```

- `answer` stands at the plan's line, whether the form is open or not, from the first moment the page knows of it and again after every reload, until the plan is sent once more or taken back. `note` is text and nothing else: up to 2,000 characters, with its line breaks. A small screen may show its first lines and a way to the rest; no part of it is left out.

- Where `isThere` is true the button says "Send it again" and is drawn as a quiet one: it is there for whoever wants it, and asks nobody to press it. It is so only for a plan that goes with an enquiry. One that goes for review has no button while it is with the venue.

- `open()` opens the form, `send({ name })` is the press, `close()` puts the form away and stops nothing. A form closed while a send is under way comes back by itself when there is something to say of it, and by the button until then.
- **Where the load says `"enquiry"`,** the same button and the same form send the plan with an enquiry (6.1), and Studio is not told that it is another way. `ask` then has the fields, "message" being the one with more than a line, and `name` is null. `open(questions)` takes the questions for the venue as they stand, and `""` where there are none: they begin the message. `keep({ email, name, phone, message })` is called at every change of a field, `send({ ask, trap })` at the press, with the fields once more and with what stands in the one beside them that nobody is shown, as in every public form of the platform. Studio itself keeps none of it. Where `sendsNow` is false the button asks what became of a version that has gone, so Studio says nothing beside it of the plan on the screen, such as its seats or a table before a door. `putRight` stands beside the line with the address, as a quiet button, and `putRight()` is its press.
- `name.value` is what stands in the field: the plan's own name as the load gives it, or what the person had typed. Studio gives back what stands there at the press, and the bridge sends it only where it is another name.
- `send` is no action of `choose`. `withdraw` is one, a new id: "Withdraw it to change it", and beside a plan of the venue's own, for its people, "Withdraw it from review". Beside a client's plan its people are given `reply` instead, "Reply to this plan": it leaves for the page of the office where a plan is approved, sent back or turned down (`/dashboard?view=reviews&config=<plan>`). They have to answer the client, and it is not theirs to take back; the sentences beside it say so too. Where the plan is the venue's own both are there. Whoever may withdraw may answer, so `about.canWithdraw` decides (`core/protocol/offered.ts`).
- From the moment the plan is with the venue the status is View only, by its `readOnly`, for everybody whom the review holds (`can.changeUnderReview`, 3.4): the planner, and the venue's managers and staff. Only the venue's own admin and the platform's go on changing it. Whom it holds is told so in the form before they press. Whom it does not hold reads it beside "Saved" for as long as the plan is under review, approved or archived (`OVER_THE_LOCK`): that only an administrator can change it now, and that their changes are not in the version being reviewed, or on the setup sheet, since both are of the version that was sent.

`sharing` has `get()` and `subscribe(listener)` too, and gives

```
{ button: string | null,                                         // "Share"; null for whoever may not
  sheet: null | {
    title:      string,
    lines:      string[],                                        // what whoever has a link sees, and how long it works
    links:      null | { id, address: string | null, words,
                       copyWords: string | null,                 // right over the button that copies it; null without an address
                       stopWords: string | null, stopAsks }[],
    working:    string | null,                                   // what is under way
    news:       string | null,                                   // what the last press came to: to be heard as well as seen
    problem:    string | null,                                   // why it came to nothing, or why nobody can say
    makeWords:  string | null,
    againWords: string | null,                                   // on a button that calls open() once more
    closeWords: string,
    actions:    { id, label }[] } }                              // "sign-in", for choose()
```

- `address` is whole, to be copied or handed to the phone's own way of sharing. Studio writes it down nowhere. It is null for a link that another page made.
- `stop(id)` is called after `stopAsks` was answered with yes: a link that is stopped never works again.
- `make()` twice while one is under way makes one.

### 8.7 A plan in no account

A plan made with nobody signed in belongs to nobody, and the nightly clean-up removes it some days after its last save. "Saved" beside such a plan is true, and it is not all of the truth.

- **The page says so.** Beside Saved, Saving and View only stands "Not in an account: kept until Friday 14:05.": the moment of the last save and `plan.removedAfterHours` (3.4). Every save moves it. It is said to everybody who has the plan open, also by its link. Where something keeps the plan, such as a link that works or an enquiry it was sent with, whoever may put it in an account is told "Not in an account." and no day, for what keeps it may end. Once that moment has gone by on a page left open, it says "Not in an account: it can be removed at any time."
- **In the browser that made it, it can be put in an account**, by the action `to-account`: "Save to your account", and with nobody signed in "Save to an account", which asks them to sign in first. It is offered while `can.claim` is true, the page has a connection and no reload waits. With somebody signed in the page names them beside it: "You are signed in as Anna Reid.", by their address where the account has no name. It is a press and never anything else: neither a sign-in nor an opening puts a plan in an account. The older planner does it for whoever signs in, and on a computer that others use that can give one person's plan to the next, for good.
- **The press before the sign-in stands for the sign-in after it, and for nobody else's**: in the same tab, at the same plan, once, and for fifteen minutes. Where the sign-in had only ended, it stands for the person who was signed in and for no other. Going back to the page gives it up, and so does a minute there without the sign-in having come. Whoever comes back with nobody signed in is offered it again. While the library has not said who is here, the press lies in the tab for a minute at most and is carried out only for a page that somebody looks at; once somebody is named it is theirs alone, and it stays in the tab until it has been carried out or is over, so that a page loaded again goes on with it.
- **What stays open, and is accepted:** the sign-in page sends whoever is signed in already straight back. So somebody else who signs in at that very tab, or elsewhere in that browser before the tab is looked at again, within the fifteen minutes, is given the plan.
- **Where somebody has signed in meanwhile in another tab**, the sign-in page would send them straight back, and the plan would go to an account that nobody at this page has seen named. So the page is loaded again as theirs, and asks.
- **It waits for a save that is on its way**, and goes once that has landed, so nothing of the plan stays behind in nobody's name. When the save comes to nothing the press is over: it is not carried out later. No press waits on its page for longer than a minute, by the time of day, whatever it waits for, and none outlives the page being left: a page that the browser had put away and brings back hours later carries nothing out for whoever sits there then.
- **What it asks is `POST /configurations/:id/claim`** with the person's token and, in the body alone, this browser's secret for the plan. That route is not idempotent: asked again after a lost answer it says `ALREADY_CLAIMED`, which does not say whose the plan is. So after every answer, and after none, the plan is read, and the load settles it. Only a 200 that names this very plan is a yes.
- **The page says how it ended**: "This plan is in your account now.", "The plan was not saved to your account.", "The venue is working with this plan, so it was not saved to your account.", or, until the plan has been read, "It is not known yet whether the plan is in your account." The venue's work stands as the reason only until the plan is read as one that can be put in an account again, and "in your account now" goes when the plan is no longer given to them. A press handed to another tab that cannot take it, because a reload waits there, is said not to have been carried out. It says that a plan is in their account only by the word of the claim's own answer or of a load that names them its owner. Somebody else at this computer may have it by then: they are told that they can no longer change it.
- **Nobody's copy of it does not open here any more with nobody signed in.** The device marks it once the plan is in an account, by the claim or by any load that says so: whoever opens the address signed out reads "We can’t find this plan" and "If it is saved to an account, sign in to open it.", with the sign-in as the one way on, and is shown nothing of it. The copy itself is not deleted, and unsent work in it is still offered. A list of guests that was typed there with nobody signed in is never sent (row 60): once the plan is in somebody else's account, it stays on the device and can no longer be reached from this plan.
- The page stays as it is, undo included. Of several tabs the one that sends for the plan asks, once, whichever was pressed; one that is asleep and does not take the press over within three seconds is passed by. When that one is left before it has said how it ended, the next reads the plan for itself. The tab it was pressed in keeps the press until it hears how it ended, from the other tab or from the plan's record: where the browser puts the other one to sleep after it has asked, and this one sends next, it asks again, and the load after it settles what the first question did. Where the other one sleeps with its lock in its hand, the press is over after its minute, the page says that it is not known yet, and the next answer to the minute's question says how it ended.
- An older platform says neither until when a plan stays nor whether it can be put in an account in its answer to the minute's question. The page then goes by the last load, and asks for no other.
- Work of nobody's that the platform does not have stays where it is, and is offered as before (row 60).

## 9. The failure matrix

A row's number is its name: a row added later takes the next free number and stands with its kind. S1 proves rows 1 to 14, 96 and 99 as far as reading goes. S2 is tested against the whole table and S6 against rows 80 to 90 and 97, with a planted fault for each mechanism: a dropped answer, a doubled request, a cut body, a full store, a cleared store, a second tab, a moved revision, a lock or a claim between check and write. "State" is what the person sees when it has run its course.

**Opening**

| # | Scenario | What happens | State |
|---|---|---|---|
| 1 | An empty plan opens | An empty record and the sample-list marker are placed and read back first. No sample table, no sample guest. | Saved |
| 2 | The load fails, nothing on the device | Studio is not started. A plain reason, with Try again. Where nobody could check the sign-in, "Open without signing in" stands beside it (3.1). | Opening failed |
| 3 | Reopened with no network, with a device copy | The work is there, a signed-in person's too: a sign-in library that cannot answer has not said that they are signed out. | Offline: kept on this device. "Not checked against Venviewer since 14:05." |
| 4 | The wrong person, or nobody signed in, at each class of plan | 403 or 404 by 3.2. No part of the plan is returned. A request with no token is never told that the plan is gone. | Opening failed, with the right next step: for nobody signed in, "sign in to open it"; for somebody signed in, "Go to your home page" |
| 5 | A plan with no owner that is not a public preview, opened by anyone but the venue's floor or a platform administrator | The same 403 or 404. Holding its id or code opens nothing. | Opening failed |
| 6 | A token is sent and is not valid, or is valid and the sign-in is refused: no email address, one not verified, or no account here | For a 401 a fresh one is asked for once. Nothing is said about the plan. | "Sign in" or "Open without signing in", for each of the four |
| 7 | The API does not have the route yet, or no longer | The 404's code is not `PLAN_NOT_FOUND`, so the plan is not called gone. Retried. | Opening failed, or Offline with a device copy |
| 8 | A row plan is opened, nothing is changed, the page is closed | Only reads are sent. It stays a row plan. | Saved |
| 9 | Opened by its code in the browser that made it | The secret is presented, with a second request by id for a plan made before the bridge. | Saved, with its notes |
| 10 | The plan holds a piece the room cannot show | Held aside, and kept on the server. | View only, with the count |
| 11 | A plan in a room Studio does not furnish | Opens in the older planner. A save sent for it all the same is refused, and the plan is not adopted. | n/a |
| 12 | The document is a newer schema than the bridge knows | Nothing is sent. | View only: "Reload to continue" |
| 13 | Studio would draw the plan differently from what is stored | Studio applies no correction on reading a bridged plan (A4). Where the plan can be edited, the correction is offered as an edit. | Saved, or View only by 3.4 |
| 14 | Studio's own draft from before the bridge is on the device | Untouched. Offered as a choice. | Opening, with a choice |
| 15 | The older planner left a draft of this plan on this device | Untouched, and said. The first change to a row plan asks first. | Saved, with one line |
| 16 | A room record with counter 1 appears while the plan is open | Never sent. Nothing is seeded; the plan is loaded again. | Saved |
| 94 | A row plan is opened in Studio while adoption is closed to it | To look at. A save sent all the same is refused, and the older planner can still change the plan. | View only |
| 96 | A save lands in the middle of a load, on a row plan and on a document plan | The load is the version before it or the version after it, never one's revision with the other's pieces. | Saved, or Changed elsewhere for a true reason |

**The device copy**

| # | Scenario | What happens | State |
|---|---|---|---|
| 17 | Unsent changes, the server unchanged | The work opens and is sent. | "Restored changes from Tuesday 14:05 on this device." Saving, then Saved |
| 18 | Unsent changes, the server newer | The work is shown, not overwritten. | Changed elsewhere, before any edit |
| 19 | Unsent changes the server already holds | The same digest. The revision is adopted. | Saved |
| 20 | Nothing unsent, the server newer | The server's copy replaces it. This device's own last save is set aside first. | Saved, with one line |
| 21 | The tab dies between Studio's write and the bridge's bookkeeping, or during a save | Found at the next opening, by digest or by the save still unanswered (4.4). Sent, or settled. | As row 17 |
| 22 | Site data is cleared while the planner is open | The bridge's own record is missing, so nothing is sent from a guess, and nothing is said about what the device keeps. The page asks once a minute what became of the plan. | Not saved, why, and Reload |
| 23 | Site data is cleared while the planner is closed, with unsent work | **The unsent changes are lost.** Made rare by sending within seconds and asking the browser to keep this site's storage. | The last saved plan. The person had been told the changes were on that device. |
| 24 | The device cannot keep work | Editing goes on. Saves go from memory while there is a connection. | The same state, "kept in this tab". Leaving asks first, and whoever answers that they stay goes on: the page and its store are as they were. What is never sent, such as the guest list, is in the tab alone from its next change on. Its line then says so, "Guest names stay in this tab", and leaving asks first although the plan is Saved. |
| 25 | A page comes back from the back-forward cache | Compared on `pageshow`, and reloaded if the plan has moved. | The current plan |
| 26 | The device's clock is wrong | No decision about saving uses it. Order is by revision. | A wrong time in a line of text |

**Saving**

| # | Scenario | What happens | State |
|---|---|---|---|
| 27 | The answer is lost, no further change | Replay. One revision, not two. | Saving, then Saved |
| 28 | The answer is lost, then more changes, with the page open or closed and opened again | Open: the same request is repeated until it is answered, then the changes are sent. Opened again: the server's digest, or the conflict, says that the earlier save landed and is current. Sent on top of it. | Saved, with no choice shown |
| 29 | The answer is lost, more changes, and another person saved | A real clash. | Changed elsewhere |
| 30 | The answer is lost, no change, and another person saved | The newer version is brought in. | Saved, with one line |
| 31 | One save is sent twice at once | One lands. The other is answered as a replay. | Saved |
| 91 | The answer is lost, the change is undone, and the page is closed | The copy equals its base and still holds unsent work, because a save is unanswered. If that save landed, the undo is saved on top of it. If it did not, the copy is sent against the same revision, so that it no longer can. The undone change does not come back. | Saving, then Saved, with no choice shown |
| 32 | The connection drops mid-work and returns | Every change made offline is in the next save, with no new sign-in. | Offline: kept on this device, then Saved |
| 99 | A signed-in person's connection is away for longer than a token lasts, at opening or mid-work | No token comes, and the library does not say that they are signed out. Nothing goes as a stranger's. It is tried again with the waits of 4.5, and at once when the connection returns. | Offline: kept on this device, then Saved. Never "Your sign-in has ended" |
| 33 | The server is slow or failing | Retried with the same save id. One revision. | Saving for up to ten seconds, then Offline |
| 34 | Too many requests, or the address's allowance is spent, by a maker or a `link` reader, signed in or not | Sent after the seconds the answer names in its body. What a refused save costs is in 4.3, step 6. | Saving, then "Saving is paused for a moment" |
| 35 | A database deadlock | 409 `RETRY`. The same request again. | Saved |
| 36 | The request is altered on the way | The digest is checked on arrival. Refused whole, and sent once more. | Saving, then Saved or Not saved |
| 37 | Over 1,000 pieces, or over the request limit | Not sent. No partial save. | Not saved, with the two numbers |
| 38 | 501 to 1,000 pieces | Saved. | Saved |
| 39 | A value the schema does not admit, such as a null character in a label | Refused on the device with its path, not retried for ever. | Not saved: kept on this device |
| 40 | A piece's id is another plan's row | Nothing stored. The id is renewed in every record before the next start. | Not saved, "Try again" |
| 41 | Studio writes a field the contract does not name | Not sent. The path is reported. | Not saved: kept on this device |
| 42 | A piece is outside the room as the platform has it | Saves once moved. | Not saved, with the number of pieces |
| 43 | A catalogue id the server lacks | Kept and reported. | Not saved |
| 44 | A working record is missing or unreadable when a save is due | A fault, not an edit. Never sent as an empty plan. Until the reload no line says what else this device keeps: the page cannot vouch for it. | Not saved, with Reload |
| 45 | A chair is added at a table | Studio's three records are read after the quiet interval. One save. | Saved |
| 46 | A stack of ten is saved, reopened on another device, split and saved | Ten pieces, their ids, their order, every digit of their positions. | Saved |
| 47 | A replacement or a restore would drop stacked pieces | Fixed by A9. Until then every earlier version is in the history. The test passes when the stack is whole. | Saved |

**People and versions**

| # | Scenario | What happens | State |
|---|---|---|---|
| 48 | Two tabs, one plan | One working copy and one sender, the tab that is looked at, also when the browser has put the other to sleep with the lock in its hand. The store refuses the stale tab's write (3.6). | Both show the same state. In the stale tab the piece returns, with a reason. |
| 49 | Two tabs, two plans | The scope keeps them apart. | Saved in both |
| 50 | Two people, one plan | The second save is refused. The person chooses. | Changed elsewhere |
| 51 | "Keep mine" while the server moves again | The newest is shown first. | Changed elsewhere |
| 52 | "Keep mine" over a colleague whose device holds nothing unsent | The version replaced is set aside on both devices, so either can bring it back. | Saved on both, with one line on the colleague's |
| 53 | "Show the other version", or "Show Ben's version" where this reader is told whose it is | Set aside, read back, then written and reloaded. | Saved. "Your version from 14:05 is kept on this device until 18 January." |
| 54 | A newer version arrives with nothing unsent here | Brought in without asking, as row 20. | Saved, with one line |
| 55 | The plan is sent or approved while this device has unsent work | Kept. Nothing is forced through. | Changed elsewhere: "This plan was sent to the venue at 14:05, so it cannot be changed now. Your changes since then are kept on this device." Withdraw and keep my changes, where allowed. Show the sent plan. Keep them as a new plan. |
| 56 | The same, with nothing unsent | The tools go quiet. | With `<venue>` · view only |
| 57 | The plan was swept or deleted, and the device has work | The copy is never deleted on a 404. To a request with no token the words also say that the plan may need a sign-in. | Not saved: kept on this device. Keep it as a new plan |
| 58 | Access is lost | Kept, not sent. | Not saved: kept on this device. Keep it as a new plan |
| 59 | A session ends mid-edit, at an owned plan | The library says that nobody is signed in. Nothing is sent without the person's token, so no 404 can be read as a missing plan. The work stays under the person's scope. After the sign-in the plan is read, and then the work is sent. A page that alone has guest names or another record that is never sent stays open for them, whoever signs in next. | Not saved: kept on this device. Sign in. With nothing unsent: Saved, that the sign-in has ended, and Sign in |
| 60 | An organiser signs in halfway, in the browser that made the plan (S3) | Mostly the page has saved it all by the plan's link before anybody signs in. What is not on the platform yet stays nobody's (T-1044, 26 December 2026), because on a computer that others use neither the page somebody signs in from nor the browser that made the plan says who sits at it. At each opening that is given the plan, one line says that this device holds such work, and shows none of it. "Open that work" puts a copy of the plan on the screen, once the person has no unsent work of their own at it. Nothing of that copy is sent before they choose, and nothing is ever taken from the records of nobody. The number of the latest version that this device has had of the plan stays known, so that an older answer which another tab still waits for is not taken for the plan. "Keep mine" saves it in their name. Where the plan has gone into their account since that copy was read, and another tab knows it already, the save is followed by a reading of the whole plan: there may be an event or notes to show them. What stands beside the plan, the versions set aside and each record that is never sent and that the person has none of, is named after that, and comes by the same button. What a guided layout was asked for is not named by itself: Studio writes it at every such layout, and it is no work of anybody's. "Show the other version" puts the saved plan back, and a line names the copy for what it is: "Work made here with nobody signed in, set aside at 14:05, is kept on this device until 18 January." What somebody has been given once is not named to them again until it changes there, and whoever made it finds all of it with nobody signed in. Words that "Keep mine" has sent are written down beside the original too: once they are taken out of the plan, they do not come back from there without a question (4.6). Somebody who is not given the plan is given nothing of the work and told nothing. Whose the plan itself is does not change with a sign-in: it is put in an account by a press, and never by itself (8.7). | Saved, with the line and its button. For an opened copy, Not saved: "This work was made here with nobody signed in. Nothing is saved until you choose." Where somebody has saved the plan meanwhile, Changed elsewhere, which says that first. |
| 100 | A plan is made in Studio, or work is kept as a new plan, while adoption is closed | It is a document plan from the start, so its first save is accepted. With the save route closed, or in a room Studio does not furnish, making one is not offered. | Saving, then Saved |
| 61 | Another person opens the same plan on the same device | They see the server's plan. The first person's work is neither shown nor sent. | Saved |
| 62 | Signing out | A clean copy is removed. Unsent work is sent first; if it cannot be, the person is told before the act, and it stays under their scope. | "Changes to this plan have not reached Venviewer." Stay signed in. Sign out |

**Words withheld or removed**

| # | Scenario | What happens | State |
|---|---|---|---|
| 63 | A reader not shown a note removes its piece | The bridge refuses first, the server after it. | "This piece has a note that cannot be shown or changed here." |
| 64 | "Lay out" again from such a browser, on a plan with held notes | Every id is new, so every such piece is left out. Refused whole. | Not saved: kept on this device, with the reason |
| 65 | A save says it was read with notes, from a caller who is not shown them | The caller's class decides. The notes are settled as withheld. | Saved, or the refusal of 4.6 |
| 66 | A reader not shown the brief saves | The stored brief stays. What they say of the event themselves stays on their device. | Saved, with a standing line |
| 106 | Somebody who worked by the plan's link, and gave an event of their own, is given the plan's brief since (S3) | Their copy is set aside before the plan comes in, also where the plan has no event of its own yet, and where words have been taken out of the plan in between. Nothing of theirs is saved before they press. | Saved, with "Restore your version" |
| 107 | Two people change the event at once, or one the event and one the tables (S3) | A brief is part of its version, like the tables: the second save is refused, and that person chooses. Nothing is merged. | Changed elsewhere |
| 67 | Words are removed while the plan is open, nothing unsent, from a row plan and from a document plan | `removals` moves. The words leave everything set aside, and the plan is brought in. | Saved, with one line |
| 68 | The same, with unsent work | 409 `WORDS_REMOVED`. The words leave the device's copies, then the work is sent. | Saving, then Saved, with one line |
| 92 | A holds a row plan's note with unsent work; the note is removed on its day; B then saves in the older planner, or adopts the plan; A presses "Keep mine" | The count on the plan's own row has moved, whatever the revision and the digest say. The note leaves A's copies, then A's work is sent. The same when B has removed the piece, and when A's note had only gone up in a save that landed and was never answered. The note is not stored again. | Changed elsewhere, then Saved, with one line |
| 93 | An erasure takes a name out of the event's title, an activity, a label or a centrepiece while a device has unsent work (S3) | As row 68, for every listed text. Only the name goes, also from what the person has written since. | Saving, then Saved, with one line |
| 98 | Ten tables have one centrepiece, "Low flowers". A has unsent work on a laptop. A colleague, or A on a phone, changes one table. The nightly pass then takes the plan's notes. A presses "Keep mine" | The old notes leave the laptop and nothing else does, so A's ten keep their centrepiece. With a name erased as well they still do, because the server has it on nine. Had all ten been changed too, A is asked once whether the words stay, before they are sent. The same for a label or a chair style. Tables from a save that never landed keep their words, unasked. | Changed elsewhere, then Saved, with one line |
| 69 | A name, a need or a team note reaches the composer | The allow list has no place for it. The server's `FIELD_HELD` stands behind. | Nothing |

**Sending**

| # | Scenario | What happens | State |
|---|---|---|---|
| 70 | A send while the plan is moving | Not sent: it names its revision and digest. | "The plan changed. Check it and send again." |
| 71 | The answer to a send is lost | The same key gets the first answer. One version, one enquiry, one notice. | "No answer yet. The plan may have gone. Checking again." Then With `<venue>` · view only, and "Sent to `<venue>` today at 14:32" |
| 72 | A send with unsaved work | Saved first, and the send follows by itself. If that fails, or takes longer than two minutes, the send does not start. | The save's own state, and "Not sent" with the reason |
| 101 | The page is closed, or dies, with a send under way | The next opening finds the key, reads the plan and sends nothing. | With `<venue>` · view only, or Saved, with "This plan is not with `<venue>`. A send today at 14:32 was not finished.", or with what became of it where it went and has come back |
| 102 | Send is pressed in two tabs | One sends for both. In a browser without the lock both do, and the platform takes one. | The same in both |
| 103 | The sign-in ends while a send is under way | Nothing more leaves. After the sign-in the plan is read, and nothing is sent without a press. | "Not sent to `<venue>`", "Sign in to send this plan.", or, where it may have gone, "Sign in to see whether this plan has gone." |
| 104 | Words are removed between the save and the send | 409 `WORDS_REMOVED`. The person looks once more. | "Some words were taken out of this plan for privacy. Look at it and send again." |
| 105 | The plan is withdrawn while the venue approves it | The platform's order decides. A withdrawal that comes too late changes nothing. | Approved · view only. "The plan was not withdrawn. Nothing was changed." |
| 105a | The answer to a withdrawal is lost, and it is pressed again or not | The plan is read. A second withdrawal is refused, because the first one took: that counts as done. | "No answer came, so it is not known whether the plan was withdrawn." until the plan has been read or the second press is answered with where the plan stands; a refusal for another reason (busy, a sign-in, no access) leaves it as unknown as it was; then "This plan can be changed again. Reload to change it.", or that it was not withdrawn. |
| 105b | A second window opens while the plan is being withdrawn, on an answer from before that | The device knows better by then. The second window reads the plan once more. | The same in both: "This plan can be changed again. Reload to change it.", or Saved |
| 73 | "New event" with a bridge (S3) | A new plan. This plan's brief is not overwritten. | Saved, on the new plan |

**The older planner and the rows**

| # | Scenario | What happens | State |
|---|---|---|---|
| 74 | The older planner and Studio on one row plan | They share the revision, and the first bridge save names the digest it was read at, so a piece written without a new revision is seen. | Changed elsewhere for the second |
| 75 | The older planner saves a document plan, or writes one piece just as the plan is adopted | The write itself is refused, or lands before the adoption and is seen by `baseDigest`. | In the older planner: the sentence of 4.5 |
| 76 | An older planner elsewhere has unsent work when the plan is adopted | **That work can no longer be saved to the plan.** It stays on its device. The older planner saves three seconds after each change, so this is work done offline or in the last moments. | In the older planner: the sentence of 4.5 |
| 77 | Each present writer of rows is run against a document plan | Refused by the route and by the row guard, or classified in the inventory test. | none |
| 78 | An image without the refusals is asked to serve | The deploy refuses it. If it runs all the same, the row guard refuses its writes. | none |
| 95 | The save route is closed again, with document plans in use | Both planners open every such plan. Neither can change it until the route opens. Work stays on its device and is sent then. | Not saved: kept on this device. "Changes stay on this device" |
| 79 | The verifier finds rows that are not the projection | A count in the job's log, the plan in the audit log. Nothing is repaired silently. | none |

**Names (slice S6)**

| # | Scenario | What happens | State |
|---|---|---|---|
| 80 | The first card is typed in a plan with an owner | The notice. Nothing is sent before the press. | Saving after it, or "Guest names stay on this device" |
| 81 | Cards in a plan with no owner | They stay on the device (ruling 1). After the plan is claimed, row 80. | Saved, with the standing line |
| 82 | A hallkeeper or a platform administrator opens the plan | Taken seats, no name, no need, and nothing of who waits for a seat. | Saved |
| 83 | A view-only link, the public PDF, a frozen version, a picture, a proposal, an export | No name and no need in any of them. | none |
| 84 | Two people type names | Different seats: both stand. The same seat: whoever was saved first has it, and the other guest waits without a seat, with everything known of them. Nobody is asked, nobody is lost, and the one whose guest waits is told which seat it was (7.4). | Saved |
| 85 | A chair with a card is removed, by anyone | The guest is kept, without a seat: the planner moves them to those who wait, and a card that nobody moved stays as it is. | Saved. "2 names have no seat." |
| 86 | The removal day comes | The cards leave the server that night, and each device at its next opening. | Saved, with one line |
| 87 | A device that was away sends cards that have been removed | 409 `GUESTS_REMOVED`. They leave the device, then what was typed since is sent. | Saving, then Saved, with one line |
| 88 | A plan with no date; a date already past | Ninety days after the last change to the cards; a save is refused with the date shown to correct. | Saved; Not saved: kept on this device |
| 89 | A guest asks to be removed | The card goes, name and needs together. Row 87 for any device that was away. | none |
| 90 | The booking moves | The day moves with it. | `removeOn` changes |
| 97 | A name is typed and sent, the answer is lost, the name is deleted and the page is closed | The cards hold unsent work until that save is settled. The deletion is saved, and the name does not come back. | Saving, then Saved |

## 10. Open rulings and decisions

**For the founder.** The working default holds until each is answered.

| # | Question | Working default |
|---|---|---|
| 1 | Does the browser that made a plan with no account count as its owner, for guests' names and needs? | No. They stay on that device until the plan has an owner. |
| 2 | Does the hallkeeper count as the venue's staff, for the same? | No. They see which seats hold a card. |
| 3 | May team notes, notes on single activities and table names be kept on the server? | No. They stay on the device. |
| 4 | Does an enquiry from a person with no account lock the plan? | No. It freezes what was sent, and the organiser can go on planning. |
| 5 | How is an approved plan changed? With goal 23. | "Keep it as a new plan". |
| 6 | A plan in a room Studio does not furnish in 3D. | It opens in the older planner. |
| 7 | The words of a refused save, of the notice and of the standing lines, from frames. | As written here. |
| 8 | How long are guests' names and needs kept with a plan that has no date at all? The decision says 30 days after the event. Needed before the privacy page of S6 is written. | 90 days after the cards last changed (7.5). |

**With Studio's builder.** The store's interface (3.6), and the wording of every row of 8.2. Also:

- The interface that replaces the surface of 8.6.
- How an older plan keeps the table numbers its organiser saw, and when the person is shown a number that would change (1.8, 1.9): agreed and built in the bridge. Studio's side of it is still to come, and the guard on opening (8.5) holds meanwhile. **The build's note (T-926, 26 December 2026).** Until it is settled, a plan whose tables wear no name, or whose first save would change one, is not adopted (4.3, step 5). How many of the stored plans that keeps out is not known: none was read (E45).
- Whether a piece held only because the schema cannot hold its note may be removed through the bridge (4.6). Studio's builder has undertaken that Studio will remove none meanwhile, in work not yet installed (A22).

**Open for S2.** None of these is built, but for what the last of them says.

- What the first save writes for a piece whose group travelled under an opaque id (1.8). An opaque id made from a person's words has to go when those words are erased, since they can be found from it (1.8), yet the erasure finds a name by its letters (E14) and would not find it in the id. So no copy the server keeps (the document, the rows, a history entry, a frozen version) stores such an id until it is made with a key only the server holds, or until the erasure can find and replace it. Until the save is built, nothing on the server writes one.
- Whether the device's working copy and the versions set aside (3.7, 3.8) may keep an opaque group id, which the bridge places so that chairs stay with their tables (1.8), and what the device's pass after an erasure (4.6) does with one when the words it was made from are erased.
- A row plan for which the read had to replace a stored number is not adopted (4.3, step 5). The code of that refusal, its row in 4.5 and the `viewReason` its load gives (3.4) are not yet named. **The build's note (T-926, 25 December 2026).** It is built with no new word: 409 `SAVING_NOT_OPEN`, whose row in 4.5 fits it, and `saving-not-open`. Every other row plan that is not adopted as it stands is answered so too (4.3, step 5), one whose groups would go under an opaque id among them, so until the first item is settled no such id is stored by an adoption either. Whether the person is to be told which of these it is, so that they can mend it in the older planner, is Studio's to say.

**Settled here, to be measured.**

| Decision | Measured in |
|---|---|
| 1,000 pieces on the document route. A save at that size is measured under load, with the row guard in place; if it misses its budget the limit drops and row 37 covers more plans. | S2 |
| One history entry for each accepted save. Thinned to hourly after a day if the size calls for it. | S2 |
| Set-aside versions on the device, 30 days and ten a plan. | S2 |
| Event details the platform keeps in the plan's metadata stay there in version 1, outside the revision, as today. | S4 |
| One plan is one room in version 1, and the brief is in that plan's document. | S3 |

## 11. Evidence

The platform, at `eb49e9138`; rows E42 and E45 to E47 at `a973ecb5f`. READ unless marked. Paths without a package are in `packages/api/src`.

| # | Fact | Where |
|---|---|---|
| E1 | Every public route to a plan asks for the public-preview flag. The claim secret widens what is read. The public read gives every piece's details but its note. | `routes/public-configs.ts:126-149, 392-399, 473-486, 656-690`; `services/plan-view-links.ts:71-81` |
| E2 | Who may open a plan when signed in; the venue's floor. The signed-in read gives every piece's details whole | `utils/query.ts:29-75`; `routes/configurations.ts:151-178` |
| E3 | A plan whose owner's account has gone has no owner, is not a public preview, and is its venue's | `services/offboarding.ts:31-61` |
| E4 | The code resolver: public, thirty a minute | `routes/layouts.ts:36-53`; `services/layout-resolver.ts:69-100` |
| E5 | How callers are counted; the limiter in memory makes a store for each route, whatever group the routes name; a request one limiter has counted is let through by the next. One shared limiter at `onRequest` refuses the fourth of four across two routes, and as a pre-handler refuses none (RUN, with a limit of three) | `index.ts:236-275`; `middleware/rate-limit-identity.ts`; `@fastify/rate-limit` 10.2.1, `index.js` and `store/LocalStore.js` |
| E6 | A path with no route answers 404 with the code `NOT_FOUND` | `middleware/error-normalizer.ts:195-197` |
| E7 | Today's batch saves: the revision in a compare and swap, the layout held before notes are read, the allowance charged last, the review lock, three seconds after a change | `routes/placed-objects.ts:434-615`; `routes/public-configs.ts:58-83, 368-571`; `middleware/require-editable-config.ts:33-83`; `services/guest-save-budget.ts` |
| E8 | The batch writer: identities, full sync, one coordinate token a row | `lib/placed-object-batch.ts:74-202, 223-276` |
| E9 | The floor rule judges new and moved pieces only; who is told who made a newer version | `lib/placement-validation.ts:20-130`; `packages/types/src/placement-containment.ts:20-75`; `lib/configuration-revision.ts:57-107` |
| E10 | The plan's own PATCH merges metadata by top-level key and does not move the revision | `routes/configurations.ts:221-313` |
| E11 | How notes are settled for a save that was not shown them | `lib/guest-plan-notes.ts:43-119`; `routes/public-configs.ts:85-124, 461-464` |
| E12 | Where a note is copied and removed, and that stores identified by a digest hold none; the pass takes every note of a plan in one transaction, and only notes; it holds the layout FOR KEY SHARE | `services/piece-note-retention.ts:17-60, 157-165, 222-240, 393-534` |
| E13 | The allergy note's date and periods | `services/dietary-retention.ts:24-75, 160-230`; `packages/types/src/event-requirements.ts:160-174` |
| E14 | What an erasure finds and rewrites: every text of a piece's details, the history and the sheets, at every depth, under the plan's row held FOR UPDATE, without moving the revision or `updated_at`. It puts "Erased" for a full name of two words or more, for an email address, or for a phone number of six to fifteen digits that somebody is filed under in place of a name (T-1024), as whole words, and leaves the rest. A sheet keeps its source hash | `services/people-erasure.ts:647-790, 1018-1033, 1284-1353`; `services/people-erasure-text.ts`; `docs/operations/erasure-requests.md` |
| E15 | The sweep, what keeps a plan from it, and the test that classifies every key to a plan | `services/plan-keep.ts`, which `services/cleanup.ts` goes by; `__tests__/preview-sweep-kept-postgres.test.ts:68-112` |
| E16 | The deploy migrates first and refuses an image behind the database; rollback rules are kept as standing rules | `docs/engineering/deploy-ordering.md`; `docs/operations/deploy-flow-current.md` |
| E17 | Pending migrations run in one transaction; a check replaced in place; a guard on rows by trigger | `packages/api/drizzle/0112`, `0063`, `0044` |
| E18 | Rooms, their slugs and floors; one room's floor is not centred; which way a positive yaw turns | `db/seed.ts:24-112`; `docs/engineering/room-floors.md`; `services/hallkeeper-floor-plan.ts:66-74` |
| E19 | The seat check counts every chair (until T-926; see the build's note in 8.1); a proof of another validator version is refused; a phase freeze compares rows with their evidence | `packages/types/src/layout-validator.ts:31, 118, 369-399`; `services/saved-layout-evidence.ts:186-266`; `services/phase-layout-snapshot.ts:205-275` |
| E20 | The gangway review is worked out from a layout and holds the venue's decisions. No screen changes a layout's style after it is made (search). No server code reads a table's dressing (search). | `packages/types/src/gangway-review.ts`; `packages/web/src/lib/gangway-review-record.ts:12-40`; `services/hallkeeper-sheet-v2-data.ts:190-285` |
| E21 | The sheet's payload schema drops keys it does not name; optional fields have been added before | `packages/types/src/hallkeeper-v2.ts:225-300`; `services/layout-coordinate-space.ts:16-45` |
| E22 | How a sheet is frozen, versioned and pruned | `services/sheet-snapshot.ts:255-340, 425-525`; `services/event-sheet-extractor.ts:130-192`; `routes/configuration-reviews.ts:547-677` |
| E23 | The public enquiry; what a view-only link, the public PDF and the plan on paper (6.7) read: no metadata | `routes/public-enquiries.ts:205-400`; `services/visitor-plan-pdf.ts:64-128`; `services/plan-view-links.ts`; `services/plan-paper.ts` |
| E24 | The house convention for a keyed write; the two headers the cross-origin policy exposes, neither of them `ETag` or `Retry-After` | `routes/bookings.ts:115-183`; `index.ts:222-236` |
| E25 | Canonical JSON and SHA-256 in the shared types; name-based catalogue ids | `packages/types/src/canonical-json.ts` (when this was read: `canonical-layout-snapshot.ts:285-325, 456-460`); `packages/types/src/asset-catalogue.ts:1-25` |
| E26 | Where other readers stop: 800 pieces, 500 obstacles, 500 labels | `services/proposal-layout-snapshot.ts:80-107`; `packages/types/src/guest-flow-replay.ts:111`; `packages/types/src/hallkeeper-v2.ts:111` |
| E27 | How the sheet counts chairs and names linen | `services/manifest-generator-v2.ts:95-205`; `packages/types/src/hallkeeper-accessories.ts:118-180` |
| E28 | Claim secrets are kept by plan id; a claim | `packages/web/src/lib/tracked-claim-secret.ts`; `packages/web/src/stores/editor-store.ts:1479-1496`; `routes/claim-config.ts`, `services/plan-claim.ts` |
| E29 | The older planner reads known metadata keys only, shows a refusal's own sentence, and clears a person's drafts at sign-out | `packages/web/src/api/configurations.ts:44-55`; `packages/web/src/stores/editor-store.ts:2696-2725`; `packages/web/src/lib/planner-draft-storage.ts:1-32` |
| E30 | A remembered allergy note keeps the words agreed and the time; the platform's guest list is version 2, kept on the device 30 days after the event or 90 after a change | `db/schema.ts:709-745`; `routes/dietary-memory.ts:29-60`; `packages/web/src/lib/guest-list/model.ts:20-50` |
| E31 | Health words are blanked from logs and error reports by field name | `packages/types/src/event-requirements.ts:146-200`, which has the four names of a guest's fields since S6 |
| E32 | What the privacy page says now about allergy notes | `packages/web/src/pages/LegalPage.tsx:138-141, 316-319, 583-587` |
| E40 | The web application's token getter gives null for every cause: nobody signed in, or any error the sign-in library throws. A request then goes with no token. The library itself waits until it has loaded, however long, and then gives null when it holds no session (READ). With the browser offline and its token, good for a minute, run out, it throws its offline error after about 15 seconds of its own tries (its documentation; not run) | `packages/web/src/api/client.ts:41-49, 123-139`; `packages/web/src/components/auth/ClerkAuthBridge.tsx:31-60`; `@clerk/react` 6.11.0, `createGetToken`, `clerkLoaded` and `ClerkOfflineError` |
| E41 | What today's sign-in check refuses: 401 for the token; 403 for no email address, one not verified, or no account here. A 503 `SIGN_IN_UNAVAILABLE` is no refusal of the sign-in: the sign-in provider could not be asked, and the request is tried again like any that had no answer | `middleware/auth.ts:390-475`; `middleware/auth-email.ts:10-60`; `middleware/clerk-email.ts` (`resolutionFromUser`) |
| E42 | The older planner labels a dining table it places with the lowest free "Table N" only while its `tableNumbers` feature is on; it is off by default, and only the newer frame (`?chrome=hud`, kept on the device that asked) turns it on. Otherwise a table is stored with no label, and the number shown on it is worked out from the floor each time and not stored. The sheet prints a piece's label as it stands | `packages/web/src/lib/placement.ts:795-828`; `packages/web/src/lib/planner-features.ts` (`tableNumbers`); `packages/web/src/stores/placement-store.ts` (`withTableNumbers`); `packages/web/src/components/planner-hud/HudFrame.tsx`; `packages/web/src/lib/floor-names.ts:8-23, 69-100`; `services/hallkeeper-sheet-v2-data.ts:200-213` |
| E43 | What an error answer carries: `error`, `code` and `details`, and nothing else | `middleware/error-normalizer.ts:73-78, 152-190`; `index.ts:276-284`; `routes/public-configs.ts:452-459` |
| E45 | A piece placed in the older planner's 3D room reaches the save at sort order 0, and the save and the batch writer store it as sent. How many stored plans tie is INFERRED: no stored plan was read. | `packages/web/src/components/editor/EditorBridge.tsx`: `placedItemToEditor`; `packages/web/src/stores/editor-store.ts`: `editorToBatch`; `lib/placed-object-batch.ts` |
| E46 | The types package holds no function that makes a name-based id. The catalogue's ids were made by one, UUID version 5 of each slug, and are kept as literals | `packages/types/src/asset-catalogue.ts:1-25`; a search of `packages/types/src` |
| E47 | The types package exports every source file by a wildcard | `packages/types/package.json`, the `"./*"` export |

Studio, by module and function, at code build `84096cc4`.

| # | Fact | Where | Mark |
|---|---|---|---|
| E33 | Only a missing room record is seeded, with counter 1. An empty one opens empty and nothing is written. A commit compares the stored text, writes and reads back. No module takes hold of the storage as it loads. | `plan-link.js`: `readHall`, `seedHall`, `currentRoom`, `saveHall`, `prepareHallPieces`, `prepareService` | RUN, READ |
| E34 | What refuses a whole room: an unknown catalogue id, a tilt, a scale of 0 or less or above 100, a height above 10, a place beyond Studio's hall bounds, a colour or token it does not know, a stacked chair at a table. Notes, labels and unknown fields are accepted. A stack holds complete rows. The yaw turns as the platform's does. | `plan-link.js`: `readPiece`, `decode`; `stacks.js`: `matching`, `stackIssue`, `offset` | RUN, READ |
| E35 | A chair count change is refused with no table set list or an empty one. Every in-place edit keeps fields it does not know. A replacement builds each row afresh. | `chairLayout.js`: `reflowChairs`; `plan-link.js`: `snapshotFrom`; `layoutChange.js`: `replacement`, `previous` | RUN, READ |
| E36 | Cards: versions 1 and 2, the needs' fields, 30 and 90 days, taken from the guest list's date. Names are painted into the room. Clockwise order is worked out in `resolveSeats`, and also in `seatOrder`, which `chairLayout.js` exports. | `nameCardStore.js`: `snapshot`, `saveNames`, `resolveSeats`, `expiry`; `tableCards.js`; `chairLayout.js`: `seatOrder` | READ; `seatOrder` REPORTED and STATED |
| E37 | The event record; `cleanPlan` keeps a fixed set of fields; `stops` is read only when there is no plan | `deskPlan.js`: `cleanPlan`, `readEvent`, `storePlan`, `uniqueStops`; `guestFlowPlan.js`: `cleanFlow` | RUN, READ |
| E38 | The entry module imports the arrival module first, which reads the event record | `entry.js`, `arrivalActivity.js` | READ |
| E39 | The bundled 2D editor: `local-` ids, sample rooms and a sample guest list, a fall back to memory, no connection allowed: its page allows none, and its bundle holds a dormant helper that sends a POST. It is built from no source: a builder outside the package patches a pinned bundle with Studio's modules | the 2D editor's page and bundle | REPORTED, STATED |
| E44 | A table's number is its place among the dining tables in the order of the room's pieces, from 1. No module of the room reads a piece's label to name or number a table. At Studio's later builds the replacement warning counts labels and notes (A11). | `nameCardStore.js`: `resolveSeats`; `nameCards.js`: `tableLabel`; a search of every module; `layoutChange.js`: `impact` | READ; the last sentence STATED |
