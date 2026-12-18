/*
 * Synchronous, browser-local sprite export. No network or Drive writes.
 *
 * SpriteExport.createFile({ format, frames, width, height, durationMs, filename })
 * returns { blob, bytes, filename, format, width, height, frameCount,
 *           durationMs, lossy }.
 * PNG is a horizontal sprite strip; returned width/height are PER-FRAME sizes.
 * GIF delegates palette, transparency, looping, and timing to SpriteGif.encode.
 * `lossy` follows that encoder's RGB-quantization flag; PNG always returns false.
 *
 * SpriteExport.createDrivePackage({ revision, characterId, characterName,
 *   directions, files }) accepts flat file items:
 *   { direction, driveId, originalFilename, mimeType, ...createFileResult }
 * and returns { blob, bytes, filename, format: 'json' }.
 * This prepares a package only. It never claims that Drive has been updated.
 */
(function (root) {
  'use strict';

  var MAX_FRAMES = 64;
  var MAX_TOTAL_PIXELS = 1048576;
  var DIRECTIONS = ['front', 'back', 'left', 'right'];
  // Divisible by three, so separately encoded chunks concatenate without
  // interior base64 padding. The small argument list avoids stack overflow.
  var BASE64_CHUNK_BYTES = 3 * 8192;

  function requireOptions(options) {
    if (!options || typeof options !== 'object') {
      throw new TypeError('SpriteExport: options are required.');
    }
  }

  function isByteArray(value) {
    var tag = Object.prototype.toString.call(value);
    return ArrayBuffer.isView(value) &&
      (tag === '[object Uint8Array]' || tag === '[object Uint8ClampedArray]');
  }

  function checkDimensions(width, height, frameCount) {
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width > 65535 || height > 65535) {
      throw new RangeError('SpriteExport: width and height must be integers from 1 to 65535.');
    }
    if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > MAX_FRAMES) {
      throw new RangeError('SpriteExport: provide between 1 and 64 frames.');
    }
    if (width * height * frameCount > MAX_TOTAL_PIXELS) {
      throw new RangeError('SpriteExport: the animation exceeds 1048576 total pixels.');
    }
  }

  function checkDuration(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 655350) {
      throw new RangeError('SpriteExport: durationMs must be greater than 0 and at most 655350.');
    }
    return value;
  }

  function requiredText(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new TypeError('SpriteExport: ' + label + ' must be a nonempty string.');
    }
    return value;
  }

  function exportFilename(value, format) {
    var name = value === undefined ? 'sprite' : requiredText(value, 'filename');
    if (/[\x00-\x1f\x7f/\\]/.test(name)) {
      throw new TypeError('SpriteExport: filename must be a file name without path separators or control characters.');
    }
    return name.replace(/\.(png|gif)$/i, '') + '.' + format;
  }

  function decodeBase64(value) {
    if (typeof root.atob !== 'function') throw new Error('SpriteExport: base64 decoding is unavailable.');
    var binary = root.atob(value);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function encodeBase64(bytes) {
    if (typeof root.btoa !== 'function') throw new Error('SpriteExport: base64 encoding is unavailable.');
    var chunks = [];
    for (var start = 0; start < bytes.length; start += BASE64_CHUNK_BYTES) {
      var chunk = bytes.subarray(start, Math.min(start + BASE64_CHUNK_BYTES, bytes.length));
      chunks.push(root.btoa(String.fromCharCode.apply(null, chunk)));
    }
    return chunks.join('');
  }

  function encodePng(frames, width, height) {
    if (!root.document || typeof root.document.createElement !== 'function') {
      throw new Error('SpriteExport: PNG encoding requires a browser canvas.');
    }
    var canvas = root.document.createElement('canvas');
    canvas.width = width * frames.length;
    canvas.height = height;
    var context = canvas.getContext('2d');
    if (!context) throw new Error('SpriteExport: a 2D canvas is unavailable.');
    context.imageSmoothingEnabled = false;
    for (var i = 0; i < frames.length; i++) {
      var image = context.createImageData(width, height);
      image.data.set(frames[i]);
      context.putImageData(image, i * width, 0);
    }
    // Stay in the user's click call stack: no toBlob callback or await here.
    var dataUrl = canvas.toDataURL('image/png');
    var prefix = 'data:image/png;base64,';
    if (typeof dataUrl !== 'string' || dataUrl.slice(0, prefix.length).toLowerCase() !== prefix) {
      throw new Error('SpriteExport: the browser could not encode this PNG canvas.');
    }
    return decodeBase64(dataUrl.slice(prefix.length));
  }

  function createFile(options) {
    requireOptions(options);
    var format = typeof options.format === 'string' ? options.format.toLowerCase() : '';
    if (format !== 'png' && format !== 'gif') {
      throw new TypeError('SpriteExport: format must be png or gif.');
    }
    var frames = options.frames;
    if (!Array.isArray(frames)) throw new TypeError('SpriteExport: frames must be an array.');
    var width = options.width;
    var height = options.height;
    checkDimensions(width, height, frames.length);
    for (var i = 0; i < frames.length; i++) {
      if (!isByteArray(frames[i])) {
        throw new TypeError('SpriteExport: each frame must be a Uint8Array or Uint8ClampedArray.');
      }
      if (frames[i].length !== width * height * 4) {
        throw new RangeError('SpriteExport: frame ' + (i + 1) + ' has an incorrect RGBA length.');
      }
    }
    var durationMs = checkDuration(options.durationMs === undefined ? 100 : options.durationMs);
    var filename = exportFilename(options.filename, format);
    var bytes;
    var lossy = false;
    if (format === 'png') {
      bytes = encodePng(frames, width, height);
    } else {
      if (!root.SpriteGif || typeof root.SpriteGif.encode !== 'function') {
        throw new Error('SpriteExport: load SpriteGif before exporting GIF files.');
      }
      var encoded = root.SpriteGif.encode({
        width: width, height: height, frames: frames, durationMs: durationMs
      });
      bytes = encoded.bytes;
      durationMs = encoded.durationMs;
      lossy = Boolean(encoded.lossy);
    }
    return {
      blob: new root.Blob([bytes], { type: 'image/' + format }),
      bytes: bytes,
      filename: filename,
      format: format,
      width: width,
      height: height,
      frameCount: frames.length,
      durationMs: durationMs,
      lossy: lossy
    };
  }

  function createDrivePackage(options) {
    requireOptions(options);
    var revision = options.revision;
    if (!((typeof revision === 'string' && revision.trim().length > 0) ||
        (typeof revision === 'number' && Number.isFinite(revision)))) {
      throw new TypeError('SpriteExport: revision must be a nonempty string or finite number.');
    }
    var characterId = requiredText(options.characterId, 'characterId');
    if (!/^[A-Za-z0-9_-]+$/.test(characterId)) {
      throw new TypeError('SpriteExport: characterId must contain only ASCII letters, digits, underscores, or hyphens.');
    }
    var characterName = requiredText(options.characterName, 'characterName');
    if (!Array.isArray(options.directions) || options.directions.length < 1 || options.directions.length > 4) {
      throw new RangeError('SpriteExport: directions must contain between one and four directions.');
    }
    var directions = options.directions.slice();
    var selectedDirections = new Set();
    directions.forEach(function (direction) {
      if (DIRECTIONS.indexOf(direction) < 0 || selectedDirections.has(direction)) {
        throw new TypeError('SpriteExport: directions must be unique front, back, left, or right values.');
      }
      selectedDirections.add(direction);
    });
    if (!Array.isArray(options.files) || options.files.length === 0) {
      throw new TypeError('SpriteExport: files must be a nonempty array.');
    }
    var driveIds = new Set();
    var directionTypes = new Set();
    var coveredDirections = new Set();
    var files = options.files.map(function (file) {
      if (!file || typeof file !== 'object') throw new TypeError('SpriteExport: each file must be an object.');
      if (!selectedDirections.has(file.direction)) {
        throw new TypeError('SpriteExport: every file must belong to a selected direction.');
      }
      var driveId = requiredText(file.driveId, 'driveId');
      if (!/^[A-Za-z0-9_-]+$/.test(driveId) || driveIds.has(driveId)) {
        throw new TypeError('SpriteExport: each file needs a distinct, valid Drive file ID.');
      }
      var originalFilename = requiredText(file.originalFilename, 'originalFilename');
      var mimeType = file.mimeType;
      if (mimeType !== 'image/png' && mimeType !== 'image/gif') {
        throw new TypeError('SpriteExport: file mimeType must be image/png or image/gif.');
      }
      if (file.format !== undefined && file.format !== mimeType.slice(6)) {
        throw new TypeError('SpriteExport: file format and mimeType do not match.');
      }
      var directionType = file.direction + ':' + mimeType;
      if (directionTypes.has(directionType)) {
        throw new TypeError('SpriteExport: a direction may contain only one file of each format.');
      }
      checkDimensions(file.width, file.height, file.frameCount);
      checkDuration(file.durationMs);
      if (!isByteArray(file.bytes) || file.bytes.length === 0) {
        throw new TypeError('SpriteExport: each file needs its nonempty encoded bytes.');
      }
      driveIds.add(driveId);
      directionTypes.add(directionType);
      coveredDirections.add(file.direction);
      return {
        direction: file.direction,
        driveId: driveId,
        originalFilename: originalFilename,
        mimeType: mimeType,
        width: file.width,
        height: file.height,
        frameCount: file.frameCount,
        durationMs: file.durationMs,
        base64: encodeBase64(file.bytes)
      };
    });
    if (coveredDirections.size !== selectedDirections.size) {
      throw new TypeError('SpriteExport: every selected direction needs at least one file.');
    }
    var payload = {
      schema: 'sprite-drive-overwrite-v1',
      createdAtISO: new Date().toISOString(),
      state: 'prepared-not-uploaded',
      revision: revision,
      characterId: characterId,
      characterName: characterName,
      directions: directions,
      files: files
    };
    var bytes = new root.TextEncoder().encode(JSON.stringify(payload, null, 2));
    return {
      blob: new root.Blob([bytes], { type: 'application/json;charset=utf-8' }),
      bytes: bytes,
      filename: 'drive-overwrite_' + characterId + '_' + directions.join('-') + '.json',
      format: 'json'
    };
  }

  var api = Object.freeze({ createFile: createFile, createDrivePackage: createDrivePackage });
  root.SpriteExport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
