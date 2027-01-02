import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FloorPlanPointSchema } from '@omnitwin/types';

// The picture scripts answer the site with rooms of their own. A room whose outline the site's own check turns away
// never reaches the page, and the picture then shows something else than it says.
const scripts = dirname(fileURLToPath(import.meta.url));
const OUTLINE = /floorPlanOutline:\s*\[(\s*\{[^\]]*)\]/gu;

test('every room that a script writes out has an outline that the site reads', () => {
  const read = [];
  for (const name of readdirSync(scripts, { recursive: true }).filter((file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs'))) {
    for (const [, written] of readFileSync(resolve(scripts, name), 'utf8').matchAll(OUTLINE)) {
      const points = [...written.matchAll(/\{([^}]*)\}/gu)].map(([, fields]) => Object.fromEntries(
        fields.split(',').map((field) => field.split(':').map((part) => part.trim())).map(([key, value]) => [key, Number(value)]),
      ));
      assert.ok(points.length >= 3, `${name}: an outline has three corners at least`);
      for (const point of points) assert.ok(FloorPlanPointSchema.safeParse(point).success, `${name}: ${JSON.stringify(point)}`);
      read.push(name);
    }
  }
  assert.ok(read.length >= 3, `outlines were found in ${read.join(', ') || 'no script'}`);
});
