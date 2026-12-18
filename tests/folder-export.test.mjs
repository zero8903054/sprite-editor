import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FolderExport = require('../dist/folder-export.js');

function makeFakeDirHandle(name, initialPerm = 'granted') {
  const files = new Map();
  const subdirs = new Map();
  let permission = initialPerm;

  const handle = {
    kind: 'directory',
    name,
    _files: files,
    _subdirs: subdirs,
    _setPermission(next) { permission = next; },
    async queryPermission() { return permission; },
    async requestPermission() {
      if (permission === 'prompt') permission = 'granted';
      return permission;
    },
    async getDirectoryHandle(subName, opts = {}) {
      if (subdirs.has(subName)) return subdirs.get(subName);
      if (!opts.create) throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
      const child = makeFakeDirHandle(subName, 'granted');
      subdirs.set(subName, child);
      return child;
    },
    async getFileHandle(filename, opts = {}) {
      if (!files.has(filename) && !opts.create) {
        throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
      }
      return {
        kind: 'file',
        name: filename,
        async createWritable() {
          const chunks = [];
          return {
            async write(data) { chunks.push(data); },
            async close() { files.set(filename, chunks); }
          };
        }
      };
    }
  };
  return handle;
}

function makeMemoryStore() {
  const map = new Map();
  return {
    readRecord: async (key) => map.get(key) || null,
    writeRecord: async (record) => { map.set(record.key, record); },
    deleteRecord: async (key) => { map.delete(key); },
    _map: map
  };
}

test('FolderExport chooses a folder, remembers it in storage, and restores it across reloads', async () => {
  const store = makeMemoryStore();
  const rootDir = makeFakeDirHandle('動圖匯出');

  const manager1 = FolderExport.create({
    showDirectoryPicker: async () => rootDir,
    readRecord: store.readRecord,
    writeRecord: store.writeRecord,
    deleteRecord: store.deleteRecord
  });

  assert.equal(manager1.isSupported(), true);
  assert.equal(manager1.getState().hasFolder, false);

  const chosen = await manager1.chooseFolder();
  assert.equal(chosen.hasFolder, true);
  assert.equal(chosen.folderName, '動圖匯出');
  assert.equal(chosen.pathLabel, '動圖匯出');

  // Simulate reload with a fresh manager reading from the same persistent store
  rootDir._setPermission('prompt');
  const manager2 = FolderExport.create({
    showDirectoryPicker: async () => { throw new Error('should not prompt picker on restore'); },
    readRecord: store.readRecord,
    writeRecord: store.writeRecord,
    deleteRecord: store.deleteRecord
  });
  const restored = await manager2.restoreSavedFolder();
  assert.equal(restored.hasFolder, true);
  assert.equal(restored.folderName, '動圖匯出');
  assert.equal(restored.permission, 'prompt');

  // Exporting requests permission and writes bytes directly into remembered folder
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const writeResult = await manager2.writeFiles([{ filename: 'hero.png', bytes }]);
  assert.equal(writeResult.status, 'written');
  assert.equal(writeResult.written.length, 1);
  assert.equal(rootDir._files.has('hero.png'), true);
});

test('FolderExport creates a new subfolder inside selected folder and remembers the new path', async () => {
  const store = makeMemoryStore();
  const rootDir = makeFakeDirHandle('SpriteOutputs');

  const manager = FolderExport.create({
    showDirectoryPicker: async () => rootDir,
    readRecord: store.readRecord,
    writeRecord: store.writeRecord,
    deleteRecord: store.deleteRecord
  });

  await manager.chooseFolder();
  await assert.rejects(() => manager.createSubfolder('bad/name'), (err) => err.code === 'INVALID_FOLDER_NAME');
  await assert.rejects(() => manager.createSubfolder('..'), (err) => err.code === 'INVALID_FOLDER_NAME');

  const created = await manager.createSubfolder('01_吟遊詩人');
  assert.equal(created.folderName, '01_吟遊詩人');
  assert.equal(created.pathLabel, 'SpriteOutputs / 01_吟遊詩人');
  assert.equal(created.canGoRoot, true);
  assert.equal(rootDir._subdirs.has('01_吟遊詩人'), true);

  // Writes go into the newly created subfolder
  const subDir = rootDir._subdirs.get('01_吟遊詩人');
  await manager.writeFiles([{ filename: 'walk.gif', bytes: new Uint8Array([71, 73, 70]) }]);
  assert.equal(subDir._files.has('walk.gif'), true);

  // Can switch back to root folder cleanly
  const backRoot = await manager.resetToRoot();
  assert.equal(backRoot.pathLabel, 'SpriteOutputs');
  assert.equal(backRoot.canGoRoot, false);
});

test('FolderExport handles user cancelling folder picker and unsupported browsers gracefully', async () => {
  const store = makeMemoryStore();
  const cancelledMgr = FolderExport.create({
    showDirectoryPicker: async () => {
      const err = new Error('User aborted');
      err.name = 'AbortError';
      throw err;
    },
    readRecord: store.readRecord,
    writeRecord: store.writeRecord,
    deleteRecord: store.deleteRecord
  });
  await assert.rejects(() => cancelledMgr.chooseFolder(), (err) => err.code === 'PICKER_CANCELLED');

  const unsupportedMgr = FolderExport.create({
    showDirectoryPicker: null,
    readRecord: store.readRecord,
    writeRecord: store.writeRecord,
    deleteRecord: store.deleteRecord
  });
  assert.equal(unsupportedMgr.isSupported(), false);
  await assert.rejects(() => unsupportedMgr.chooseFolder(), (err) => err.code === 'FS_UNSUPPORTED');
});
