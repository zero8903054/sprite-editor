import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const DriveClient = require('../dist/drive-client.js');

const FOLDER_ID = '10zk7fcTqHM3rzHQALTsjDm-W0oUqX43W';

test('parseDriveId extracts valid Drive file IDs and rejects non-Drive URLs', () => {
  assert.equal(
    DriveClient.parseDriveId('https://drive.google.com/file/d/1amNM0_IDqvcGR7SIMUpU2KcBR9oCdJpG/view?usp=drivesdk'),
    '1amNM0_IDqvcGR7SIMUpU2KcBR9oCdJpG'
  );
  assert.throws(() => DriveClient.parseDriveId('https://evil.example/file/d/1amNM0_IDqvcGR7SIMUpU2KcBR9oCdJpG/view'));
  assert.throws(() => DriveClient.parseDriveId('https://drive.google.com/drive/folders/10zk7fcTqHM3rzHQALTsjDm-W0oUqX43W'));
});

test('parseFolderId extracts valid Drive folder IDs', () => {
  assert.equal(
    DriveClient.parseFolderId(`https://drive.google.com/drive/folders/${FOLDER_ID}`),
    FOLDER_ID
  );
  assert.throws(() => DriveClient.parseFolderId('https://drive.google.com/file/d/abc123/view'));
});

test('md5Hex matches Node crypto MD5 across empty, ASCII, and binary payloads', () => {
  const samples = [
    new Uint8Array([]),
    new TextEncoder().encode('abc'),
    new TextEncoder().encode('The quick brown fox jumps over the lazy dog'),
    Uint8Array.from({ length: 4099 }, (_, i) => (i * 31 + 17) & 255)
  ];
  for (const sample of samples) {
    const expected = crypto.createHash('md5').update(sample).digest('hex');
    assert.equal(DriveClient.md5Hex(sample), expected);
  }
});

test('inspectFile verifies ID, filename, MIME, folder parent, and rejects trashed or mismatched targets', async () => {
  const goodMeta = {
    id: 'file123',
    name: '01_吟遊詩人_1_初階_女_正面_步行.png',
    mimeType: 'image/png',
    parents: [FOLDER_ID],
    size: '1024',
    md5Checksum: 'd41d8cd98f00b204e9800998ecf8427e',
    headRevisionId: 'rev-1',
    version: '3',
    modifiedTime: '2026-12-18T00:00:00.000Z',
    trashed: false
  };
  const okFetch = async (url, init) => {
    assert.match(url, /\/files\/file123\?/);
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.Authorization, 'Bearer tok-1');
    return new Response(JSON.stringify(goodMeta), { status: 200 });
  };
  const inspected = await DriveClient.inspectFile(
    'file123',
    'tok-1',
    { filename: goodMeta.name, mimeType: 'image/png', folderId: FOLDER_ID },
    { fetchImpl: okFetch }
  );
  assert.equal(inspected.id, 'file123');
  assert.equal(inspected.headRevisionId, 'rev-1');

  const wrongParentFetch = async () => new Response(JSON.stringify({ ...goodMeta, parents: ['other-folder'] }), { status: 200 });
  await assert.rejects(
    () => DriveClient.inspectFile('file123', 'tok-1', { filename: goodMeta.name, mimeType: 'image/png', folderId: FOLDER_ID }, { fetchImpl: wrongParentFetch }),
    (err) => err.code === 'TARGET_MISMATCH'
  );

  const trashedFetch = async () => new Response(JSON.stringify({ ...goodMeta, trashed: true }), { status: 200 });
  await assert.rejects(
    () => DriveClient.inspectFile('file123', 'tok-1', { filename: goodMeta.name, mimeType: 'image/png', folderId: FOLDER_ID }, { fetchImpl: trashedFetch }),
    (err) => err.code === 'TARGET_TRASHED'
  );
});

test('overwriteFile PATCHes media in-place and verifies returned ID, parents, size, and MD5', async () => {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const expectedMd5 = crypto.createHash('md5').update(bytes).digest('hex');
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, bodyLength: init.body?.byteLength });
    return new Response(JSON.stringify({
      id: 'file123',
      name: '01_吟遊詩人_1_初階_女_正面_步行.png',
      mimeType: 'image/png',
      parents: [FOLDER_ID],
      size: String(bytes.byteLength),
      md5Checksum: expectedMd5,
      headRevisionId: 'rev-2',
      version: '4',
      modifiedTime: '2026-12-18T01:00:00.000Z',
      trashed: false
    }), { status: 200 });
  };
  const result = await DriveClient.overwriteFile(
    'file123',
    bytes,
    'image/png',
    'tok-1',
    {
      fetchImpl,
      expected: { filename: '01_吟遊詩人_1_初階_女_正面_步行.png', mimeType: 'image/png', folderId: FOLDER_ID }
    }
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'PATCH');
  assert.match(calls[0].url, /\/upload\/drive\/v3\/files\/file123\?uploadType=media/);
  assert.equal(result.verified, true);
  assert.equal(result.md5Checksum, expectedMd5);
  assert.equal(result.headRevisionId, 'rev-2');
});

test('overwriteFile checks remote MD5 after timeout instead of blindly retrying', async () => {
  const bytes = new Uint8Array([71, 73, 70, 56, 57, 97, 9, 8, 7]);
  const expectedMd5 = crypto.createHash('md5').update(bytes).digest('hex');
  let step = 0;
  const fetchVerifiedAfterTimeout = async (url, init) => {
    step++;
    if (step === 1) {
      assert.equal(init.method, 'PATCH');
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }
    assert.equal(init.method, 'GET');
    return new Response(JSON.stringify({
      id: 'gif123',
      name: '01_吟遊詩人_1_初階_女_正面_步行.gif',
      mimeType: 'image/gif',
      parents: [FOLDER_ID],
      size: String(bytes.byteLength),
      md5Checksum: expectedMd5,
      headRevisionId: 'rev-9',
      version: '9',
      modifiedTime: '2026-12-18T01:02:00.000Z',
      trashed: false
    }), { status: 200 });
  };
  const recovered = await DriveClient.overwriteFile(
    'gif123',
    bytes,
    'image/gif',
    'tok-1',
    {
      fetchImpl: fetchVerifiedAfterTimeout,
      expected: { filename: '01_吟遊詩人_1_初階_女_正面_步行.gif', mimeType: 'image/gif', folderId: FOLDER_ID }
    }
  );
  assert.equal(recovered.verified, true);
  assert.equal(recovered.recoveredAfterTimeout, true);

  let step2 = 0;
  const fetchUncertainAfterTimeout = async (url, init) => {
    step2++;
    if (step2 === 1) {
      const err = new Error('network timeout');
      err.name = 'AbortError';
      throw err;
    }
    return new Response(JSON.stringify({
      id: 'gif123',
      name: '01_吟遊詩人_1_初階_女_正面_步行.gif',
      mimeType: 'image/gif',
      parents: [FOLDER_ID],
      size: '999',
      md5Checksum: '00000000000000000000000000000000',
      headRevisionId: 'rev-1',
      version: '1',
      modifiedTime: '2026-12-18T00:00:00.000Z',
      trashed: false
    }), { status: 200 });
  };
  await assert.rejects(
    () => DriveClient.overwriteFile('gif123', bytes, 'image/gif', 'tok-1', {
      fetchImpl: fetchUncertainAfterTimeout,
      expected: { filename: '01_吟遊詩人_1_初階_女_正面_步行.gif', mimeType: 'image/gif', folderId: FOLDER_ID }
    }),
    (err) => err.code === 'UNCERTAIN_TIMEOUT'
  );
});
