/* Export folder selection, subfolder creation, and remembered-location UI controller. */
(function (root) {
  'use strict';

  function el(id) { return document.getElementById(id); }

  function mount(deps) {
    var folderExport = deps.folderExport;
    var onExportBundle = deps.onExportBundle;
    var onStatus = typeof deps.onStatus === 'function' ? deps.onStatus : function () {};

    var busy = false;

    function setFolderMessage(message, isError) {
      var box = el('export-folder-message');
      if (!box) return;
      box.textContent = message || '';
      box.classList.toggle('save-error', Boolean(isError));
    }

    function render(record) {
      var state = folderExport.getState();
      var pathEl = el('export-folder-path');
      var chooseBtn = el('export-choose-folder');
      var createBtn = el('export-create-folder');
      var nameInput = el('export-new-folder-name');
      var rootBtn = el('export-root-folder');
      var clearBtn = el('export-clear-folder');
      var origCheckbox = el('export-original-name');
      var bundleBtn = el('export-bundle');
      var bundleNote = el('export-bundle-note');

      if (pathEl) {
        if (!state.supported) {
          pathEl.textContent = '此瀏覽器不支援直接指定本機資料夾（建議使用 Chrome／Edge），匯出將改用瀏覽器預設下載。';
        } else if (state.hasFolder) {
          var permNote = state.permission === 'granted' ? '（已記憶，匯出直接寫入）' : '（已記憶，下次匯出時確認一次寫入權限）';
          pathEl.textContent = '目前資料夾：' + state.pathLabel + ' ' + permNote;
        } else {
          pathEl.textContent = '尚未選擇資料夾（目前使用瀏覽器預設下載；選好資料夾後會自動記憶位址）。';
        }
      }

      if (chooseBtn) {
        chooseBtn.disabled = !state.supported || busy;
        chooseBtn.textContent = state.hasFolder ? '更換匯出資料夾' : '選擇匯出資料夾';
      }
      if (createBtn) createBtn.disabled = !state.supported || busy;
      if (nameInput) nameInput.disabled = !state.supported || busy;
      if (rootBtn) {
        rootBtn.hidden = !state.canGoRoot;
        rootBtn.disabled = busy;
      }
      if (clearBtn) {
        clearBtn.hidden = !state.hasFolder;
        clearBtn.disabled = busy;
      }
      if (origCheckbox) origCheckbox.checked = state.useOriginalFilename;

      if (bundleBtn) {
        var isLocal = Boolean(record && record.isLocal);
        var side = !isLocal && record && record.canonical === 'left';
        bundleBtn.disabled = !record || busy;
        bundleBtn.textContent = isLocal
          ? '匯出目前檔案（PNG＋GIF）'
          : side
            ? '匯出左＋右整組（4 檔 PNG＋GIF）'
            : '匯出目前方向（PNG＋GIF）';
      }
      if (bundleNote && record) {
        var isSide = !record.isLocal && record.canonical === 'left';
        bundleNote.textContent = state.hasFolder
          ? '將直接寫入「' + state.pathLabel + '」' + (isSide ? '（同步輸出左向與右向鏡射共 4 檔）' : '（輸出 PNG 與 GIF 共 2 檔）')
          : '未選擇資料夾時會於下方產生預覽並透過瀏覽器下載。';
      }
    }

    async function handleChooseFolder() {
      if (busy) return;
      busy = true;
      render(deps.getRecord());
      try {
        var state = await folderExport.chooseFolder();
        setFolderMessage('已記憶匯出資料夾：「' + state.pathLabel + '」。', false);
      } catch (error) {
        if (error && error.code === 'PICKER_CANCELLED') {
          setFolderMessage('已取消選擇資料夾。', false);
        } else {
          setFolderMessage((error && error.message) || '選擇資料夾失敗。', true);
        }
      } finally {
        busy = false;
        render(deps.getRecord());
      }
    }

    async function handleCreateSubfolder() {
      if (busy) return;
      var input = el('export-new-folder-name');
      var rawName = input ? input.value : '';
      busy = true;
      render(deps.getRecord());
      try {
        var hadFolder = folderExport.getState().hasFolder;
        if (!hadFolder) {
          setFolderMessage('請先選擇新資料夾要建立在哪個父資料夾內…', false);
        }
        var state = await folderExport.createSubfolder(rawName);
        if (input) input.value = '';
        setFolderMessage('已建立並切換至新資料夾：「' + state.pathLabel + '」（已記憶位址）。', false);
      } catch (error) {
        if (error && error.code === 'PICKER_CANCELLED') {
          setFolderMessage('已取消建立資料夾。', false);
        } else {
          setFolderMessage((error && error.message) || '建立資料夾失敗。', true);
        }
      } finally {
        busy = false;
        render(deps.getRecord());
      }
    }

    function wire() {
      var chooseBtn = el('export-choose-folder');
      if (chooseBtn) chooseBtn.addEventListener('click', handleChooseFolder);

      var createBtn = el('export-create-folder');
      if (createBtn) createBtn.addEventListener('click', handleCreateSubfolder);

      var nameInput = el('export-new-folder-name');
      if (nameInput) {
        nameInput.addEventListener('keydown', function (event) {
          if (event.key === 'Enter') {
            event.preventDefault();
            handleCreateSubfolder();
          }
        });
      }

      var rootBtn = el('export-root-folder');
      if (rootBtn) {
        rootBtn.addEventListener('click', async function () {
          var state = await folderExport.resetToRoot();
          setFolderMessage('已切回上層資料夾：「' + state.pathLabel + '」。', false);
        });
      }

      var clearBtn = el('export-clear-folder');
      if (clearBtn) {
        clearBtn.addEventListener('click', async function () {
          await folderExport.clearSavedFolder();
          setFolderMessage('已清除記憶資料夾，將改用瀏覽器預設下載。', false);
        });
      }

      var origCheckbox = el('export-original-name');
      if (origCheckbox) {
        origCheckbox.addEventListener('change', function () {
          folderExport.setUseOriginalFilename(origCheckbox.checked);
          onStatus(origCheckbox.checked ? '匯出將使用原檔名（於指定資料夾直接覆蓋同名檔）。' : '匯出將加上 _修正版 後綴。');
        });
      }

      var bundleBtn = el('export-bundle');
      if (bundleBtn && typeof onExportBundle === 'function') {
        bundleBtn.addEventListener('click', function () { onExportBundle(); });
      }

      folderExport.onChange(function () { render(deps.getRecord()); });
    }

    wire();
    return Object.freeze({
      render: render,
      setFolderMessage: setFolderMessage
    });
  }

  var api = Object.freeze({ mount: mount });
  root.FolderExportUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
