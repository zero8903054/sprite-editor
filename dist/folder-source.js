/* Local folder reader for browsing, filtering, and decoding PNG strips & GIF animations. */
(function (root) {
  'use strict';

  var DEFAULT_SOURCE_KEY = 'default-source-folder';
  var DEFAULT_MAX_FRAMES = 64;
  var DEFAULT_MAX_PIXELS = 1048576;

  function makeError(code, message) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  function naturalCompare(a, b) {
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  }

  function formatFromName(filename) {
    var lower = String(filename || '').toLowerCase();
    if (lower.endsWith('.png')) return 'png';
    if (lower.endsWith('.gif')) return 'gif';
    return '';
  }

  function detectStripGrid(width, height, maxFrames, maxTotalPixels) {
    var frameLimit = maxFrames || DEFAULT_MAX_FRAMES;
    var pixelLimit = maxTotalPixels || DEFAULT_MAX_PIXELS;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw makeError('INVALID_DIMENSIONS', '圖片尺寸無效。');
    }
    if (width * height > pixelLimit) {
      throw makeError('IMAGE_TOO_LARGE', '圖片像素總數超過編輯器上限（' + pixelLimit + ' px）。');
    }
    if (height === 48 && width % 48 === 0) {
      var count48 = width / 48;
      if (count48 >= 1 && count48 <= frameLimit) {
        return { frameWidth: 48, frameHeight: 48, frameCount: count48 };
      }
    }
    if (width % height === 0) {
      var countSquare = width / height;
      if (countSquare >= 1 && countSquare <= frameLimit) {
        return { frameWidth: height, frameHeight: height, frameCount: countSquare };
      }
    }
    return { frameWidth: width, frameHeight: height, frameCount: 1 };
  }

  async function decodePngBytes(bytes, maxFrames, maxTotalPixels) {
    var blob = new Blob([bytes], { type: 'image/png' });
    var url = URL.createObjectURL(blob);
    var img;
    try {
      img = await new Promise(function (resolve, reject) {
        var image = new Image();
        image.onload = function () { resolve(image); };
        image.onerror = function () { reject(makeError('DECODE_FAILED', '無法解碼 PNG 圖片。')); };
        image.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var grid = detectStripGrid(w, h, maxFrames, maxTotalPixels);
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    var frames = [];
    for (var i = 0; i < grid.frameCount; i++) {
      frames.push(ctx.getImageData(i * grid.frameWidth, 0, grid.frameWidth, grid.frameHeight).data.slice());
    }
    return { width: grid.frameWidth, height: grid.frameHeight, frames: frames, durationMs: 100 };
  }

  async function decodeGifBytes(bytes, maxFrames, maxTotalPixels) {
    if (typeof root.ImageDecoder !== 'function') {
      throw makeError('GIF_DECODE_UNSUPPORTED', '此瀏覽器不支援直接解碼 GIF，請改用 Chrome／Edge 或開啟 PNG 精靈圖。');
    }
    var decoder = new root.ImageDecoder({ data: bytes, type: 'image/gif' });
    try {
      await decoder.tracks.ready;
      var track = decoder.tracks.selectedTrack;
      var total = Math.min(track.frameCount || 1, maxFrames || DEFAULT_MAX_FRAMES);
      var frames = [];
      var width = 0;
      var height = 0;
      var durationMs = 100;
      var canvas = null;
      var ctx = null;
      for (var i = 0; i < total; i++) {
        var result = await decoder.decode({ frameIndex: i });
        var vframe = result.image;
        try {
          if (!canvas) {
            width = vframe.displayWidth || vframe.codedWidth;
            height = vframe.displayHeight || vframe.codedHeight;
            if (width * height * total > (maxTotalPixels || DEFAULT_MAX_PIXELS)) {
              throw makeError('IMAGE_TOO_LARGE', 'GIF 像素總數超過編輯器上限。');
            }
            canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (vframe.duration && vframe.duration > 0) {
              durationMs = Math.max(20, Math.round(vframe.duration / 1000));
            }
          }
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(vframe, 0, 0, width, height);
          frames.push(ctx.getImageData(0, 0, width, height).data.slice());
        } finally {
          vframe.close();
        }
      }
      if (!frames.length) throw makeError('DECODE_FAILED', 'GIF 不包含有效影格。');
      return { width: width, height: height, frames: frames, durationMs: durationMs };
    } finally {
      try { decoder.close(); } catch (e) { /* ignore */ }
    }
  }

  async function decodeLoadedFile(loaded, config) {
    var maxFrames = (config && config.maxFrames) || DEFAULT_MAX_FRAMES;
    var maxPixels = (config && config.maxTotalPixels) || DEFAULT_MAX_PIXELS;
    if (loaded.format === 'gif') return decodeGifBytes(loaded.bytes, maxFrames, maxPixels);
    return decodePngBytes(loaded.bytes, maxFrames, maxPixels);
  }

  function create(options) {
    var opts = options || {};
    var config = Object.assign({
      savedSourceFolderKey: DEFAULT_SOURCE_KEY,
      maxFrames: DEFAULT_MAX_FRAMES,
      maxTotalPixels: DEFAULT_MAX_PIXELS
    }, opts.config || {});

    var hasPickerOpt = Object.prototype.hasOwnProperty.call(opts, 'showDirectoryPicker');
    var pickerFn = hasPickerOpt
      ? opts.showDirectoryPicker
      : (typeof root.showDirectoryPicker === 'function' ? root.showDirectoryPicker.bind(root) : null);
    var readRecord = opts.readRecord || (async function () { return null; });
    var writeRecord = opts.writeRecord || (async function () {});
    var deleteRecord = opts.deleteRecord || (async function () {});

    var dirHandle = null;
    var folderName = '';
    var allEntries = [];
    var filter = 'all';
    var listeners = new Set();

    function isSupported() { return typeof pickerFn === 'function'; }

    function getFiles() {
      if (filter === 'all') return allEntries.slice();
      return allEntries.filter(function (entry) { return entry.format === filter; });
    }

    function getState() {
      return {
        supported: isSupported(),
        hasSavedFolder: Boolean(dirHandle),
        active: Boolean(folderName),
        folderName: folderName,
        filter: filter,
        totalCount: allEntries.length,
        filteredCount: getFiles().length
      };
    }

    function emit() {
      var snap = getState();
      listeners.forEach(function (fn) {
        try { fn(snap); } catch (e) { /* ignore */ }
      });
    }

    async function ensureReadPermission(handle) {
      if (!handle || typeof handle.queryPermission !== 'function') return 'granted';
      var perm = await handle.queryPermission({ mode: 'read' });
      if (perm === 'granted') return 'granted';
      if (typeof handle.requestPermission !== 'function') return 'granted';
      var next = await handle.requestPermission({ mode: 'read' });
      if (next !== 'granted') throw makeError('PERMISSION_DENIED', '未授與讀取資料夾的權限。');
      return next;
    }

    async function scanDirectory(handle) {
      await ensureReadPermission(handle);
      var collected = [];
      for await (var pair of handle.entries()) {
        var name = pair[0];
        var entry = pair[1];
        if (!entry || entry.kind !== 'file' || name.startsWith('.')) continue;
        var format = formatFromName(name);
        if (!format) continue;
        collected.push({
          id: 'dir:' + handle.name + ':' + name,
          name: name,
          format: format,
          handle: entry,
          file: null
        });
      }
      collected.sort(function (a, b) { return naturalCompare(a.name, b.name); });
      allEntries = collected;
      folderName = handle.name;
    }

    async function restoreSavedFolder() {
      var saved = null;
      try { saved = await readRecord(config.savedSourceFolderKey); } catch (e) { saved = null; }
      if (saved && saved.handle && saved.handle.kind === 'directory') {
        dirHandle = saved.handle;
        folderName = saved.handle.name || saved.folderName || '';
      } else {
        dirHandle = null;
      }
      emit();
      return getState();
    }

    async function openFolder() {
      if (!isSupported()) {
        throw makeError('FS_UNSUPPORTED', '此瀏覽器不支援直接讀取資料夾，將改用檔案選取器。');
      }
      var picked;
      try {
        var pickerOpts = { id: 'sprite-editor-source', mode: 'read' };
        if (dirHandle) pickerOpts.startIn = dirHandle;
        try {
          picked = await pickerFn(pickerOpts);
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;
          picked = await pickerFn({ id: 'sprite-editor-source', mode: 'read' });
        }
      } catch (error) {
        if (error && error.name === 'AbortError') throw makeError('PICKER_CANCELLED', '已取消開啟資料夾。');
        throw makeError('PICKER_FAILED', '無法開啟資料夾：' + ((error && error.message) || '未知錯誤'));
      }
      dirHandle = picked;
      await scanDirectory(dirHandle);
      try {
        await writeRecord({
          key: config.savedSourceFolderKey,
          handle: dirHandle,
          folderName: dirHandle.name,
          updatedAt: Date.now()
        });
      } catch (e) { /* ignore persistence failure */ }
      emit();
      return getState();
    }

    async function reloadFiles() {
      if (!dirHandle) throw makeError('NO_FOLDER', '尚未開啟任何資料夾。');
      await scanDirectory(dirHandle);
      emit();
      return getState();
    }

    function openFromFileList(fileList, label) {
      var list = Array.from(fileList || []);
      var inferredName = label || '';
      if (!inferredName && list.length && list[0].webkitRelativePath) {
        inferredName = list[0].webkitRelativePath.split('/')[0] || '本機資料夾';
      }
      var collected = [];
      for (var i = 0; i < list.length; i++) {
        var f = list[i];
        var rel = f.webkitRelativePath || f.name;
        if (rel.split('/').length > 2) continue; // Only top-level files in chosen folder
        if (f.name.startsWith('.')) continue;
        var format = formatFromName(f.name);
        if (!format) continue;
        collected.push({
          id: 'file:' + (inferredName || 'local') + ':' + f.name,
          name: f.name,
          format: format,
          handle: null,
          file: f
        });
      }
      collected.sort(function (a, b) { return naturalCompare(a.name, b.name); });
      dirHandle = null;
      folderName = inferredName || '本機資料夾';
      allEntries = collected;
      emit();
      return getState();
    }

    function setFilter(nextFilter) {
      if (nextFilter !== 'all' && nextFilter !== 'png' && nextFilter !== 'gif') return getState();
      filter = nextFilter;
      emit();
      return getState();
    }

    async function readFile(index) {
      var files = getFiles();
      if (!Number.isInteger(index) || index < 0 || index >= files.length) {
        throw makeError('INDEX_OUT_OF_RANGE', '找不到指定檔案。');
      }
      var item = files[index];
      var fileObj = item.file || await item.handle.getFile();
      var buffer = await fileObj.arrayBuffer();
      return {
        id: item.id,
        name: item.name,
        format: item.format,
        size: fileObj.size,
        lastModified: fileObj.lastModified || 0,
        bytes: new Uint8Array(buffer)
      };
    }

    async function clearSavedFolder() {
      dirHandle = null;
      folderName = '';
      allEntries = [];
      try { await deleteRecord(config.savedSourceFolderKey); } catch (e) { /* ignore */ }
      emit();
      return getState();
    }

    function onChange(listener) {
      listeners.add(listener);
      return function () { listeners.delete(listener); };
    }

    return Object.freeze({
      isSupported: isSupported,
      restoreSavedFolder: restoreSavedFolder,
      openFolder: openFolder,
      reloadFiles: reloadFiles,
      openFromFileList: openFromFileList,
      setFilter: setFilter,
      getFiles: getFiles,
      readFile: readFile,
      getDirectoryHandle: function () { return dirHandle; },
      clearSavedFolder: clearSavedFolder,
      getState: getState,
      onChange: onChange
    });
  }

  var api = Object.freeze({
    create: create,
    detectStripGrid: detectStripGrid,
    naturalCompare: naturalCompare,
    decodeLoadedFile: decodeLoadedFile
  });
  root.FolderSource = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
