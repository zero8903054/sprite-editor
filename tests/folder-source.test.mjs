import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FolderSource = require('../dist/folder-source.js');

function makeFakeSourceDir(name, entries, initialPerm = 'granted') {
  let permission = initialPerm;
  return {
    kind: 'directory',
    name,
    _setPermission(next) { permission = next; },
    async queryPermission() { return permission; },
    async requestPermission() {
      if (permission === 'prompt') permission = 'granted';
      return permission;
    },
    async *entries() {
      for (const item of entries) {
        if (item.kind === 'directory') {
          yield [item.name, { kind: 'directory', name: item.name }];
        } else {
          yield [item.name, {
            kind: 'file',
            name: item.name,
            async getFile() {
              const bytes = item.bytes || new Uint8Array([1, 2, 3]);
              return {
                name: item.name,
                size: bytes.byteLength,
                lastModified: item.lastModified || 1000,
                type: item.name.endsWith('.gif') ? 'image/gif' : 'image/png',
                async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }
              };
            }
          }];
        }
      }
    }
  };
}

function makeMemoryStore() {
  const map = new Map();
  return {
    readRecord: async (k) => map.get(k) || null,
    writeRecord: async (v) => { map.set(v.key, v); },
    deleteRecord: async (k) => { map.delete(k); }
  };
}

test('detectStripGrid parses 48px strips (7/8/9 frames), arbitrary square strips, and single frames', () => {
  assert.deepEqual(FolderSource.detectStripGrid(384, 48), { frameWidth: 48, frameHeight: 48, frameCount: 8 });
  assert.deepEqual(FolderSource.detectStripGrid(336, 48), { frameWidth: 48, frameHeight: 48, frameCount: 7 });
  assert.deepEqual(FolderSource.detectStripGrid(432, 48), { frameWidth: 48, frameHeight: 48, frameCount: 9 });
  assert.deepEqual(FolderSource.detectStripGrid(256, 64), { frameWidth: 64, frameHeight: 64, frameCount: 4 });
  assert.deepEqual(FolderSource.detectStripGrid(120, 80), { frameWidth: 120, frameHeight: 80, frameCount: 1 });
  assert.throws(() => FolderSource.detectStripGrid(0, 48));
});

test('FolderSource opens a folder, filters and naturally sorts PNG/GIF files, and persists handle', async () => {
  const store = makeMemoryStore();
  const dir = makeFakeSourceDir('測試圖庫', [
    { kind: 'file', name: '10_hero.png' },
    { kind: 'file', name: '2_hero.png' },
    { kind: 'file', name: 'notes.txt' },
    { kind: 'directory', name: 'nested' },
    { kind: 'file', name: '1_hero.gif' },
    { kind: 'file', name: '.DS_Store' }
  ]);

  const src = FolderSource.create({
    showDirectoryPicker: async () => dir,
    readRecord: store.readRecord,
    writeRecord: store.writeRecord,
    deleteRecord: store.deleteRecord
  });

  const state = await src.openFolder();
  assert.equal(state.folderName, '測試圖庫');
  assert.deepEqual(
    src.getFiles().map((f) => f.name),
    ['1_hero.gif', '2_hero.png', '10_hero.png']
  );

  // Filter to PNG only
  src.setFilter('png');
  assert.deepEqual(src.getFiles().map((f) => f.name), ['2_hero.png', '10_hero.png']);

  // Filter to GIF only
  src.setFilter('gif');
  assert.deepEqual(src.getFiles().map((f) => f.name), ['1_hero.gif']);

  // Read file payload
  const loaded = await src.readFile(0);
  assert.equal(loaded.name, '1_hero.gif');
  assert.equal(loaded.format, 'gif');
  assert.ok(loaded.bytes instanceof Uint8Array);

  // Restore saved handle after simulated reload
  const src2 = FolderSource.create({
    showDirectoryPicker: async () => { throw new Error('unexpected'); },
    readRecord: store.readRecord,
    writeRecord: store.writeRecord,
    deleteRecord: store.deleteRecord
  });
  const restored = await src2.restoreSavedFolder();
  assert.equal(restored.hasSavedFolder, true);
  assert.equal(restored.folderName, '測試圖庫');
});

test('FolderSource supports fallback FileList (webkitdirectory) sorting and filtering', () => {
  const src = FolderSource.create({ showDirectoryPicker: null });
  const fakeFiles = [
    { name: 'b.png', size: 10, lastModified: 1, async arrayBuffer() { return new ArrayBuffer(10); } },
    { name: 'readme.md', size: 5, lastModified: 1, async arrayBuffer() { return new ArrayBuffer(5); } },
    { name: 'a.png', size: 12, lastModified: 2, async arrayBuffer() { return new ArrayBuffer(12); } }
  ];
  const state = src.openFromFileList(fakeFiles, '上傳資料夾');
  assert.equal(state.folderName, '上傳資料夾');
  assert.deepEqual(src.getFiles().map((f) => f.name), ['a.png', 'b.png']);
});
