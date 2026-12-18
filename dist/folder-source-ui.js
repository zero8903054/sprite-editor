/* Source-folder switcher UI: open/reload local folder, filter PNG/GIF, sync to export folder. */
(function (root) {
  'use strict';

  function el(id) { return document.getElementById(id); }

  function mount(deps) {
    var folderSource = deps.folderSource;
    var folderExport = deps.folderExport;
    var getMode = deps.getMode;
    var onModeChange = deps.onModeChange;
    var onFilesChanged = deps.onFilesChanged;
    var onExportSynced = deps.onExportSynced;

    var busy = false;
    var statusText = '';
    var statusIsError = false;

    function setStatus(msg, isError) {
      statusText = msg || '';
      statusIsError = Boolean(isError);
      render();
    }

    function render() {
      var mode = getMode();
      var state = folderSource.getState();
      var builtinBtn = el('mode-builtin');
      var folderBtn = el('mode-folder');
      var openBtn = el('source-open-folder');
      var reopenBtn = el('source-reopen-folder');
      var refreshBtn = el('source-refresh-folder');
      var syncExportBtn = el('source-sync-export');
      var filterWrap = el('source-filter-wrap');
      var filterSelect = el('source-filter');
      var statusEl = el('source-folder-status');

      if (builtinBtn) builtinBtn.setAttribute('aria-pressed', String(mode === 'builtin'));
      if (folderBtn) folderBtn.setAttribute('aria-pressed', String(mode === 'folder'));

      var hasLoadedFolder = state.active && state.totalCount >= 0 && mode === 'folder';
      if (openBtn) {
        openBtn.disabled = busy;
        openBtn.textContent = mode === 'folder' && state.active ? '更換資料夾' : '開啟本機資料夾';
      }
      if (reopenBtn) {
        reopenBtn.hidden = !(state.hasSavedFolder && (!state.active || mode === 'builtin'));
        reopenBtn.disabled = busy;
        if (state.folderName) reopenBtn.textContent = '載入上次資料夾（' + state.folderName + '）';
      }
      if (refreshBtn) {
        refreshBtn.hidden = !(mode === 'folder' && state.hasSavedFolder);
        refreshBtn.disabled = busy;
      }
      if (syncExportBtn) {
        var exportState = folderExport ? folderExport.getState() : null;
        syncExportBtn.hidden = !(folderExport && folderExport.isSupported());
        syncExportBtn.disabled = busy;
        syncExportBtn.textContent = '設定匯出資料夾';
        syncExportBtn.title = exportState && exportState.hasFolder
          ? '目前匯出資料夾：' + exportState.pathLabel + '（點選更換）'
          : '指定匯出目的資料夾並自動記憶';
      }
      if (filterWrap) filterWrap.hidden = !hasLoadedFolder;
      if (filterSelect) filterSelect.value = state.filter;

      if (statusEl) {
        if (statusText) {
          statusEl.textContent = statusText;
          statusEl.classList.toggle('save-error', statusIsError);
        } else if (mode === 'folder' && state.active) {
          statusEl.textContent = state.filteredCount > 0
            ? '目前讀取資料夾：「' + state.folderName + '」（' + state.filteredCount + ' 個檔案，按上一張／下一張自動切換）'
            : '資料夾「' + state.folderName + '」內沒有符合的 PNG／GIF 檔案。';
          statusEl.classList.toggle('save-error', state.filteredCount === 0);
        } else {
          statusEl.textContent = '目前使用內建 42 角色庫；可點「開啟本機資料夾」直接瀏覽與編輯資料夾內所有 PNG／GIF。';
          statusEl.classList.remove('save-error');
        }
      }
    }

    async function triggerOpenFolder() {
      if (busy) return;
      if (!folderSource.isSupported()) {
        var fallbackInput = el('source-folder-input');
        if (fallbackInput) fallbackInput.click();
        return;
      }
      busy = true;
      setStatus('正在開啟資料夾…', false);
      try {
        var state = await folderSource.openFolder();
        statusText = '';
        statusIsError = false;
        onFilesChanged(true);
        if (state.filteredCount === 0) {
          setStatus('資料夾「' + state.folderName + '」內沒有可讀取的 PNG 或 GIF 檔案。', true);
        }
      } catch (error) {
        if (error && error.code === 'PICKER_CANCELLED') setStatus('已取消開啟資料夾。', false);
        else setStatus((error && error.message) || '無法讀取資料夾。', true);
      } finally {
        busy = false;
        render();
      }
    }

    async function triggerReloadSaved() {
      if (busy) return;
      busy = true;
      setStatus('正在讀取資料夾清單…', false);
      try {
        await folderSource.reloadFiles();
        statusText = '';
        statusIsError = false;
        onFilesChanged(true);
      } catch (error) {
        setStatus((error && error.message) || '無法重新讀取資料夾。', true);
      } finally {
        busy = false;
        render();
      }
    }

    function wire() {
      var builtinBtn = el('mode-builtin');
      if (builtinBtn) {
        builtinBtn.addEventListener('click', function () {
          statusText = '';
          statusIsError = false;
          onModeChange('builtin');
          render();
        });
      }
      var folderBtn = el('mode-folder');
      if (folderBtn) {
        folderBtn.addEventListener('click', function () {
          var state = folderSource.getState();
          if (state.active && state.totalCount > 0) {
            statusText = '';
            onModeChange('folder');
            render();
          } else if (state.hasSavedFolder) {
            triggerReloadSaved();
          } else {
            triggerOpenFolder();
          }
        });
      }
      var openBtn = el('source-open-folder');
      if (openBtn) openBtn.addEventListener('click', triggerOpenFolder);

      var openFilesBtn = el('source-open-files');
      var filesInput = el('source-files-input');
      if (openFilesBtn && filesInput) {
        openFilesBtn.addEventListener('click', function () { filesInput.click(); });
        filesInput.addEventListener('change', function () {
          if (!filesInput.files || !filesInput.files.length) return;
          folderSource.openFromFileList(filesInput.files, '已選取檔案');
          filesInput.value = '';
          statusText = '';
          onFilesChanged(true);
          render();
        });
      }

      var reopenBtn = el('source-reopen-folder');
      if (reopenBtn) reopenBtn.addEventListener('click', triggerReloadSaved);

      var refreshBtn = el('source-refresh-folder');
      if (refreshBtn) refreshBtn.addEventListener('click', triggerReloadSaved);

      var syncExportBtn = el('source-sync-export');
      if (syncExportBtn && folderExport) {
        syncExportBtn.addEventListener('click', async function () {
          if (busy) return;
          busy = true;
          render();
          try {
            var state = await folderExport.chooseFolder();
            setStatus('已設定並記憶匯出資料夾：「' + state.pathLabel + '」，未更改前免重選。', false);
            if (typeof onExportSynced === 'function') onExportSynced(state);
          } catch (error) {
            if (error && error.code === 'PICKER_CANCELLED') {
              setStatus('已取消變更匯出資料夾。', false);
            } else {
              setStatus((error && error.message) || '無法設定匯出資料夾。', true);
            }
          } finally {
            busy = false;
            render();
          }
        });
        folderExport.onChange(render);
      }

      var filterSelect = el('source-filter');
      if (filterSelect) {
        filterSelect.addEventListener('change', function () {
          folderSource.setFilter(filterSelect.value);
          statusText = '';
          onFilesChanged(false);
          render();
        });
      }

      var fallbackInput = el('source-folder-input');
      if (fallbackInput) {
        fallbackInput.addEventListener('change', function () {
          if (!fallbackInput.files || !fallbackInput.files.length) return;
          folderSource.openFromFileList(fallbackInput.files);
          fallbackInput.value = '';
          statusText = '';
          onFilesChanged(true);
          render();
        });
      }

      folderSource.onChange(render);
    }

    wire();
    return Object.freeze({ render: render, setStatus: setStatus });
  }

  var api = Object.freeze({ mount: mount });
  root.FolderSourceUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
