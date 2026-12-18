/* Pixel editing model. No DOM, storage, rendering, or export dependencies. */
(function () {
  'use strict';

  const MAX_FRAMES = 64;
  const MAX_HISTORY = 100;
  const MAX_HISTORY_BYTES = 8 * 1024 * 1024;

  function framesEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i].length !== b[i].length) return false;
      for (let j = 0; j < a[i].length; j++) {
        if (a[i][j] !== b[i][j]) return false;
      }
    }
    return true;
  }

  function packedPixel(frame, offset) {
    return (frame[offset] | (frame[offset + 1] << 8) |
      (frame[offset + 2] << 16) | (frame[offset + 3] << 24)) >>> 0;
  }

  function unpackPixel(value, target, offset) {
    target[offset] = value & 255;
    target[offset + 1] = (value >>> 8) & 255;
    target[offset + 2] = (value >>> 16) & 255;
    target[offset + 3] = value >>> 24;
  }

  function coordinate(value) {
    if (!Number.isFinite(value)) throw new TypeError('Pixel coordinates must be finite numbers.');
    const integer = Math.floor(value);
    if (!Number.isSafeInteger(integer)) throw new RangeError('Pixel coordinates exceed integer precision.');
    return integer;
  }

  // The midpoint decision is the same as integer Bresenham, including ties.
  // Evaluate its original phase after clipping instead of restarting a new line.
  function minorAt(step, minor, major) {
    const numerator = 2 * step * minor + major;
    const denominator = 2 * major;
    if (Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator)) {
      return Math.floor(numerator / denominator);
    }
    return Number((2n * BigInt(step) * BigInt(minor) + BigInt(major)) /
      (2n * BigInt(major)));
  }

  class Document {
    constructor(width, height, frames, options = {}) {
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
        throw new RangeError('Document dimensions must be positive integers.');
      }
      const byteLength = width * height * 4;
      if (!Number.isSafeInteger(byteLength) || byteLength > 0xFFFFFFFF) {
        throw new RangeError('Document dimensions are too large.');
      }
      if (!options || typeof options !== 'object') throw new TypeError('Document options must be an object.');
      this.width = width;
      this.height = height;
      this._byteLength = byteLength;
      this.frames = this._cloneFrames(frames);
      this._baselineFrames = this._cloneFrames(options.baselineFrames === undefined ? frames : options.baselineFrames);
      this.undoStack = [];
      this.redoStack = [];
      this._historyBytes = 0;
      this._selectedIndex = 0;
      this._stroke = null;
    }

    _cloneFrames(frames) {
      if (!Array.isArray(frames)) throw new TypeError('Frames must be an array of Uint8ClampedArray values.');
      if (frames.length < 1 || frames.length > MAX_FRAMES) {
        throw new RangeError('A document must contain between 1 and 64 frames.');
      }
      return frames.map(frame => {
        // The tag also accepts typed arrays from another browser realm.
        if (Object.prototype.toString.call(frame) !== '[object Uint8ClampedArray]') {
          throw new TypeError('Each frame must be a Uint8ClampedArray.');
        }
        if (frame.length !== this._byteLength) throw new RangeError('Frame dimensions do not match the document.');
        return new Uint8ClampedArray(frame);
      });
    }

    _assertIndex(index) {
      if (!Number.isInteger(index) || index < 0 || index >= this.frames.length) {
        throw new RangeError('Frame index is outside the document.');
      }
    }

    get selectedIndex() { return this._selectedIndex; }

    set selectedIndex(index) {
      this._assertIndex(index);
      if (this._stroke && this._stroke.frameIndex !== index) this.endStroke();
      this._selectedIndex = index;
    }

    get strokeActive() { return this._stroke !== null; }

    // Compare bytes rather than a revision counter: undo, reset, and restoring a
    // pixel's original color can all return to the source without the same history.
    get changed() { return !framesEqual(this.frames, this._baselineFrames); }

    beginStroke(frameIndex) {
      this._assertIndex(frameIndex);
      this.endStroke();
      this._selectedIndex = frameIndex;
      this._stroke = { frameIndex, before: new Map() };
      return frameIndex;
    }

    /**
     * Paint an inclusive Bresenham line with a clipped square brush.
     * Fractional coordinates are floored. A size-N square starts at
     * (x-floor(N/2), y-floor(N/2)); even brushes extend further left/up.
     * RGBA is written directly, without blending. [0,0,0,0] is the eraser.
     * Return whether this call wrote pixels; endStroke reports net stroke changes.
     */
    paintLine(x0, y0, x1, y1, rgba, size = 1) {
      if (!this._stroke) throw new Error('Call beginStroke() before painting.');
      x0 = coordinate(x0); y0 = coordinate(y0);
      x1 = coordinate(x1); y1 = coordinate(y1);
      if (!Number.isSafeInteger(size) || size < 1) throw new RangeError('Brush size must be a positive integer.');
      if (!rgba || rgba.length !== 4 || !Array.from(rgba).every(Number.isFinite)) {
        throw new TypeError('Paint color must contain four finite RGBA channels.');
      }
      const color = new Uint8ClampedArray(rgba);
      const packed = packedPixel(color, 0);
      const frame = this.frames[this._stroke.frameIndex];
      const before = this._stroke.before;
      const low = Math.floor(size / 2);
      const high = size - low - 1;
      let changed = false;
      const stamp = (x, y) => {
        const left = Math.max(0, x - low);
        const right = Math.min(this.width - 1, x + high);
        const top = Math.max(0, y - low);
        const bottom = Math.min(this.height - 1, y + high);
        for (let py = top; py <= bottom; py++) {
          for (let px = left; px <= right; px++) {
            const offset = (py * this.width + px) * 4;
            const previous = packedPixel(frame, offset);
            if (previous === packed) continue;
            if (!before.has(offset)) before.set(offset, previous);
            frame.set(color, offset);
            changed = true;
          }
        }
      };

      const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
      if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dy)) {
        throw new RangeError('Line span exceeds integer precision.');
      }
      if (dx === 0 && dy === 0) {
        stamp(x0, y0);
        return changed;
      }
      const xMajor = dx >= dy;
      const major = xMajor ? dx : dy;
      const minor = xMajor ? dy : dx;
      const start = xMajor ? x0 : y0;
      const end = xMajor ? x1 : y1;
      const direction = end >= start ? 1 : -1;
      const min = -high;
      const max = (xMajor ? this.width : this.height) - 1 + low;
      const first = Math.max(0, direction === 1 ? min - start : start - max);
      const last = Math.min(major, direction === 1 ? max - start : start - min);
      const sx = x1 >= x0 ? 1 : -1;
      const sy = y1 >= y0 ? 1 : -1;
      for (let step = first; step <= last; step++) {
        const side = minorAt(step, minor, major);
        stamp(x0 + sx * (xMajor ? step : side), y0 + sy * (xMajor ? side : step));
      }
      return changed;
    }

    endStroke() {
      const stroke = this._stroke;
      if (!stroke) return false;
      this._stroke = null;
      const frame = this.frames[stroke.frameIndex];
      const entries = [];
      for (const [offset, previous] of stroke.before) {
        if (packedPixel(frame, offset) !== previous) entries.push([offset, previous]);
      }
      if (entries.length === 0) return false;
      const offsets = new Uint32Array(entries.length);
      const before = new Uint8ClampedArray(entries.length * 4);
      const after = new Uint8ClampedArray(entries.length * 4);
      entries.forEach(([offset, previous], i) => {
        offsets[i] = offset;
        unpackPixel(previous, before, i * 4);
        after.set(frame.subarray(offset, offset + 4), i * 4);
      });
      this._record({
        kind: 'pixels', frameIndex: stroke.frameIndex, offsets, before, after,
        selectionBefore: stroke.frameIndex, selectionAfter: stroke.frameIndex,
        byteSize: offsets.byteLength + before.byteLength + after.byteLength + 64
      });
      return true;
    }

    duplicateFrame(index) {
      this._assertIndex(index);
      this.endStroke();
      if (this.frames.length >= MAX_FRAMES) return this._selectedIndex;
      const insertedIndex = index + 1;
      const frame = new Uint8ClampedArray(this.frames[index]);
      this.frames.splice(insertedIndex, 0, frame);
      this._selectedIndex = insertedIndex;
      this._record({
        kind: 'insert', index: insertedIndex, frame: new Uint8ClampedArray(frame),
        selectionBefore: index, selectionAfter: insertedIndex, byteSize: frame.byteLength + 64
      });
      return insertedIndex;
    }

    deleteFrame(index) {
      this._assertIndex(index);
      this.endStroke();
      if (this.frames.length === 1) return this._selectedIndex;
      const frame = new Uint8ClampedArray(this.frames[index]);
      this.frames.splice(index, 1);
      this._selectedIndex = Math.min(index, this.frames.length - 1);
      this._record({
        kind: 'delete', index, frame, selectionBefore: index,
        selectionAfter: this._selectedIndex, byteSize: frame.byteLength + 64
      });
      return this._selectedIndex;
    }

    // Baseline stays unchanged; omitting frames restores that original baseline.
    // Return null for a no-op, otherwise the selected frame after the reset.
    reset(frames = this._baselineFrames) {
      const next = this._cloneFrames(frames);
      this.endStroke();
      if (framesEqual(this.frames, next)) return null;
      const previous = this.frames.map(frame => new Uint8ClampedArray(frame));
      const after = next.map(frame => new Uint8ClampedArray(frame));
      const selectionBefore = this._selectedIndex;
      this.frames = next;
      this._selectedIndex = Math.min(selectionBefore, next.length - 1);
      this._record({
        kind: 'reset', before: previous, after,
        selectionBefore, selectionAfter: this._selectedIndex,
        byteSize: (previous.length + after.length) * this._byteLength + 64
      });
      return this._selectedIndex;
    }

    _record(action) {
      for (const redo of this.redoStack) this._historyBytes -= redo.byteSize;
      this.redoStack.length = 0;
      this.undoStack.push(action);
      this._historyBytes += action.byteSize;
      // Keep the newest action undoable even if one unusually large reset is
      // bigger than the byte budget. Ordinary 48px documents fit comfortably.
      while (this.undoStack.length > 1 &&
          (this.undoStack.length > MAX_HISTORY || this._historyBytes > MAX_HISTORY_BYTES)) {
        this._historyBytes -= this.undoStack.shift().byteSize;
      }
    }

    _apply(action, forward) {
      if (action.kind === 'pixels') {
        const frame = this.frames[action.frameIndex];
        const pixels = forward ? action.after : action.before;
        action.offsets.forEach((offset, i) => frame.set(pixels.subarray(i * 4, i * 4 + 4), offset));
      } else if (action.kind === 'insert') {
        if (forward) this.frames.splice(action.index, 0, new Uint8ClampedArray(action.frame));
        else this.frames.splice(action.index, 1);
      } else if (action.kind === 'delete') {
        if (forward) this.frames.splice(action.index, 1);
        else this.frames.splice(action.index, 0, new Uint8ClampedArray(action.frame));
      } else if (action.kind === 'reset') {
        this.frames = (forward ? action.after : action.before).map(frame => new Uint8ClampedArray(frame));
      }
      this._selectedIndex = forward ? action.selectionAfter : action.selectionBefore;
      return this._selectedIndex;
    }

    undo() {
      this.endStroke();
      if (this.undoStack.length === 0) return null;
      const action = this.undoStack.pop();
      const index = this._apply(action, false);
      this.redoStack.push(action);
      return index;
    }

    redo() {
      this.endStroke();
      if (this.redoStack.length === 0) return null;
      const action = this.redoStack.pop();
      const index = this._apply(action, true);
      this.undoStack.push(action);
      return index;
    }
  }

  const api = Object.freeze({ Document, MAX_FRAMES, MAX_HISTORY, MAX_HISTORY_BYTES });
  if (typeof window !== 'undefined') window.PixelCore = api;
  if (typeof globalThis !== 'undefined') globalThis.PixelCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
}());
