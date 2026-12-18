/* Pure Google Drive REST API v3 client + RFC1321 MD5 verifier. */
(function (root) {
  'use strict';

  var DEFAULT_API_BASE = 'https://www.googleapis.com/drive/v3';
  var DEFAULT_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
  var DEFAULT_TIMEOUT_MS = 25000;
  var META_FIELDS = 'id,name,mimeType,parents,size,md5Checksum,headRevisionId,version,modifiedTime,trashed';

  var MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  var MD5_K = new Uint32Array(64);
  for (var ki = 0; ki < 64; ki++) {
    MD5_K[ki] = Math.floor(Math.abs(Math.sin(ki + 1)) * 4294967296) >>> 0;
  }

  function makeError(code, message, details) {
    var error = new Error(message);
    error.code = code;
    if (details !== undefined) error.details = details;
    return error;
  }

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw makeError('INVALID_INPUT', 'Expected binary byte array.');
  }

  function md5Hex(input) {
    var src = toBytes(input);
    var len = src.length;
    var bitLen = len * 8;
    var paddedLen = (((len + 8) >> 6) + 1) << 6;
    var buf = new Uint8Array(paddedLen);
    buf.set(src);
    buf[len] = 0x80;
    var view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, bitLen >>> 0, true);
    view.setUint32(paddedLen - 4, Math.floor(bitLen / 4294967296) >>> 0, true);

    var a0 = 0x67452301;
    var b0 = 0xefcdab89;
    var c0 = 0x98badcfe;
    var d0 = 0x10325476;
    var m = new Uint32Array(16);

    for (var offset = 0; offset < paddedLen; offset += 64) {
      for (var j = 0; j < 16; j++) m[j] = view.getUint32(offset + j * 4, true);
      var A = a0, B = b0, C = c0, D = d0;
      for (var i = 0; i < 64; i++) {
        var F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        var sum = (A + F + MD5_K[i] + m[g]) >>> 0;
        var shift = MD5_S[i];
        var rot = ((sum << shift) | (sum >>> (32 - shift))) >>> 0;
        A = D;
        D = C;
        C = B;
        B = (B + rot) >>> 0;
      }
      a0 = (a0 + A) >>> 0;
      b0 = (b0 + B) >>> 0;
      c0 = (c0 + C) >>> 0;
      d0 = (d0 + D) >>> 0;
    }

    var out = new DataView(new ArrayBuffer(16));
    out.setUint32(0, a0, true);
    out.setUint32(4, b0, true);
    out.setUint32(8, c0, true);
    out.setUint32(12, d0, true);
    var hex = '';
    for (var b = 0; b < 16; b++) hex += out.getUint8(b).toString(16).padStart(2, '0');
    return hex;
  }

  function parseDriveId(urlText) {
    var parsed;
    try { parsed = new URL(urlText); } catch (e) { throw makeError('INVALID_URL', 'Drive 檔案連結格式不正確。'); }
    var match = parsed.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]+)(?:\/|$)/);
    if (parsed.hostname !== 'drive.google.com' || !match) {
      throw makeError('INVALID_URL', '無法從 manifest 取得有效的 Google Drive 檔案 ID。');
    }
    return match[1];
  }

  function parseFolderId(urlText) {
    var parsed;
    try { parsed = new URL(urlText); } catch (e) { throw makeError('INVALID_URL', 'Drive 資料夾連結格式不正確。'); }
    var match = parsed.pathname.match(/^\/drive\/folders\/([A-Za-z0-9_-]+)(?:\/|$)/);
    if (parsed.hostname !== 'drive.google.com' || !match) {
      throw makeError('INVALID_URL', '無法取得有效的 Google Drive 資料夾 ID。');
    }
    return match[1];
  }

  function assertFileId(fileId) {
    if (typeof fileId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(fileId)) {
      throw makeError('INVALID_ID', 'Drive 檔案 ID 無效。');
    }
  }

  function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = null;
    var reqInit = Object.assign({}, init);
    if (controller) {
      reqInit.signal = controller.signal;
      timer = setTimeout(function () { controller.abort(); }, timeoutMs || DEFAULT_TIMEOUT_MS);
    }
    return Promise.resolve().then(function () {
      return fetchImpl(url, reqInit);
    }).finally(function () {
      if (timer) clearTimeout(timer);
    });
  }

  async function readErrorMessage(response) {
    try {
      var data = await response.json();
      if (data && data.error && data.error.message) return data.error.message;
    } catch (e) { /* ignore non-JSON body */ }
    return 'HTTP ' + response.status;
  }

  async function mapHttpFailure(response, actionLabel) {
    var detail = await readErrorMessage(response);
    if (response.status === 401) return makeError('AUTH_EXPIRED', 'Google Drive 授權已過期，請重新登入。', { status: 401, detail: detail });
    if (response.status === 403) return makeError('PERMISSION_DENIED', '沒有權限存取此 Google Drive 檔案：' + detail, { status: 403, detail: detail });
    if (response.status === 404) return makeError('NOT_FOUND', '在 Google Drive 找不到指定原檔（可能已刪除或換帳號）。', { status: 404, detail: detail });
    return makeError('HTTP_ERROR', actionLabel + '失敗（' + detail + '）。', { status: response.status, detail: detail });
  }

  function validateExpectedMeta(meta, fileId, expected) {
    if (!meta || meta.id !== fileId) {
      throw makeError('TARGET_MISMATCH', '遠端回傳的檔案 ID 與預期不符。', { meta: meta, fileId: fileId });
    }
    if (meta.trashed) {
      throw makeError('TARGET_TRASHED', '目標檔案目前在 Google Drive 垃圾桶中，已停止寫入。', { meta: meta });
    }
    if (!expected) return;
    if (expected.filename && meta.name !== expected.filename) {
      throw makeError('TARGET_MISMATCH', '遠端檔名（' + meta.name + '）與預期（' + expected.filename + '）不符。', { meta: meta, expected: expected });
    }
    if (expected.mimeType && meta.mimeType !== expected.mimeType) {
      throw makeError('TARGET_MISMATCH', '遠端檔案類型（' + meta.mimeType + '）與預期（' + expected.mimeType + '）不符。', { meta: meta, expected: expected });
    }
    if (expected.folderId && (!Array.isArray(meta.parents) || meta.parents.indexOf(expected.folderId) < 0)) {
      throw makeError('TARGET_MISMATCH', '目標檔案不在預期的「動圖」資料夾內，已停止寫入。', { meta: meta, expected: expected });
    }
  }

  async function inspectFile(fileId, accessToken, expected, options) {
    assertFileId(fileId);
    if (!accessToken) throw makeError('AUTH_REQUIRED', '尚未登入 Google Drive。');
    var opts = options || {};
    var fetchImpl = opts.fetchImpl || root.fetch;
    var apiBase = opts.apiBase || DEFAULT_API_BASE;
    var url = apiBase + '/files/' + encodeURIComponent(fileId) +
      '?fields=' + encodeURIComponent(META_FIELDS) + '&supportsAllDrives=true';
    var response;
    try {
      response = await fetchWithTimeout(fetchImpl, url, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + accessToken }
      }, opts.timeoutMs);
    } catch (error) {
      throw makeError('NETWORK_ERROR', '檢查 Google Drive 原檔時連線失敗或逾時。', { cause: error });
    }
    if (!response.ok) throw await mapHttpFailure(response, '檢查 Drive 原檔');
    var meta = await response.json();
    validateExpectedMeta(meta, fileId, expected);
    return meta;
  }

  async function downloadFile(fileId, accessToken, options) {
    assertFileId(fileId);
    if (!accessToken) throw makeError('AUTH_REQUIRED', '尚未登入 Google Drive。');
    var opts = options || {};
    var fetchImpl = opts.fetchImpl || root.fetch;
    var apiBase = opts.apiBase || DEFAULT_API_BASE;
    var url = apiBase + '/files/' + encodeURIComponent(fileId) + '?alt=media&supportsAllDrives=true';
    var response;
    try {
      response = await fetchWithTimeout(fetchImpl, url, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + accessToken }
      }, opts.timeoutMs);
    } catch (error) {
      throw makeError('NETWORK_ERROR', '從 Google Drive 下載原檔時連線失敗或逾時。', { cause: error });
    }
    if (!response.ok) throw await mapHttpFailure(response, '下載 Drive 原檔');
    var buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }

  function verifyUploadedMeta(meta, fileId, expected, expectedSize, expectedMd5) {
    validateExpectedMeta(meta, fileId, expected);
    if (String(meta.size) !== String(expectedSize)) {
      throw makeError('VERIFICATION_FAILED', '遠端檔案大小驗證不符（遠端 ' + meta.size + ' bytes，預期 ' + expectedSize + ' bytes）。', { meta: meta });
    }
    if (!meta.md5Checksum || meta.md5Checksum.toLowerCase() !== expectedMd5) {
      throw makeError('VERIFICATION_FAILED', '遠端檔案 MD5 校驗不符，未標記為成功。', { meta: meta, expectedMd5: expectedMd5 });
    }
  }

  async function overwriteFile(fileId, inputBytes, mimeType, accessToken, options) {
    assertFileId(fileId);
    if (!accessToken) throw makeError('AUTH_REQUIRED', '尚未登入 Google Drive。');
    var bytes = toBytes(inputBytes);
    if (bytes.byteLength === 0) throw makeError('INVALID_INPUT', '檔案內容為空，拒絕寫入。');
    var opts = options || {};
    var fetchImpl = opts.fetchImpl || root.fetch;
    var uploadBase = opts.uploadBase || DEFAULT_UPLOAD_BASE;
    var expectedMd5 = md5Hex(bytes);
    var url = uploadBase + '/files/' + encodeURIComponent(fileId) +
      '?uploadType=media&fields=' + encodeURIComponent(META_FIELDS) + '&supportsAllDrives=true';

    var response;
    try {
      response = await fetchWithTimeout(fetchImpl, url, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer ' + accessToken,
          'Content-Type': mimeType
        },
        body: bytes
      }, opts.timeoutMs);
    } catch (error) {
      // Upload outcome is uncertain: inspect remote MD5 once before reporting.
      try {
        var inspected = await inspectFile(fileId, accessToken, opts.expected, opts);
        if (String(inspected.size) === String(bytes.byteLength) &&
            inspected.md5Checksum && inspected.md5Checksum.toLowerCase() === expectedMd5) {
          return Object.assign({}, inspected, { verified: true, recoveredAfterTimeout: true });
        }
      } catch (inspectError) { /* fall through to UNCERTAIN_TIMEOUT */ }
      throw makeError(
        'UNCERTAIN_TIMEOUT',
        '上傳連線中斷或逾時，已核查遠端尚未確認為新版本。請先確認網路後再檢查，不要盲目重複覆蓋。',
        { cause: error, expectedMd5: expectedMd5 }
      );
    }

    if (!response.ok) throw await mapHttpFailure(response, '覆蓋 Drive 原檔');
    var updated = await response.json();
    verifyUploadedMeta(updated, fileId, opts.expected, bytes.byteLength, expectedMd5);
    return Object.assign({}, updated, { verified: true, recoveredAfterTimeout: false });
  }

  var api = Object.freeze({
    parseDriveId: parseDriveId,
    parseFolderId: parseFolderId,
    md5Hex: md5Hex,
    inspectFile: inspectFile,
    downloadFile: downloadFile,
    overwriteFile: overwriteFile
  });
  root.DriveClient = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
