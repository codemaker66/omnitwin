# Other people's work in Trades Hall Studio

This names what Studio uses that others made, with the licence each part came under where it has
one. The first part covers the code and data in this folder. The second covers files of the build that
are not kept in this folder, and gives the credit lines that visitors have to be able to read where
those files are shown. The third names two photographs that comments in the code cite as references.

## In this folder

### Under the MIT licence

| Part | Where | Copyright |
| --- | --- | --- |
| three.js, release 186, with its GLTF loader | `vendor/three.core.js`, `vendor/three.module.js`, `vendor/GLTFLoader.js`, and inside `plan/review.js` | Copyright © 2010-2026 three.js authors |
| "Hash without Sine", a shader function | `aerial.js`, `balconyStreet.js`, `cloudShadow.js`, `craft/foyerFinish.js`, `finish.js`, `obscurance.js`, `shopLight.js`, `timber.js` | Copyright (c) 2014 David Hoskins |
| React, React DOM and Scheduler | inside `plan/review.js` | Copyright (c) Facebook, Inc. and its affiliates |
| React Router | inside `plan/review.js` | Copyright (c) React Training LLC 2015-2019, Copyright (c) Remix Software Inc. 2020-2021, Copyright (c) Shopify Inc. 2022-2023 |
| Zod | inside `plan/review.js` | Copyright (c) 2025 Colin McDonnell |
| Zustand | inside `plan/review.js` | Copyright (c) 2019 Paul Henschel |
| Sentry's JavaScript SDK | inside `plan/review.js` | Copyright (c) 2019 Functional Software, Inc. dba Sentry |
| Feather, the icons that Lucide took over from it | inside `plan/review.js` | Copyright (c) 2013-present Cole Bemis |

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The shader function carries no name in Studio's files. It is recognised by its constants, and its
author published it at https://www.shadertoy.com/view/4djSRW.

### Under the ISC licence

Lucide 1.7.0, icons inside `plan/review.js`. Copyright (c) 2026 Lucide Icons and Contributors.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

### The colour table of the hall look

`hallGrade.js` is a 36 x 36 x 36 colour table sampled from AgX, in its Medium High Contrast look, as
Blender 5.2 ships it in `datafiles/colormanagement/config.ocio`. The file's first lines say how it was
made. It is included with credit.

AgX is by Troy James Sobotka: https://github.com/sobotka/AgX. The version that Blender ships was
developed further by Zijun Eary Zhou法纤净 and the others named at the head of that version's settings
file: https://github.com/EaryChow/AgX/blob/main/config.ocio.

Neither repository holds a licence file: https://github.com/sobotka/AgX and
https://github.com/EaryChow/AgX. The settings file that Blender 5.2 ships refers to a file
named `ocio-license.txt`, and Blender's folder for those settings holds no file of that name:
https://github.com/blender/blender/tree/v5.2.6/release/datafiles/colormanagement.

On 21 January 2025 Zijun Eary Zhou法纤净 wrote:
"if you need to use AgX on other projects, feel free".
https://github.com/EaryChow/AgX/issues/9#issuecomment-2604212689

### Public data about the district

`assets/city.json`, the files under `assets/district/` and `horizons.js` were made from public data.
The credit line is the one under "The map and the district" below.

The heights come from the Scottish LiDAR Phase 5 digital surface model (2020). Its own record on
spatialdata.gov.scot states the Open Government Licence and gives the credit line:
https://spatialdata.gov.scot/geonetwork/srv/api/records/17bdf847-6b62-497a-9389-47411a67c33f.
The copy of that record on data.gov.uk shows its licence field as not set:
https://www.data.gov.uk/dataset/064854dd-f237-4633-8b83-c419c9c34777/lidar-for-scotland-phase-5-dsm.

## Not kept in this folder: the credits that visitors have to see

### The map and the district

Wherever the city, the district or the street is shown. Studio's "Map sources & scale" panel in
`index.html` shows it already:

> Contains LiDAR data © Crown copyright Scottish Government and Fugro (2020). Street lighting ©
> Glasgow City Council. Contains OS data © Crown copyright and database right 2026. Contains public
> sector information licensed under the Open Government Licence v3.0.

The licence: https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/

### The arrival film

`stills/flight-hd.mp4` and `stills/flight-uhd.mp4`. Beside the film, with the map line above. No
page shows it yet:

> Globe images from NASA Earth Observatory, Blue Marble Next Generation and Earth at Night. Contains
> modified Copernicus Sentinel data 2025.

### The figures

`assets/business-man.glb` and `assets/business-woman.glb`, and any film or picture that shows them.
No page shows it yet:

> "Business Man" and "Business Woman" by vinish.dev (https://vinish.dev/free-3d-models/), licensed
> under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Changed for Trades Hall Studio.

The changes: the walking and standing movements, the skin weights, the faces, hands, hair and
clothing, the materials and the lighting. The artist has not endorsed them.

### The griffins on the street front

`assets/form/front.png` and `assets/ionic.png`, whose griffin panels were traced by eye from a
photograph. No page shows it yet:

> Griffin panels after a photograph by Trades House of Glasgow, 2012
> (https://commons.wikimedia.org/wiki/File:Trades_Hall.jpg), licensed under CC BY-SA 4.0
> (https://creativecommons.org/licenses/by-sa/4.0/). Changed.

### Fonts

Inter (Copyright 2020 The Inter Project Authors, https://github.com/rsms/inter) and Newsreader
(Copyright 2020 The Newsreader Project Authors, http://github.com/productiontype/Newsreader), under
the SIL Open Font License 1.1. The licence has to be served beside the font files. Its text for each
is in this repository: `packages/api/assets/fonts/inter-OFL.txt` and
`packages/api/assets/fonts/newsreader-OFL.txt`.

### Free to use without a credit

Named as a courtesy. All are CC0.

- Oak Veneer 01 by Jenelle van Heerden, Dark Wood by Dimitrios Savva, Dario Barresi and Rico
  Cilliers, and Sandstone Blocks 04 by Rob Tuytel, from Poly Haven: the maps in
  `assets/entrance-oak.jpg`, `assets/entrance-mahogany.jpg` and `assets/district/quarry.webp`.
- Versilian Studios Chamber Orchestra 2, Community Edition: the instruments in
  `stills/flight-score.mp4`.

## Photographs looked at, and not in this folder

Comments in Studio's code cite two photographs that were looked at while it was made. No part of
either is in this folder.

### Glassford Street, 2025

Cited as "the September 2025 Ross photo" and the like: `avenue.js` lines 112, 244 and 275,
`cityBlocks.js` line 209 and `frontFittings.js` line 5. Those comments say it was followed for the
paving in front of the hall (the rose panel, the granite borders, the two pavement finishes and the
drainage channels), the line along the kerb on the hall's side of the street, the height and the
window rhythm of the street's two flanks, and the rainwater pipes on the front.

As its page names it, looked up on 21 December 2026:

> "Glassford Street" by Kirsty S. Ross (https://commons.wikimedia.org/wiki/File:Glassford_Street.jpg),
> licensed under the Creative Commons Attribution 4.0 International license
> (https://creativecommons.org/licenses/by/4.0).

The page gives no date in its description. Its file history shows it uploaded on 7 September 2025,
and the camera data it shows give "12:57, 2 September 2025" as the date and time of data generation
(looked up on 21 December 2026).

### Virginia Place, 2017

`avenue.js` line 276 cites "Geograph, 2017" for the turn and the paired lines along the kerb on
Virginia Place. Which of Geograph's photographs that is could not be identified for certain, so none
is named here. Geograph's page on its licence says that every photograph submitted to it is licensed
by the person who submitted it under a Creative Commons Attribution-ShareAlike licence, and links
version 2.0 of it: http://creativecommons.org/licenses/by-sa/2.0/
(https://www.geograph.org.uk/help/freedom, looked up on 21 December 2026).
