/* Multi-file Drive overwrite orchestrator, conflict checker, and remote baseline sync. */
(function (root) {
  'use strict';

  var inFlightKeys = new Set();

  function makeError(code, message, details) {
    var error = new Error(message);
    error.code = code;
    if (details !== undefined) error.details = details;
    return error;
  }

  function directionsForRecord(record) {
    return record.canonical === 'left' ? ['left', 'right'] : [record.canonical];
  }

  function buildTargets(record, manifest, makeExport, client) {
    var apiClient = client || root.DriveClient;
    var folderId = apiClient.parseFolderId(manifest.drive_folder_url);
    var directions = directionsForRecord(record);
    var seenIds = new Set();
    var targets = [];

    for (var d = 0; d < directions.length; d++) {
      var direction = directions[d];
      var asset = record.character.directions[direction];
      if (!asset) throw makeError('TARGET_MISSING', 'manifest 缺少方向設定：' + direction);
      var formats = ['png', 'gif'];
      for (var f = 0; f < formats.length; f++) {
        var format = formats[f];
        var driveId = apiClient.parseDriveId(asset[format + '_url']);
        if (seenIds.has(driveId)) {
          throw makeError('DUPLICATE_TARGET', 'manifest 偵測到重複的 Drive 檔案 ID：' + driveId);
        }
        seenIds.add(driveId);
        var exported = makeExport(record, direction, format, true);
        targets.push({
          direction: direction,
          directionLabel: (manifest.direction_labels && manifest.direction_labels[direction]) || direction,
          format: format,
          mimeType: format === 'png' ? 'image/png' : 'image/gif',
          driveId: driveId,
          folderId: folderId,
          filename: exported.filename,
          file: exported,
          bytes: exported.bytes,
          expectedMd5: apiClient.md5Hex(exported.bytes)
        });
      }
    }
    return targets;
  }

  function hasRemoteConflict(knownEntry, remoteMeta) {
    if (!knownEntry || !remoteMeta) return false;
    if (knownEntry.headRevisionId && remoteMeta.headRevisionId &&
        knownEntry.headRevisionId !== remoteMeta.headRevisionId) {
      return true;
    }
    if (knownEntry.md5Checksum && remoteMeta.md5Checksum &&
        knownEntry.md5Checksum.toLowerCase() !== remoteMeta.md5Checksum.toLowerCase()) {
      return true;
    }
    return false;
  }

  function cloneStatuses(list) {
    return list.map(function (item) { return Object.assign({}, item); });
  }

  async function saveRecord(record, manifest, options) {
    var opts = options || {};
    var client = opts.client || root.DriveClient;
    var makeExport = opts.makeExport;
    var accessToken = opts.accessToken;
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};

    if (!record || !manifest || typeof makeExport !== 'function') {
      throw makeError('INVALID_INPUT', '缺少儲存所需的角色文件或匯出函式。');
    }
    if (!accessToken) {
      throw makeError('AUTH_REQUIRED', '請先登入 Google Drive 再執行覆蓋儲存。');
    }
    if (inFlightKeys.has(record.storageKey)) {
      throw makeError('DUPLICATE_SUBMIT', '這組動畫正在覆蓋 Google Drive 中，請等待完成。');
    }

    inFlightKeys.add(record.storageKey);
    try {
      var targets = buildTargets(record, manifest, makeExport, client);
      var existingBaseline = typeof opts.readBaseline === 'function'
        ? await opts.readBaseline(record.storageKey)
        : null;
      var knownRemoteMap = (existingBaseline && existingBaseline.remoteMeta) || {};

      var statuses = targets.map(function (t) {
        return {
          direction: t.direction,
          directionLabel: t.directionLabel,
          format: t.format,
          driveId: t.driveId,
          filename: t.filename,
          status: 'pending',
          message: '等待檢查原檔…',
          remoteMeta: null
        };
      });
      onProgress(cloneStatuses(statuses));

      // Phase 1: Inspect every target against manifest allowlist & external version changes.
      var conflicts = [];
      for (var i = 0; i < targets.length; i++) {
        var target = targets[i];
        statuses[i].status = 'checking';
        statuses[i].message = '檢查遠端原檔 ID、資料夾與版本…';
        onProgress(cloneStatuses(statuses));

        var remoteMeta;
        try {
          remoteMeta = await client.inspectFile(target.driveId, accessToken, {
            filename: target.filename,
            mimeType: target.mimeType,
            folderId: target.folderId
          }, opts.clientOptions);
        } catch (error) {
          statuses[i].status = 'failed';
          statuses[i].message = error.message || '遠端檢查失敗';
          statuses[i].errorCode = error.code || 'INSPECT_FAILED';
          onProgress(cloneStatuses(statuses));
          return {
            status: 'failed',
            files: cloneStatuses(statuses),
            errorCode: error.code || 'INSPECT_FAILED',
            message: '寫入前驗證失敗，尚未更動任何 Google Drive 檔案。'
          };
        }

        statuses[i].remoteMeta = remoteMeta;
        var knownForFile = knownRemoteMap[target.driveId] ||
          (target.direction === record.canonical && target.format === 'png' ? knownRemoteMap.png : null);
        if (!opts.forceOverwrite && hasRemoteConflict(knownForFile, remoteMeta)) {
          statuses[i].status = 'conflict';
          statuses[i].message = '偵測到遠端檔案於 ' + (remoteMeta.modifiedTime || '未知時間') + ' 有外部更新';
          conflicts.push({ target: target, remoteMeta: remoteMeta, known: knownForFile });
        } else {
          statuses[i].status = 'checked';
          statuses[i].message = '前置驗證通過，準備覆蓋';
        }
        onProgress(cloneStatuses(statuses));
      }

      if (conflicts.length > 0) {
        return {
          status: 'conflict',
          files: cloneStatuses(statuses),
          conflicts: conflicts,
          message: '偵測到 Google Drive 原檔在本次編輯後曾被外部修改，已暫停覆蓋。'
        };
      }

      // Phase 2: Sequential in-place PATCH + post-upload verification.
      var verifiedCount = 0;
      var uncertainCount = 0;
      var newRemoteMeta = {};
      var canonicalPngTarget = null;
      var canonicalPngMeta = null;

      for (var j = 0; j < targets.length; j++) {
        var item = targets[j];
        statuses[j].status = 'uploading';
        statuses[j].message = '正在覆蓋原檔並驗證 MD5…';
        onProgress(cloneStatuses(statuses));

        try {
          var updated = await client.overwriteFile(
            item.driveId,
            item.bytes,
            item.mimeType,
            accessToken,
            Object.assign({}, opts.clientOptions, {
              expected: {
                filename: item.filename,
                mimeType: item.mimeType,
                folderId: item.folderId
              }
            })
          );
          verifiedCount++;
          statuses[j].status = 'verified';
          statuses[j].remoteMeta = updated;
          statuses[j].message = updated.recoveredAfterTimeout
            ? '連線逾時後已核查遠端 MD5 相符（已驗證）'
            : '已覆蓋原檔並通過 ID／大小／MD5 驗證';
          newRemoteMeta[item.driveId] = {
            id: updated.id,
            headRevisionId: updated.headRevisionId || '',
            version: updated.version || '',
            md5Checksum: updated.md5Checksum || '',
            size: updated.size || '',
            modifiedTime: updated.modifiedTime || ''
          };
          if (item.direction === record.canonical && item.format === 'png') {
            canonicalPngTarget = item;
            canonicalPngMeta = newRemoteMeta[item.driveId];
          }
        } catch (error) {
          var isUncertain = error && error.code === 'UNCERTAIN_TIMEOUT';
          if (isUncertain) uncertainCount++;
          statuses[j].status = isUncertain ? 'uncertain' : 'failed';
          statuses[j].errorCode = (error && error.code) || 'UPLOAD_FAILED';
          statuses[j].message = (error && error.message) || '覆蓋失敗';
        }
        onProgress(cloneStatuses(statuses));
      }

      var finalStatus = verifiedCount === targets.length
        ? 'verified'
        : verifiedCount > 0
          ? 'partial'
          : uncertainCount > 0
            ? 'uncertain'
            : 'failed';

      var baselineEntry = null;
      if (finalStatus === 'verified' && canonicalPngTarget) {
        newRemoteMeta.png = canonicalPngMeta;
        baselineEntry = {
          key: record.storageKey,
          characterId: record.character.id,
          canonical: record.canonical,
          frameCount: record.doc.frames.length,
          pngBytes: canonicalPngTarget.bytes.slice().buffer,
          pngMd5: canonicalPngMeta.md5Checksum || canonicalPngTarget.expectedMd5,
          savedAt: Date.now(),
          remoteMeta: newRemoteMeta
        };
        if (typeof opts.writeBaseline === 'function') {
          await opts.writeBaseline(baselineEntry);
        }
      }

      var summaryMessage = finalStatus === 'verified'
        ? '全部 ' + targets.length + ' 個原檔已覆蓋並驗證完成（原檔 ID、名稱與資料夾維持不變）。'
        : finalStatus === 'partial'
          ? '部分成功：' + verifiedCount + ' / ' + targets.length + ' 個原檔已驗證，其餘失敗。請檢視下方逐檔狀態。'
          : finalStatus === 'uncertain'
            ? '上傳過程發生逾時且遠端核查未確認為新版，請檢查網路與檔案狀態後再決定是否重試。'
            : '覆蓋失敗，請檢視下方錯誤訊息；本機修改仍完整保留。';

      return {
        status: finalStatus,
        files: cloneStatuses(statuses),
        targets: targets,
        baseline: baselineEntry,
        message: summaryMessage
      };
    } finally {
      inFlightKeys.delete(record.storageKey);
    }
  }

  async function checkRemoteLatest(record, manifest, options) {
    var opts = options || {};
    var client = opts.client || root.DriveClient;
    var accessToken = opts.accessToken;
    if (!accessToken) throw makeError('AUTH_REQUIRED', '請先登入 Google Drive 才能檢查遠端最新版本。');

    var folderId = client.parseFolderId(manifest.drive_folder_url);
    var asset = record.character.directions[record.canonical];
    var driveId = client.parseDriveId(asset.png_url);
    var expected = { filename: asset.filename, mimeType: 'image/png', folderId: folderId };

    var remoteMeta = await client.inspectFile(driveId, accessToken, expected, opts.clientOptions);
    var existingBaseline = typeof opts.readBaseline === 'function'
      ? await opts.readBaseline(record.storageKey)
      : null;

    var localKnownMd5 = (existingBaseline && existingBaseline.pngMd5) || opts.localPngMd5 || '';
    var remoteMd5 = (remoteMeta.md5Checksum || '').toLowerCase();
    if (localKnownMd5 && remoteMd5 && localKnownMd5.toLowerCase() === remoteMd5) {
      return {
        status: 'up-to-date',
        remoteMeta: remoteMeta,
        remoteMd5: remoteMd5,
        message: '目前畫面已是 Google Drive 最新版本。'
      };
    }

    var pngBytes = await client.downloadFile(driveId, accessToken, opts.clientOptions);
    var downloadedMd5 = client.md5Hex(pngBytes);
    var matchesPixels = typeof opts.isSameAsBaseline === 'function' ? await opts.isSameAsBaseline(pngBytes) : false;
    if ((localKnownMd5 && localKnownMd5.toLowerCase() === downloadedMd5) || matchesPixels) {
      return {
        status: 'up-to-date',
        remoteMeta: remoteMeta,
        remoteMd5: downloadedMd5,
        message: record.dirty
          ? '目前底圖與 Google Drive 最新版本一致（已保留你的未儲存草稿）。'
          : '目前畫面已是 Google Drive 最新版本。'
      };
    }

    var baselineEntry = {
      key: record.storageKey,
      characterId: record.character.id,
      canonical: record.canonical,
      pngBytes: pngBytes.slice().buffer,
      pngMd5: downloadedMd5,
      savedAt: Date.now(),
      remoteMeta: (function () {
        var map = {};
        map[driveId] = {
          id: remoteMeta.id,
          headRevisionId: remoteMeta.headRevisionId || '',
          version: remoteMeta.version || '',
          md5Checksum: downloadedMd5,
          size: remoteMeta.size || String(pngBytes.byteLength),
          modifiedTime: remoteMeta.modifiedTime || ''
        };
        map.png = map[driveId];
        return map;
      })()
    };

    if (record.dirty) {
      return {
        status: 'draft-conflict',
        remoteMeta: remoteMeta,
        remoteMd5: downloadedMd5,
        pngBytes: pngBytes,
        baseline: baselineEntry,
        message: 'Google Drive 有不同版本，但本機仍有未儲存草稿。已保留你的草稿，請選擇是否套用 Drive 最新版。'
      };
    }

    return {
      status: 'remote-newer',
      remoteMeta: remoteMeta,
      remoteMd5: downloadedMd5,
      pngBytes: pngBytes,
      baseline: baselineEntry,
      message: '已從 Google Drive 取得最新版本。'
    };
  }

  var api = Object.freeze({
    buildTargets: buildTargets,
    saveRecord: saveRecord,
    checkRemoteLatest: checkRemoteLatest
  });
  root.DriveSync = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
