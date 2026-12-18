/* Local folder selection, subfolder creation, and persistent export handle via File System Access API. */
(function (root) {
  'use strict';

  var DEFAULT_KEY = 'default-export-folder';
  var DEFAULT_NAME_PREF_KEY = 'sprite-editor-export-original-name-v1';
  var INVALID_FOLDER_CHARS = /[<>:"/\\|?*\x00-\x1f\x7f]/;

  function makeError(code, message) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  function sanitizeFolderName(raw, maxLen) {
    var name = String(raw || '').trim();
    if (!name || name === '.' || name === '..' || INVALID_FOLDER_CHARS.test(name)) {
      throw makeError('INVALID_FOLDER_NAME', '資料夾名稱不可為空白、.、.. 或包含 / \\ : * ? " < > | 等字元。');
    }
    if (name.length > (maxLen || 80)) {
      throw makeError('INVALID_FOLDER_NAME', '資料夾名稱過長，請縮短至 ' + (maxLen || 80) + ' 字以內。');
    }
    return name;
  }

  async function queryHandlePermission(handle) {
    if (!handle || typeof handle.queryPermission !== 'function') return 'granted';
    try {
      return await handle.queryPermission({ mode: 'readwrite' });
    } catch (e) {
      return 'prompt';
    }
  }

  async function ensureHandlePermission(handle) {
    if (!handle) throw makeError('NO_FOLDER', '尚未選擇匯出資料夾。');
    var current = await queryHandlePermission(handle);
    if (current === 'granted') return 'granted';
    if (typeof handle.requestPermission !== 'function') return 'granted';
    var next = await handle.requestPermission({ mode: 'readwrite' });
    if (next !== 'granted') {
      throw makeError('PERMISSION_DENIED', '未授與此資料夾的寫入權限，無法直接寫入檔案。');
    }
    return next;
  }

  function create(options) {
    var opts = options || {};
    var config = Object.assign({
      savedFolderKey: DEFAULT_KEY,
      useOriginalFilenameStorageKey: DEFAULT_NAME_PREF_KEY,
      useOriginalFilenameByDefault: true,
      maxFolderNameLength: 80
    }, opts.config || {});

    var hasPickerOpt = Object.prototype.hasOwnProperty.call(opts, 'showDirectoryPicker');
    var pickerFn = hasPickerOpt
      ? opts.showDirectoryPicker
      : (typeof root.showDirectoryPicker === 'function' ? root.showDirectoryPicker.bind(root) : null);
    var readRecord = opts.readRecord || (async function () { return null; });
    var writeRecord = opts.writeRecord || (async function () {});
    var deleteRecord = opts.deleteRecord || (async function () {});
    var storage = opts.storage || (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);

    var rootHandle = null;
    var currentHandle = null;
    var segments = [];
    var permission = 'prompt';
    var listeners = new Set();

    function isSupported() {
      return typeof pickerFn === 'function';
    }

    function getUseOriginalFilename() {
      if (!storage) return Boolean(config.useOriginalFilenameByDefault);
      try {
        var raw = storage.getItem(config.useOriginalFilenameStorageKey);
        if (raw === null) return Boolean(config.useOriginalFilenameByDefault);
        return raw === '1';
      } catch (e) {
        return Boolean(config.useOriginalFilenameByDefault);
      }
    }

    function setUseOriginalFilename(value) {
      var next = Boolean(value);
      if (storage) {
        try { storage.setItem(config.useOriginalFilenameStorageKey, next ? '1' : '0'); } catch (e) { /* ignore */ }
      }
      emit();
      return next;
    }

    function getState() {
      return {
        supported: isSupported(),
        hasFolder: Boolean(currentHandle),
        folderName: currentHandle ? currentHandle.name : '',
        pathLabel: segments.length ? segments.join(' / ') : (currentHandle ? currentHandle.name : ''),
        permission: currentHandle ? permission : 'none',
        canGoRoot: Boolean(rootHandle && currentHandle && rootHandle !== currentHandle),
        useOriginalFilename: getUseOriginalFilename()
      };
    }

    function emit() {
      var snap = getState();
      listeners.forEach(function (fn) {
        try { fn(snap); } catch (e) { /* ignore */ }
      });
    }

    async function persistCurrent() {
      if (!currentHandle) return;
      await writeRecord({
        key: config.savedFolderKey,
        handle: currentHandle,
        rootHandle: rootHandle || currentHandle,
        segments: segments.slice(),
        updatedAt: Date.now()
      });
    }

    async function restoreSavedFolder() {
      var saved = null;
      try { saved = await readRecord(config.savedFolderKey); } catch (e) { saved = null; }
      if (saved && saved.handle && saved.handle.kind === 'directory') {
        currentHandle = saved.handle;
        rootHandle = (saved.rootHandle && saved.rootHandle.kind === 'directory') ? saved.rootHandle : saved.handle;
        segments = Array.isArray(saved.segments) && saved.segments.length ? saved.segments.slice() : [currentHandle.name];
        permission = await queryHandlePermission(currentHandle);
      } else {
        rootHandle = null;
        currentHandle = null;
        segments = [];
        permission = 'none';
      }
      emit();
      return getState();
    }

    async function chooseFolder() {
      if (!isSupported()) {
        throw makeError('FS_UNSUPPORTED', '此瀏覽器不支援直接選擇本機資料夾（建議使用 Chrome 或 Edge）。');
      }
      var picked;
      try {
        var pickerOpts = { id: 'sprite-editor-export', mode: 'readwrite' };
        if (currentHandle) pickerOpts.startIn = currentHandle;
        try {
          picked = await pickerFn(pickerOpts);
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;
          picked = await pickerFn({ id: 'sprite-editor-export', mode: 'readwrite' });
        }
      } catch (error) {
        if (error && error.name === 'AbortError') {
          throw makeError('PICKER_CANCELLED', '已取消選擇資料夾。');
        }
        throw makeError('PICKER_FAILED', '無法開啟資料夾選擇視窗：' + ((error && error.message) || '未知錯誤'));
      }
      rootHandle = picked;
      currentHandle = picked;
      segments = [picked.name];
      permission = await queryHandlePermission(currentHandle);
      await persistCurrent();
      emit();
      return getState();
    }

    async function createSubfolder(rawName) {
      var name = sanitizeFolderName(rawName, config.maxFolderNameLength);
      if (!currentHandle) {
        await chooseFolder();
      }
      permission = await ensureHandlePermission(currentHandle);
      var child;
      try {
        child = await currentHandle.getDirectoryHandle(name, { create: true });
      } catch (error) {
        throw makeError('CREATE_FOLDER_FAILED', '建立資料夾失敗：' + ((error && error.message) || '請確認寫入權限。'));
      }
      currentHandle = child;
      segments = segments.concat([child.name]);
      permission = await queryHandlePermission(currentHandle);
      await persistCurrent();
      emit();
      return getState();
    }

    async function resetToRoot() {
      if (!rootHandle) return getState();
      currentHandle = rootHandle;
      segments = [rootHandle.name];
      permission = await queryHandlePermission(currentHandle);
      await persistCurrent();
      emit();
      return getState();
    }

    async function useDirectoryHandle(handle) {
      if (!handle || handle.kind !== 'directory') {
        throw makeError('NO_FOLDER', '無效的資料夾控制代碼。');
      }
      permission = await ensureHandlePermission(handle);
      rootHandle = handle;
      currentHandle = handle;
      segments = [handle.name];
      await persistCurrent();
      emit();
      return getState();
    }

    async function clearSavedFolder() {
      rootHandle = null;
      currentHandle = null;
      segments = [];
      permission = 'none';
      try { await deleteRecord(config.savedFolderKey); } catch (e) { /* ignore */ }
      emit();
      return getState();
    }

    async function writeFiles(files) {
      if (!Array.isArray(files) || files.length === 0) {
        throw makeError('INVALID_INPUT', '沒有可寫入的檔案。');
      }
      if (!currentHandle) {
        throw makeError('NO_FOLDER', '尚未選擇匯出資料夾。');
      }
      permission = await ensureHandlePermission(currentHandle);
      var written = [];
      var failed = [];
      for (var i = 0; i < files.length; i++) {
        var item = files[i];
        try {
          var fileHandle = await currentHandle.getFileHandle(item.filename, { create: true });
          var writable = await fileHandle.createWritable();
          await writable.write(item.bytes);
          await writable.close();
          written.push({ filename: item.filename, size: item.bytes.byteLength });
        } catch (error) {
          failed.push({ filename: item.filename, message: (error && error.message) || '寫入失敗' });
        }
      }
      await persistCurrent();
      emit();
      return {
        status: failed.length === 0 ? 'written' : written.length > 0 ? 'partial' : 'failed',
        folderPath: getState().pathLabel,
        written: written,
        failed: failed
      };
    }

    function onChange(listener) {
      listeners.add(listener);
      return function () { listeners.delete(listener); };
    }

    return Object.freeze({
      isSupported: isSupported,
      restoreSavedFolder: restoreSavedFolder,
      chooseFolder: chooseFolder,
      useDirectoryHandle: useDirectoryHandle,
      createSubfolder: createSubfolder,
      resetToRoot: resetToRoot,
      clearSavedFolder: clearSavedFolder,
      writeFiles: writeFiles,
      getUseOriginalFilename: getUseOriginalFilename,
      setUseOriginalFilename: setUseOriginalFilename,
      getState: getState,
      onChange: onChange
    });
  }

  var api = Object.freeze({ create: create, sanitizeFolderName: sanitizeFolderName });
  root.FolderExport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
