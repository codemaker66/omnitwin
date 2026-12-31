# Furniture pictures

Pictures of the furniture that the planner draws, for the catalogue picker, the
setup cards and the dashboard's inventory. No 3D model lies here: the planner
draws every piece in code (`docs/engineering/crafted-furniture.md`).

| File | What it shows | Who names it |
| --- | --- | --- |
| `<slug>/crafted-vN/preview.webp` | the piece as the planner draws it | `packages/web/src/lib/crafted-furniture.ts` |
| `setup-<card>/setup-vN/<look>.webp` | what a setup card sets down | `packages/web/src/lib/setup-card-previews.ts`, `packages/web/src/lib/hud/card-pictures.ts`; three of them by their whole address, version included, in `packages/web/src/components/planner-hud/FirstOpen.tsx` |
| `<slug>/v1/preview.webp` | the 3D model once supplied for 20 of the pieces | `thumbnailUrl` in the catalogue (`packages/types/src/asset-catalogue.ts`) and in the database; shown only for a piece without a crafted picture (today none) |

They are renders, not photographs, and no evidence of what the venue owns. The
versioned folders are served as immutable (`packages/web/vercel.json`), so a
picture that changes goes into a new version:
`packages/web/scripts/render-crafted-previews.mjs` and `render-setup-previews.mjs`.

The 20 supplied models (`v1/model.glb`, for the Burgess Turini `v1/chair.glb`),
the notes on their origin and the scripts that prepared them stood here until
T-1143, whose record says where to find them. The catalogue and the database
still name their addresses (`meshUrl`); nothing loads them.
