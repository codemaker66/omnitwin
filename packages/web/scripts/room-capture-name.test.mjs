import assert from "node:assert/strict";
import { test } from "node:test";
import { roomCaptureName } from "./room-capture-name.mjs";

test("the fourth wall and a wall whose own id is \"3\" give two pictures", () => {
  assert.notEqual(roomCaptureName("desktop", 3), roomCaptureName("desktop", "3"));
  assert.equal(roomCaptureName("desktop", 3), "desktop-wall-index-3.png");
  assert.equal(roomCaptureName("desktop", "3"), "desktop-3.png");
});

test("the first wall is named by its index too", () => {
  assert.equal(roomCaptureName("phone", 0), "phone-wall-index-0.png");
});

test("a pose that is typed keeps the name it has always had", () => {
  assert.equal(roomCaptureName("desktop", "overview"), "desktop-overview.png");
  assert.equal(roomCaptureName("desktop", "front"), "desktop-front.png");
});
