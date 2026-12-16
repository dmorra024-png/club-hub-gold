import { test } from "node:test";
import assert from "node:assert/strict";
import {
  constrainOrb,
  ORB_SIZE,
  placeOrb,
  readOrbPosition,
} from "../src/lib/voice/orb-position.ts";

test("SNOOP positions are fractions of the safe viewport, including rotation and keyboard pan", () => {
  const p = readOrbPosition('{"x":1,"y":1}');
  assert(p);
  for (const [width, height, pan] of [
    [360, 720, 0],
    [390, 285, 116],
    [844, 390, 0],
    [810, 1080, 0],
    [1440, 960, 0],
  ]) {
    const frame = { left: 8, right: width - 8, top: pan + 14, bottom: pan + height - 16 };
    const edge = placeOrb(p, frame, []);
    assert.deepEqual(edge, { x: frame.right - ORB_SIZE, y: frame.bottom - ORB_SIZE });
    assert.deepEqual(constrainOrb({ x: 1e6, y: 1e6 }, frame), edge);
    const keyboardOrDock = { ...frame, top: frame.bottom - 100 };
    const safe = placeOrb(p, frame, [keyboardOrDock]);
    assert(safe && safe.y + ORB_SIZE < keyboardOrDock.top);
    assert.equal(placeOrb(p, frame, [frame]), null);
  }
  for (const entry of [null, "abc", '{"x":"1","y":0}', '{"x":0,"y":2}', '{"x":-1,"y":0}', "{}"])
    assert.equal(readOrbPosition(entry), null);
});

test("SNOOP never lands on a form, a primary action or a toast", () => {
  const frame = { left: 0, top: 0, right: 360, bottom: 710 };
  const form = { left: 0, right: 260, top: 20, bottom: 670 };
  const save = { left: 245, right: 355, top: 255, bottom: 465 };
  const toast = { left: 270, right: 360, top: 110, bottom: 250 };
  const spot = placeOrb({ x: 0.25, y: 0.5 }, frame, [form, save, toast]);
  assert(spot && spot.x > form.right && spot.y > save.bottom);
  assert.equal(placeOrb({ x: 0.5, y: 0.5 }, { ...frame, bottom: 55 }, []), null);
});
