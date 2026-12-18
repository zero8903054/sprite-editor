/* Google Drive panel UI: OAuth controls, one-click overwrite, conflict resolution, and Client ID setup. */
(function (root) {
  'use strict';

  var STATUS_LABELS = {
    pending: '等待中',
    checking: '檢查中',
    checked: '已驗證目標',
    uploading: '上傳中',
    verified: '已驗證',
    conflict: '版本衝突',
    uncertain: '狀態不確定',
    failed: '失敗'
  };

  function el(id) { return document.getElementById(id); }

  function mount(deps) {
    var auth = deps.auth;
    var sync = deps.sync;
    var client = deps.client || root.DriveClient;
    var getContext = deps.getContext;
    var makeExport = deps.makeExport;
    var readBaseline = deps.readBaseline;
    var writeBaseline = deps.writeBaseline;
    var onBaselineSaved = deps.onBaselineSaved;
    var onRemoteApplied = deps.onRemoteApplied;
    var onExportPreview = deps.onExportPreview;
    var finishStroke = deps.finishStroke;
    var onBusyChange = deps.onBusyChange;

    var busy = false;
    var recordStates = new Map();

    function stateFor(record) {
      if (!record) return null;
      if (!recordStates.has(record.storageKey)) {
        recordStates.set(record.storageKey, {
          status: 'idle',
          message: '',
          files: [],
          pendingRemote: null,
          hasConflict: false
        });
      }
      return recordStates.get(record.storageKey);
    }

    function setBusy(next) {
      busy = next;
      if (typeof onBusyChange === 'function') onBusyChange(busy);
      render(getContext().record);
    }

    function renderFileList(files) {
      var list = el('drive-file-results');
      if (!list) return;
      list.replaceChildren();
      if (!files || !files.length) {
        list.hidden = true;
        return;
      }
      list.hidden = false;
      files.forEach(function (item) {
        var row = document.createElement('li');
        row.className = 'drive-file-item status-' + item.status;
        var top = document.createElement('div');
        top.className = 'drive-file-top';
        var badge = document.createElement('span');
        badge.className = 'drive-badge status-' + item.status;
        badge.textContent = STATUS_LABELS[item.status] || item.status;
        var name = document.createElement('strong');
        name.textContent = item.filename;
        top.append(badge, name);
        var detail = document.createElement('small');
        detail.textContent = item.message + '（ID: ' + item.driveId.slice(0, 10) + '…）';
        row.append(top, detail);
        list.append(row);
      });
    }

    function render(record) {
      var authState = auth.getState();
      var state = stateFor(record);
      var saveBtn = el('drive-save-now');
      var checkBtn = el('drive-load-latest');
      var signInBtn = el('drive-signin');
      var signOutBtn = el('drive-signout');
      var accountText = el('drive-account-status');
      var statusEl = el('drive-sync-status');
      var conflictBox = el('drive-conflict-actions');
      var draftBox = el('drive-draft-conflict');

      if (accountText) {
        if (!authState.configured) {
          accountText.textContent = '尚未設定 Google OAuth 用戶端 ID（請展開下方設定）。';
        } else if (authState.signedIn) {
          accountText.textContent = '已登入 Google Drive' + (authState.email ? '：' + authState.email : '');
        } else {
          accountText.textContent = authState.error || '尚未登入 Google Drive。';
        }
        accountText.classList.toggle('save-error', Boolean(authState.error && !authState.signedIn));
      }

      if (signInBtn) {
        signInBtn.hidden = authState.signedIn;
        signInBtn.disabled = authState.busy || busy;
        signInBtn.textContent = authState.busy ? '正在開啟 Google 登入…' : '登入 Google Drive';
      }
      if (signOutBtn) {
        signOutBtn.hidden = !authState.signedIn;
        signOutBtn.disabled = authState.busy || busy;
      }
      if (saveBtn) {
        saveBtn.disabled = !record || busy || authState.busy;
        saveBtn.textContent = busy ? '正在覆蓋並驗證 Google Drive 原檔…' : '儲存並覆蓋 Google Drive 原檔';
      }
      if (checkBtn) {
        checkBtn.disabled = !record || busy || authState.busy;
      }

      if (statusEl) {
        var msg = (state && state.message) ||
          (authState.configured
            ? '按「儲存並覆蓋」會直接更新「動圖」資料夾內既有原檔並驗證 MD5，不建立副本。'
            : '先於下方填入 Google OAuth 用戶端 ID 後，即可登入並一鍵覆蓋原檔。');
        statusEl.textContent = msg;
        var isErr = Boolean(state && (state.status === 'failed' || state.status === 'partial' ||
          state.status === 'conflict' || state.status === 'uncertain'));
        statusEl.classList.toggle('save-error', isErr);
      }

      if (conflictBox) conflictBox.hidden = !(state && state.hasConflict && !busy);
      if (draftBox) draftBox.hidden = !(state && state.pendingRemote && !busy);
      renderFileList(state ? state.files : []);
    }

    async function ensureSignedIn() {
      var authState = auth.getState();
      if (!authState.configured) {
        var setup = el('drive-setup');
        if (setup) setup.open = true;
        var input = el('drive-client-id');
        if (input) input.focus();
      }
      return auth.ensureToken();
    }

    async function runSave(forceOverwrite) {
      if (typeof finishStroke === 'function') finishStroke();
      var ctx = getContext();
      var record = ctx.record;
      var manifest = ctx.manifest;
      if (!record || !manifest || busy) return;
      var state = stateFor(record);

      setBusy(true);
      state.hasConflict = false;
      state.pendingRemote = null;
      state.status = 'uploading';
      state.message = '正在確認 Google Drive 授權…';
      render(record);

      try {
        var token = await ensureSignedIn();
        state.message = '正在檢查遠端原檔並覆蓋…';
        render(record);

        var result = await sync.saveRecord(record, manifest, {
          accessToken: token,
          forceOverwrite: Boolean(forceOverwrite),
          client: client,
          clientOptions: ctx.clientOptions,
          makeExport: makeExport,
          readBaseline: readBaseline,
          writeBaseline: writeBaseline,
          onProgress: function (files) {
            state.files = files;
            render(getContext().record);
          }
        });

        state.status = result.status;
        state.files = result.files || [];
        state.message = result.message;
        state.hasConflict = result.status === 'conflict';

        if (result.errorCode === 'AUTH_EXPIRED' ||
            state.files.some(function (f) { return f.errorCode === 'AUTH_EXPIRED'; })) {
          auth.invalidateToken('Google Drive 授權已過期，請重新登入後再試。');
        }

        if (result.targets && typeof onExportPreview === 'function') {
          result.targets.forEach(function (t) { onExportPreview(record, t.file, t.direction); });
        }

        if (result.status === 'verified' && result.baseline && typeof onBaselineSaved === 'function') {
          await onBaselineSaved(record, result.baseline);
        }
      } catch (error) {
        if (error && error.code === 'AUTH_EXPIRED') {
          auth.invalidateToken(error.message);
        }
        state.status = 'failed';
        state.message = (error && error.message) || '覆蓋 Google Drive 失敗；本機修改仍保留。';
      } finally {
        setBusy(false);
      }
    }

    async function runCheckLatest() {
      if (typeof finishStroke === 'function') finishStroke();
      var ctx = getContext();
      var record = ctx.record;
      var manifest = ctx.manifest;
      if (!record || !manifest || busy) return;
      var state = stateFor(record);

      setBusy(true);
      state.hasConflict = false;
      state.pendingRemote = null;
      state.message = '正在連線檢查 Google Drive 最新版本…';
      render(record);

      try {
        var token = await ensureSignedIn();
        var check = await sync.checkRemoteLatest(record, manifest, {
          accessToken: token,
          client: client,
          clientOptions: ctx.clientOptions,
          readBaseline: readBaseline,
          localPngMd5: ctx.localPngMd5,
          isSameAsBaseline: ctx.isSameAsBaseline
        });

        state.status = check.status;
        state.message = check.message;
        if (check.status === 'remote-newer' && typeof onRemoteApplied === 'function') {
          await onRemoteApplied(record, check.pngBytes, check.baseline, { keepUndoable: false });
        } else if (check.status === 'draft-conflict') {
          state.pendingRemote = check;
        }
      } catch (error) {
        if (error && error.code === 'AUTH_EXPIRED') auth.invalidateToken(error.message);
        state.status = 'failed';
        state.message = (error && error.message) || '檢查遠端版本失敗。';
      } finally {
        setBusy(false);
      }
    }

    function wireControls() {
      var originEl = el('drive-origin-text');
      if (originEl && root.location) originEl.textContent = root.location.origin;

      var clientIdInput = el('drive-client-id');
      if (clientIdInput) clientIdInput.value = auth.getClientId();

      var copyOriginBtn = el('drive-copy-origin');
      if (copyOriginBtn) {
        copyOriginBtn.addEventListener('click', async function () {
          var origin = root.location ? root.location.origin : '';
          var hint = el('drive-setup-message');
          try {
            await navigator.clipboard.writeText(origin);
            if (hint) hint.textContent = '已複製目前網址：' + origin;
          } catch (e) {
            if (hint) hint.textContent = '請手動複製：' + origin;
          }
        });
      }

      var saveClientBtn = el('drive-save-client-id');
      if (saveClientBtn) {
        saveClientBtn.addEventListener('click', function () {
          var hint = el('drive-setup-message');
          try {
            var value = auth.setClientId(clientIdInput ? clientIdInput.value : '');
            if (hint) {
              hint.textContent = value ? '已儲存 OAuth 用戶端 ID，現在可以按「登入 Google Drive」。' : '已清除 OAuth 用戶端 ID。';
              hint.classList.remove('save-error');
            }
          } catch (error) {
            if (hint) {
              hint.textContent = error.message;
              hint.classList.add('save-error');
            }
          }
          render(getContext().record);
        });
      }

      var signInBtn = el('drive-signin');
      if (signInBtn) {
        signInBtn.addEventListener('click', function () {
          ensureSignedIn().catch(function () { /* state already updated */ });
        });
      }
      var signOutBtn = el('drive-signout');
      if (signOutBtn) {
        signOutBtn.addEventListener('click', function () { auth.signOut(); });
      }
      var saveBtn = el('drive-save-now');
      if (saveBtn) saveBtn.addEventListener('click', function () { runSave(false); });

      var checkBtn = el('drive-load-latest');
      if (checkBtn) checkBtn.addEventListener('click', runCheckLatest);

      var forceBtn = el('drive-force-overwrite');
      if (forceBtn) forceBtn.addEventListener('click', function () { runSave(true); });

      var conflictLoadBtn = el('drive-conflict-load');
      if (conflictLoadBtn) conflictLoadBtn.addEventListener('click', runCheckLatest);

      var keepDraftBtn = el('drive-keep-draft');
      if (keepDraftBtn) {
        keepDraftBtn.addEventListener('click', function () {
          var state = stateFor(getContext().record);
          if (state) {
            state.pendingRemote = null;
            state.status = 'idle';
            state.message = '已保留本機草稿；完成編輯後可按「儲存並覆蓋」。';
          }
          render(getContext().record);
        });
      }

      var applyRemoteBtn = el('drive-apply-remote');
      if (applyRemoteBtn) {
        applyRemoteBtn.addEventListener('click', async function () {
          var record = getContext().record;
          var state = stateFor(record);
          if (!record || !state || !state.pendingRemote) return;
          var pending = state.pendingRemote;
          state.pendingRemote = null;
          state.status = 'idle';
          state.message = '已套用 Google Drive 最新版；若要救回剛才草稿可按「復原」。';
          if (typeof onRemoteApplied === 'function') {
            await onRemoteApplied(record, pending.pngBytes, pending.baseline, { keepUndoable: true });
          }
          render(record);
        });
      }

      auth.onChange(function () { render(getContext().record); });
    }

    wireControls();
    return Object.freeze({
      render: render,
      isBusy: function () { return busy; }
    });
  }

  var api = Object.freeze({ mount: mount });
  root.DriveUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
