import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const DriveClient = require('../dist/drive-client.js');
const DriveSync = require('../dist/drive-sync.js');

const FOLDER_ID = '10zk7fcTqHM3rzHQALTsjDm-W0oUqX43W';

function makeManifest() {
  return {
    revision: 'stable_v2_original_body_mirrored_sides',
    frame_duration_ms: 100,
    drive_folder_url: `https://drive.google.com/drive/folders/${FOLDER_ID}`,
    direction_labels: { front: '正面', left: '左向', right: '右向', back: '背面' },
    characters: [
      {
        id: 'c01_t1_f',
        name: '吟遊詩人・初階・女',
        directions: {
          front: {
            filename: '01_吟遊詩人_1_初階_女_正面_步行.png',
            png_url: 'https://drive.google.com/file/d/id_front_png/view',
            gif_url: 'https://drive.google.com/file/d/id_front_gif/view'
          },
          left: {
            filename: '01_吟遊詩人_1_初階_女_左_步行.png',
            png_url: 'https://drive.google.com/file/d/id_left_png/view',
            gif_url: 'https://drive.google.com/file/d/id_left_gif/view'
          },
          right: {
            filename: '01_吟遊詩人_1_初階_女_右_步行.png',
            png_url: 'https://drive.google.com/file/d/id_right_png/view',
            gif_url: 'https://drive.google.com/file/d/id_right_gif/view'
          }
        }
      }
    ]
  };
}

function makeFakeRecord(canonical, frameCount = 8, dirty = true) {
  const manifest = makeManifest();
  const character = manifest.characters[0];
  const frames = Array.from({ length: frameCount }, (_, i) => {
    const arr = new Uint8ClampedArray(48 * 48 * 4);
    arr[0] = i + 1;
    arr[3] = 255;
    return arr;
  });
  return {
    key: `${character.id}:${canonical}`,
    storageKey: `${manifest.revision}:${character.id}:${canonical}`,
    character,
    canonical,
    dirty,
    doc: { frames },
    remoteMeta: null
  };
}

function fakeMakeExport(record, direction, format) {
  const asset = record.character.directions[direction];
  const base = asset.filename.replace(/\.png$/i, '');
  const bytes = new TextEncoder().encode(`${direction}:${format}:frames=${record.doc.frames.length}`);
  return {
    bytes,
    blob: new Blob([bytes], { type: `image/${format}` }),
    filename: `${base}.${format}`,
    format,
    width: 48,
    height: 48,
    frameCount: record.doc.frames.length,
    durationMs: 100,
    lossy: false
  };
}

test('saveRecord updates 2 files for front and persists verified remote baseline for 9-frame edits', async () => {
  const manifest = makeManifest();
  const record = makeFakeRecord('front', 9, true);
  const baselines = new Map();
  const uploaded = [];

  const mockClient = {
    parseDriveId: DriveClient.parseDriveId,
    parseFolderId: DriveClient.parseFolderId,
    md5Hex: DriveClient.md5Hex,
    async inspectFile(fileId, _tok, expected) {
      return {
        id: fileId,
        name: expected.filename,
        mimeType: expected.mimeType,
        parents: [FOLDER_ID],
        md5Checksum: 'old-md5',
        headRevisionId: 'rev-1',
        version: '1',
        modifiedTime: '2026-12-18T00:00:00Z',
        trashed: false
      };
    },
    async overwriteFile(fileId, bytes, mimeType, _tok, opts) {
      uploaded.push({ fileId, mimeType, len: bytes.byteLength });
      return {
        id: fileId,
        name: opts.expected.filename,
        mimeType,
        parents: [FOLDER_ID],
        size: String(bytes.byteLength),
        md5Checksum: crypto.createHash('md5').update(bytes).digest('hex'),
        headRevisionId: 'rev-2',
        version: '2',
        modifiedTime: '2026-12-18T02:00:00Z',
        verified: true,
        recoveredAfterTimeout: false
      };
    }
  };

  const result = await DriveSync.saveRecord(record, manifest, {
    accessToken: 'tok-ok',
    client: mockClient,
    makeExport: fakeMakeExport,
    readBaseline: async (k) => baselines.get(k) || null,
    writeBaseline: async (entry) => baselines.set(entry.key, entry)
  });

  assert.equal(result.status, 'verified');
  assert.equal(result.files.length, 2);
  assert.deepEqual(uploaded.map((u) => u.fileId), ['id_front_png', 'id_front_gif']);
  assert.equal(baselines.has(record.storageKey), true);
  assert.equal(baselines.get(record.storageKey).frameCount, 9);
  assert.equal(baselines.get(record.storageKey).remoteMeta.png.headRevisionId, 'rev-2');
});

test('saveRecord updates 4 mirrored files for left/right and reports partial success accurately if 3rd fails', async () => {
  const manifest = makeManifest();
  const record = makeFakeRecord('left', 7, true);
  const baselines = new Map();

  const mockClient = {
    parseDriveId: DriveClient.parseDriveId,
    parseFolderId: DriveClient.parseFolderId,
    md5Hex: DriveClient.md5Hex,
    async inspectFile(fileId, _tok, expected) {
      return {
        id: fileId,
        name: expected.filename,
        mimeType: expected.mimeType,
        parents: [FOLDER_ID],
        md5Checksum: 'old-md5',
        headRevisionId: 'rev-1',
        version: '1',
        modifiedTime: '2026-12-18T00:00:00Z',
        trashed: false
      };
    },
    async overwriteFile(fileId, bytes, mimeType, _tok, opts) {
      if (fileId === 'id_right_png') {
        const err = new Error('Simulated 503');
        err.code = 'HTTP_ERROR';
        throw err;
      }
      return {
        id: fileId,
        name: opts.expected.filename,
        mimeType,
        parents: [FOLDER_ID],
        size: String(bytes.byteLength),
        md5Checksum: crypto.createHash('md5').update(bytes).digest('hex'),
        headRevisionId: 'rev-2',
        version: '2',
        modifiedTime: '2026-12-18T02:00:00Z',
        verified: true
      };
    }
  };

  const result = await DriveSync.saveRecord(record, manifest, {
    accessToken: 'tok-ok',
    client: mockClient,
    makeExport: fakeMakeExport,
    readBaseline: async (k) => baselines.get(k) || null,
    writeBaseline: async (entry) => baselines.set(entry.key, entry)
  });

  assert.equal(result.status, 'partial');
  assert.equal(result.files.length, 4);
  assert.deepEqual(
    result.files.map((f) => [f.driveId, f.status]),
    [
      ['id_left_png', 'verified'],
      ['id_left_gif', 'verified'],
      ['id_right_png', 'failed'],
      ['id_right_gif', 'verified']
    ]
  );
  // Partial failure must NOT mark local baseline as fully synced
  assert.equal(baselines.has(record.storageKey), false);
});

test('saveRecord detects external remote modification conflict and allows explicit force overwrite', async () => {
  const manifest = makeManifest();
  const record = makeFakeRecord('front', 8, true);
  const existingBaseline = {
    key: record.storageKey,
    remoteMeta: {
      'id_front_png': { headRevisionId: 'rev-known', md5Checksum: 'md5-known' },
      'id_front_gif': { headRevisionId: 'rev-known-gif', md5Checksum: 'md5-known-gif' }
    }
  };
  let patchCount = 0;

  const mockClient = {
    parseDriveId: DriveClient.parseDriveId,
    parseFolderId: DriveClient.parseFolderId,
    md5Hex: DriveClient.md5Hex,
    async inspectFile(fileId, _tok, expected) {
      return {
        id: fileId,
        name: expected.filename,
        mimeType: expected.mimeType,
        parents: [FOLDER_ID],
        md5Checksum: fileId === 'id_front_png' ? 'md5-changed-externally' : 'md5-known-gif',
        headRevisionId: fileId === 'id_front_png' ? 'rev-newer' : 'rev-known-gif',
        version: '9',
        modifiedTime: '2026-12-18T05:00:00Z',
        trashed: false
      };
    },
    async overwriteFile(fileId, bytes, mimeType, _tok, opts) {
      patchCount++;
      return {
        id: fileId,
        name: opts.expected.filename,
        mimeType,
        parents: [FOLDER_ID],
        size: String(bytes.byteLength),
        md5Checksum: crypto.createHash('md5').update(bytes).digest('hex'),
        headRevisionId: 'rev-10',
        version: '10',
        modifiedTime: '2026-12-18T05:05:00Z',
        verified: true
      };
    }
  };

  const blocked = await DriveSync.saveRecord(record, manifest, {
    accessToken: 'tok-ok',
    client: mockClient,
    makeExport: fakeMakeExport,
    readBaseline: async () => existingBaseline,
    writeBaseline: async () => {}
  });
  assert.equal(blocked.status, 'conflict');
  assert.equal(patchCount, 0);

  const forced = await DriveSync.saveRecord(record, manifest, {
    accessToken: 'tok-ok',
    forceOverwrite: true,
    client: mockClient,
    makeExport: fakeMakeExport,
    readBaseline: async () => existingBaseline,
    writeBaseline: async () => {}
  });
  assert.equal(forced.status, 'verified');
  assert.equal(patchCount, 2);
});

test('checkRemoteLatest preserves dirty local draft instead of silently overwriting', async () => {
  const manifest = makeManifest();
  const record = makeFakeRecord('front', 8, true);
  const remoteBytes = new Uint8Array([1, 2, 3, 4]);
  const remoteMd5 = crypto.createHash('md5').update(remoteBytes).digest('hex');

  const mockClient = {
    parseDriveId: DriveClient.parseDriveId,
    parseFolderId: DriveClient.parseFolderId,
    md5Hex: DriveClient.md5Hex,
    async inspectFile(fileId, _tok, expected) {
      return {
        id: fileId,
        name: expected.filename,
        mimeType: expected.mimeType,
        parents: [FOLDER_ID],
        md5Checksum: remoteMd5,
        headRevisionId: 'rev-remote-new',
        modifiedTime: '2026-12-18T06:00:00Z',
        trashed: false
      };
    },
    async downloadFile() {
      return remoteBytes;
    }
  };

  const check = await DriveSync.checkRemoteLatest(record, manifest, {
    accessToken: 'tok-ok',
    client: mockClient,
    readBaseline: async () => ({ key: record.storageKey, pngMd5: 'old-local-md5' })
  });
  assert.equal(check.status, 'draft-conflict');
  assert.equal(check.remoteMd5, remoteMd5);
  assert.deepEqual(check.pngBytes, remoteBytes);

  const unchangedCheck = await DriveSync.checkRemoteLatest(record, manifest, {
    accessToken: 'tok-ok',
    client: mockClient,
    readBaseline: async () => null,
    isSameAsBaseline: async () => true
  });
  assert.equal(unchangedCheck.status, 'up-to-date');
});
