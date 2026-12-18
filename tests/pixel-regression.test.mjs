import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PixelCore = require('../dist/pixel-core.js');
const SpriteGif = require('../dist/gif-export.js');

const W = 48;
const H = 48;
const FRAME_BYTES = W * H * 4;

function makeBlankFrames(count) {
  return Array.from({ length: count }, (_, f) => {
    const buf = new Uint8ClampedArray(FRAME_BYTES);
    // Put a deterministic black outline pixel + distinct frame marker
    const off = (f * W + 2) * 4;
    buf.set([0, 0, 0, 255], off);
    return buf;
  });
}

function mirrorFrame(pixels) {
  const out = new Uint8ClampedArray(FRAME_BYTES);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const src = (y * W + x) * 4;
      const dst = (y * W + (W - 1 - x)) * 4;
      out.set(pixels.subarray(src, src + 4), dst);
    }
  }
  return out;
}

test('PixelCore supports 7, 8, and 9 frames with single-step undo/redo', () => {
  const doc = new PixelCore.Document(W, H, makeBlankFrames(8));
  assert.equal(doc.frames.length, 8);

  const inserted = doc.duplicateFrame(0);
  assert.equal(inserted, 1);
  assert.equal(doc.frames.length, 9);

  doc.undo();
  assert.equal(doc.frames.length, 8);

  doc.deleteFrame(7);
  assert.equal(doc.frames.length, 7);

  doc.undo();
  assert.equal(doc.frames.length, 8);
  doc.redo();
  assert.equal(doc.frames.length, 7);
});

test('Cross-frame paste with transparency and edge clipping on mirrored right view is a single undoable stroke', () => {
  const doc = new PixelCore.Document(W, H, makeBlankFrames(8));
  // Paint a 2x2 patch on frame 0 with one transparent pixel
  doc.beginStroke(0);
  doc.paintLine(0, 0, 0, 0, [255, 0, 0, 255], 1);
  doc.paintLine(1, 0, 1, 0, [0, 0, 0, 0], 1);
  doc.paintLine(0, 1, 0, 1, [0, 255, 0, 255], 1);
  doc.paintLine(1, 1, 1, 1, [0, 0, 255, 255], 1);
  doc.endStroke();

  // Fill frame 1 edge so transparent paste visibly clears destination
  doc.beginStroke(1);
  doc.paintLine(0, 0, 1, 1, [10, 20, 30, 255], 1);
  doc.endStroke();

  // Paste 2x2 at displayed right-view x=47 (clips x=48) -> documentX = 0
  const clip = [
    [255, 0, 0, 255], [0, 0, 0, 0],
    [0, 255, 0, 255], [0, 0, 255, 255]
  ];
  doc.beginStroke(1);
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 2; x++) {
      const displayX = 47 + x;
      if (displayX >= W) continue;
      const docX = W - 1 - displayX;
      doc.paintLine(docX, y, docX, y, clip[y * 2 + x], 1);
    }
  }
  const changed = doc.endStroke();
  assert.equal(changed, true);

  // Verify displayed mirrored frame 1 has red at (47,0) and green at (47,1)
  const mirrored = mirrorFrame(doc.frames[1]);
  assert.deepEqual(Array.from(mirrored.subarray((0 * W + 47) * 4, (0 * W + 47) * 4 + 4)), [255, 0, 0, 255]);
  assert.deepEqual(Array.from(mirrored.subarray((1 * W + 47) * 4, (1 * W + 47) * 4 + 4)), [0, 255, 0, 255]);

  // Single undo restores pre-paste pixel at document (0,0)
  doc.undo();
  assert.deepEqual(Array.from(doc.frames[1].subarray(0, 4)), [10, 20, 30, 255]);
});

test('SpriteGif encodes 7, 8, and 9 frames with transparency and 100ms delay', () => {
  for (const count of [7, 8, 9]) {
    const frames = makeBlankFrames(count);
    const gif = SpriteGif.encode({ width: W, height: H, frames, durationMs: 100 });
    assert.equal(gif.durationMs, 100);
    assert.equal(String.fromCharCode(...gif.bytes.subarray(0, 6)), 'GIF89a');
    assert.ok(gif.bytes.length > 50);
  }
});
