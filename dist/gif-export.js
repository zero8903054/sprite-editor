/*
 * Browser-local GIF89a encoder for the sprite editor. No DOM or dependencies.
 *
 * SpriteGif.encode({ width, height, frames, durationMs: 100 }) returns:
 * { bytes: Uint8Array, lossy, sourceColorCount, paletteSize, durationMs,
 *   width, height, frameCount }
 *
 * `frames` is an array of 1..64 Uint8Array/Uint8ClampedArray RGBA buffers.
 * Alpha < 128 is transparent; other alpha values become fully opaque.
 * RGB is exact for <=255 opaque colors across the WHOLE animation. Above that
 * limit, deterministic weighted median cut runs once for the whole animation.
 * Present pure black and pure white are always kept exact. No dithering or
 * per-frame palettes are used. `lossy` refers only to RGB quantization.
 *
 * GIF timing is rounded to 10 ms, with a 10 ms minimum. Input buffers are never
 * modified. Full-canvas frames use disposal 2 and transparent background 0,
 * including entirely transparent frames and repeated frames. Loop count is 0.
 * Format reference: https://www.w3.org/Graphics/GIF/spec-gif89a.txt
 */
(function (root) {
  'use strict';

  var MAX_FRAMES = 64;
  var MAX_TOTAL_PIXELS = 1048576;

  function checkOptions(options) {
    if (!options || typeof options !== 'object') {
      throw new TypeError('SpriteGif: options are required.');
    }
    var width = options.width;
    var height = options.height;
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width > 65535 || height > 65535) {
      throw new RangeError('SpriteGif: width and height must be integers from 1 to 65535.');
    }
    var frames = options.frames;
    if (!Array.isArray(frames) || frames.length < 1 || frames.length > MAX_FRAMES) {
      throw new RangeError('SpriteGif: provide between 1 and 64 RGBA frames.');
    }
    var pixels = width * height;
    if (pixels * frames.length > MAX_TOTAL_PIXELS) {
      throw new RangeError('SpriteGif: the animation exceeds 1048576 total pixels.');
    }
    for (var i = 0; i < frames.length; i++) {
      var frame = frames[i];
      var tag = Object.prototype.toString.call(frame);
      if (!ArrayBuffer.isView(frame) ||
          (tag !== '[object Uint8Array]' && tag !== '[object Uint8ClampedArray]')) {
        throw new TypeError('SpriteGif: each frame must be a Uint8Array or Uint8ClampedArray.');
      }
      if (frame.length !== pixels * 4) {
        throw new RangeError('SpriteGif: frame ' + (i + 1) + ' has an incorrect RGBA length.');
      }
    }
    var ms = options.durationMs === undefined ? 100 : options.durationMs;
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0 || ms > 655350) {
      throw new RangeError('SpriteGif: durationMs must be greater than 0 and at most 655350.');
    }
    return { width: width, height: height, frames: frames,
      pixels: pixels, delay: Math.max(1, Math.round(ms / 10)) };
  }

  function rgbKey(frame, offset) {
    return (frame[offset] << 16) | (frame[offset + 1] << 8) | frame[offset + 2];
  }

  function colorFromKey(key) {
    return [(key >>> 16) & 255, (key >>> 8) & 255, key & 255];
  }

  function makeBox(colors) {
    var lo = [255, 255, 255];
    var hi = [0, 0, 0];
    var weight = 0;
    var minKey = 0xffffff;
    for (var i = 0; i < colors.length; i++) {
      var c = colors[i];
      weight += c.weight;
      minKey = Math.min(minKey, c.key);
      for (var axis = 0; axis < 3; axis++) {
        lo[axis] = Math.min(lo[axis], c.rgb[axis]);
        hi[axis] = Math.max(hi[axis], c.rgb[axis]);
      }
    }
    var range = hi.map(function (v, i) { return v - lo[i]; });
    var axis = 0;
    if (range[1] > range[axis]) axis = 1;
    if (range[2] > range[axis]) axis = 2;
    return { colors: colors, weight: weight, axis: axis, minKey: minKey,
      score: colors.length > 1 ? range[axis] * weight : -1 };
  }

  function medianCut(colors, limit) {
    var boxes = colors.length ? [makeBox(colors)] : [];
    while (boxes.length < limit) {
      var best = -1;
      for (var i = 0; i < boxes.length; i++) {
        if (boxes[i].score < 0) continue;
        if (best < 0 || boxes[i].score > boxes[best].score ||
            (boxes[i].score === boxes[best].score && boxes[i].minKey < boxes[best].minKey)) {
          best = i;
        }
      }
      if (best < 0) break;
      var box = boxes[best];
      var axis = box.axis;
      box.colors.sort(function (a, b) { return a.rgb[axis] - b.rgb[axis] || a.key - b.key; });
      var accumulated = 0;
      var split = 0;
      do {
        accumulated += box.colors[split++].weight;
      } while (accumulated < box.weight / 2 && split < box.colors.length - 1);
      split = Math.min(split, box.colors.length - 1);
      boxes.splice(best, 1, makeBox(box.colors.slice(0, split)), makeBox(box.colors.slice(split)));
    }
    var means = [];
    for (var j = 0; j < boxes.length; j++) {
      var sums = [0, 0, 0];
      var b = boxes[j];
      for (var k = 0; k < b.colors.length; k++) {
        for (var channel = 0; channel < 3; channel++) {
          sums[channel] += b.colors[k].rgb[channel] * b.colors[k].weight;
        }
      }
      var r = Math.round(sums[0] / b.weight);
      var g = Math.round(sums[1] / b.weight);
      var blue = Math.round(sums[2] / b.weight);
      means.push((r << 16) | (g << 8) | blue);
    }
    // Centroid collisions do not consume additional palette slots.
    return Array.from(new Set(means)).sort(function (a, b) { return a - b; });
  }

  function buildPalette(frames) {
    var histogram = new Map();
    for (var f = 0; f < frames.length; f++) {
      var frame = frames[f];
      for (var p = 0; p < frame.length; p += 4) {
        if (frame[p + 3] < 128) continue;
        var key = rgbKey(frame, p);
        histogram.set(key, (histogram.get(key) || 0) + 1);
      }
    }
    var keys = Array.from(histogram.keys()).sort(function (a, b) { return a - b; });
    var reserved = [];
    if (histogram.has(0)) reserved.push(0);
    if (histogram.has(0xffffff)) reserved.push(0xffffff);
    var rest = keys.filter(function (key) { return key !== 0 && key !== 0xffffff; });
    var lossy = keys.length > 255;
    var opaqueKeys;
    if (!lossy) {
      opaqueKeys = reserved.concat(rest);
    } else {
      var colors = rest.map(function (key) {
        return { key: key, rgb: colorFromKey(key), weight: histogram.get(key) };
      });
      var means = medianCut(colors, 255 - reserved.length);
      opaqueKeys = reserved.concat(means.filter(function (key) { return reserved.indexOf(key) < 0; }));
    }
    var palette = [[0, 0, 0]].concat(opaqueKeys.map(colorFromKey));
    var lookup = new Map();
    for (var n = 0; n < opaqueKeys.length; n++) lookup.set(opaqueKeys[n], n + 1);
    if (lossy) {
      for (var c = 0; c < keys.length; c++) {
        var originalKey = keys[c];
        if (lookup.has(originalKey)) continue;
        var rgb = colorFromKey(originalKey);
        var nearest = 1;
        var distance = Infinity;
        for (var q = 1; q < palette.length; q++) {
          var dr = rgb[0] - palette[q][0];
          var dg = rgb[1] - palette[q][1];
          var db = rgb[2] - palette[q][2];
          var candidate = dr * dr + dg * dg + db * db;
          if (candidate < distance) {
            distance = candidate;
            nearest = q;
          }
        }
        lookup.set(originalKey, nearest);
      }
    }
    return { colors: palette, lookup: lookup, lossy: lossy, sourceColorCount: keys.length };
  }

  function lzw(indices) {
    var clearCode = 256;
    var endCode = 257;
    var nextCode = 258;
    var codeSize = 9;
    var dictionary = new Map();
    var bytes = [];
    var accumulator = 0;
    var bitCount = 0;

    function emit(code) {
      accumulator |= code << bitCount;
      bitCount += codeSize;
      while (bitCount >= 8) {
        bytes.push(accumulator & 255);
        accumulator >>>= 8;
        bitCount -= 8;
      }
      // The decoder is one dictionary entry behind the encoder. Grow AFTER
      // emitting this code, including the final prefix before the end code.
      if (nextCode >= (1 << codeSize) && codeSize < 12) codeSize++;
    }

    emit(clearCode);
    var prefix = indices[0];
    for (var i = 1; i < indices.length; i++) {
      var value = indices[i];
      var key = (prefix << 8) | value;
      var existing = dictionary.get(key);
      if (existing !== undefined) {
        prefix = existing;
      } else {
        emit(prefix);
        if (nextCode < 4096) {
          dictionary.set(key, nextCode++);
        } else {
          emit(clearCode);
          dictionary.clear();
          nextCode = 258;
          codeSize = 9;
        }
        prefix = value;
      }
    }
    emit(prefix);
    emit(endCode);
    if (bitCount > 0) bytes.push(accumulator & 255);
    return bytes;
  }

  function encode(options) {
    var input = checkOptions(options);
    var shared = buildPalette(input.frames);
    var bytes = [];
    function byte(value) { bytes.push(value & 255); }
    function word(value) { byte(value); byte(value >>> 8); }
    function ascii(value) {
      for (var i = 0; i < value.length; i++) byte(value.charCodeAt(i));
    }

    ascii('GIF89a');
    word(input.width);
    word(input.height);
    byte(0xf7); // 256-entry global table, 8-bit source channel resolution.
    byte(0);    // Background and transparency share index 0, never opaque black.
    byte(0);
    for (var c = 0; c < 256; c++) {
      var rgb = shared.colors[c] || [0, 0, 0];
      byte(rgb[0]); byte(rgb[1]); byte(rgb[2]);
    }
    byte(0x21); byte(0xff); byte(11); ascii('NETSCAPE2.0');
    byte(3); byte(1); word(0); byte(0); // Loop forever.

    for (var f = 0; f < input.frames.length; f++) {
      var frame = input.frames[f];
      var indices = new Uint8Array(input.pixels);
      for (var p = 0, pixel = 0; p < frame.length; p += 4, pixel++) {
        if (frame[p + 3] >= 128) indices[pixel] = shared.lookup.get(rgbKey(frame, p));
      }
      byte(0x21); byte(0xf9); byte(4); byte(0x09); // Disposal 2, transparency on.
      word(input.delay); byte(0); byte(0);
      byte(0x2c); word(0); word(0); word(input.width); word(input.height); byte(0);
      byte(8); // LZW minimum code size, matching the global 256-entry table.
      var data = lzw(indices);
      for (var offset = 0; offset < data.length; offset += 255) {
        var size = Math.min(255, data.length - offset);
        byte(size);
        for (var j = 0; j < size; j++) byte(data[offset + j]);
      }
      byte(0);
    }
    byte(0x3b);
    return {
      bytes: new Uint8Array(bytes),
      lossy: shared.lossy,
      sourceColorCount: shared.sourceColorCount,
      paletteSize: shared.colors.length,
      durationMs: input.delay * 10,
      width: input.width,
      height: input.height,
      frameCount: input.frames.length
    };
  }

  var api = Object.freeze({ encode: encode, version: '1.0.0',
    limits: Object.freeze({ maxFrames: MAX_FRAMES, maxTotalPixels: MAX_TOTAL_PIXELS }) });
  root.SpriteGif = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
