# PROJECT_MAP — 像素動畫檢查室

## 1. 技術棧與共用資料結構

- **前端架構**：純靜態 HTML／CSS／Vanilla ES2020 JavaScript（無 framework、無 bundler、無第三方 npm 套件），可直接透過 `python3 scripts/serve.py` 或 GitHub Pages 提供 `dist/` 服務。
- **測試工具**：Node 內建 `node:test` + `node:assert/strict`（`node --test tests/*.test.mjs`）。
- **核心像素合約**：
  - 內建角色庫單格 `48×48` RGBA（1–64 格），左右方向共用同一份 `canonical = 'left'` 的 `PixelCore.Document`（右向水平鏡射）。
  - 本機資料夾模式支援讀取資料夾內全部 `.png`（水平精靈圖條：自動識別 48px／方格圖條或單張圖）與 `.gif`（透過 `ImageDecoder` 解碼多格動畫），按上一張／下一張自動循環切換同資料夾內檔案，並支援動態寬高編輯、草稿保存與匯出。
  - IndexedDB `sprite-pixel-editor`（v3）：
    - `documents` store：內建與本機檔案的未儲存編輯草稿。
    - `exportTargets` store：記憶的匯出資料夾（`default-export-folder`）與記憶的讀取資料夾（`default-source-folder`）。

## 2. 檔案清單與職責

- `dist/index.html` — 繁體中文編輯器、資料夾來源切換、匯出資料夾與檢查紀錄介面
- `dist/style.css` — 主播放器與響應式佈局樣式
- `dist/editor.css` — 像素工具列、選取框、來源列與匯出資料夾樣式
- `dist/pixel-core.js` — RGBA 文件模型、筆畫、影格增刪、Undo／Redo
- `dist/gif-export.js` — 固定全域色盤 GIF89a 編碼（保留透明、純黑、純白與循環）
- `dist/file-export.js` — 瀏覽器同步 PNG 圖條與 GIF 檔案產生
- `dist/folder-export.js` — File System Access API 選取匯出資料夾、自建子資料夾、IndexedDB 記憶位址與直接寫檔
- `dist/folder-export-ui.js` — 匯出資料夾選取／新建／切回上層／原檔名開關與整組匯出按鈕控制
- `dist/folder-source.js` — 本機資料夾掃描（自然排序 PNG／GIF）、類型篩選、記憶讀取資料夾與 PNG／GIF 解碼
- `dist/folder-source-ui.js` — 內建角色庫／本機資料夾切換列、開啟資料夾／選取多檔、重新掃描與頂部「設定匯出資料夾」快捷按鈕
- `dist/app.js` — 角色與資料夾檔案導航、畫布互動、IndexedDB v3 讀寫與各模組整合
- `dist/config/export-config.json` — 資料夾記憶 key、支援副檔名、影格與像素上限、檔名偏好外置設定
- `dist/assets/manifest.json` — 42 角色 × 4 方向（168 組）素材清單與 hash
- `dist/assets/*.png` — 168 張原始 384×48 來源精靈圖（不可自動重繪）
- `scripts/serve.py` — 本機靜態 HTTP 伺服器（`http://127.0.0.1:4173/`）
- `.github/workflows/deploy-pages.yml` — Push 至 `main` 自動發佈 `dist/` 至 GitHub Pages
- `tests/*.test.mjs` — `folder-export`、`folder-source` 與像素／GIF 回歸測試

## 3. 模組接口契約（Interface）

- `PixelCore.Document(width, height, frames, { baselineFrames })`
  - `beginStroke(frameIndex)`, `paintLine(x0, y0, x1, y1, rgba, size)`, `endStroke()`, `duplicateFrame(index)`, `deleteFrame(index)`, `reset(frames)`, `undo()`, `redo()`, `.changed`
- `SpriteExport`
  - `createFile({ format, frames, width, height, durationMs, filename }) -> { blob, bytes, filename, format, width, height, frameCount, durationMs, lossy }`
- `FolderExport.create({ config, showDirectoryPicker, readRecord, writeRecord, deleteRecord, storage })`
  - `isSupported()`, `restoreSavedFolder()`, `chooseFolder()`, `useDirectoryHandle(handle)`, `createSubfolder(name)`, `resetToRoot()`, `clearSavedFolder()`, `writeFiles(files)`, `getUseOriginalFilename()`, `setUseOriginalFilename(bool)`, `getState()`, `onChange(fn)`
- `FolderExportUI.mount({ folderExport, getRecord, onExportBundle, onStatus })`
  - `render(record)`, `setFolderMessage(message, isError)`
- `FolderSource`
  - `detectStripGrid(width, height, maxFrames, maxTotalPixels) -> { frameWidth, frameHeight, frameCount }`
  - `decodeLoadedFile(loaded, config) -> Promise<{ width, height, frames, durationMs }>`
  - `create({ config, showDirectoryPicker, readRecord, writeRecord, deleteRecord })`: `isSupported()`, `restoreSavedFolder()`, `openFolder()`, `reloadFiles()`, `openFromFileList(fileList, label)`, `setFilter(filter)`, `getFiles()`, `readFile(index)`, `getDirectoryHandle()`, `clearSavedFolder()`, `getState()`, `onChange(fn)`
- `FolderSourceUI.mount({ folderSource, folderExport, getMode, onModeChange, onFilesChanged, onExportSynced })`
  - `render()`, `setStatus(msg, isError)`

## 4. 外部設定檔

- `dist/config/export-config.json`：`dbName`、`dbVersion`、`exportStoreName`、`savedFolderKey`、`savedSourceFolderKey`、`supportedSourceExtensions`、`maxFrames`、`maxTotalPixels`、`useOriginalFilenameStorageKey`、`useOriginalFilenameByDefault`、`maxFolderNameLength`。

## 5. 進度與待辦

- **已完成（v7）**：
  - 新增「讀取指定資料夾」功能（`folder-source.js` + `folder-source-ui.js`）：支援開啟本機資料夾（記憶資料夾 handle）或選取多檔，自動自然排序同資料夾內全部 PNG／GIF，按上一張／下一張或方向鍵 `←`／`→` 自動切換下一個檔案，並可篩選全部／僅 PNG／僅 GIF 及一鍵同步設為匯出資料夾。
  - 9 項 Node 單元與回歸測試全部通過，本機瀏覽器端到端驗證 3 檔切換循環、匯出預覽與切回內建庫無誤，部署至 GitHub Pages（`https://zero8903054.github.io/sprite-editor/`）。
