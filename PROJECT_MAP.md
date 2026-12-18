# PROJECT_MAP — 像素動畫檢查室

## 1. 技術棧與共用資料結構

- **前端架構**：純靜態 HTML／CSS／Vanilla ES2020 JavaScript（無 framework、無 bundler、無第三方 npm 套件），可直接透過 `python3 scripts/serve.py` 或 GitHub Pages 提供 `dist/` 服務。
- **測試工具**：Node 內建 `node:test` + `node:assert/strict`（`node --test tests/*.test.mjs`）。
- **核心像素合約**：
  - 單格 `48×48` RGBA（`FRAME_BYTES = 9216`），支援 `1–64` 格（依 PNG 寬度 `width / 48` 動態解析）。
  - 左右方向共用同一份 `canonical = 'left'` 的 `PixelCore.Document`；右向僅於顯示、匯出與滑鼠座標執行 `documentX = 47 - displayX` 水平鏡射。
  - IndexedDB `sprite-pixel-editor`（v3）：
    - `documents` store：未儲存編輯草稿（key: `${revision}:${characterId}:${canonical}`）。
    - `exportTargets` store：已記憶的本機匯出資料夾 `FileSystemDirectoryHandle`、根資料夾與子路徑（key: `default-export-folder`）。

## 2. 檔案清單與職責

- `dist/index.html` — 繁體中文編輯器、資料夾匯出與檢查紀錄介面
- `dist/style.css` — 主播放器與響應式佈局樣式
- `dist/editor.css` — 像素工具列、選取框、匯出資料夾卡片與預覽樣式
- `dist/pixel-core.js` — `48×48` RGBA 文件模型、筆畫、影格增刪、Undo／Redo
- `dist/gif-export.js` — 固定全域色盤 GIF89a 編碼（保留透明、純黑、純白與循環）
- `dist/file-export.js` — 瀏覽器同步 PNG 圖條與 GIF 檔案產生
- `dist/folder-export.js` — File System Access API 選取資料夾、自建子資料夾、IndexedDB 記憶位址與直接寫檔
- `dist/folder-export-ui.js` — 匯出資料夾選取／新建／切回上層／原檔名開關與整組匯出按鈕控制
- `dist/app.js` — 角色導航、畫布互動、IndexedDB v3 讀寫與各模組整合
- `dist/config/export-config.json` — 匯出資料夾 IndexedDB key、檔名偏好與名稱長度上限設定
- `dist/assets/manifest.json` — 42 角色 × 4 方向（168 組）素材清單與 hash
- `dist/assets/*.png` — 168 張原始 384×48 來源精靈圖（不可自動重繪）
- `scripts/serve.py` — 本機靜態 HTTP 伺服器（`http://127.0.0.1:4173/`）
- `.github/workflows/deploy-pages.yml` — Push 至 `main` 自動發佈 `dist/` 至 GitHub Pages
- `tests/*.test.mjs` — `folder-export` 與像素／GIF 回歸測試

## 3. 模組接口契約（Interface）

- `PixelCore.Document(width, height, frames, { baselineFrames })`
  - `beginStroke(frameIndex)`, `paintLine(x0, y0, x1, y1, rgba, size)`, `endStroke()`, `duplicateFrame(index)`, `deleteFrame(index)`, `reset(frames)`, `undo()`, `redo()`, `.changed`
- `SpriteExport`
  - `createFile({ format, frames, width, height, durationMs, filename }) -> { blob, bytes, filename, format, width, height, frameCount, durationMs, lossy }`
- `FolderExport.create({ config, showDirectoryPicker, readRecord, writeRecord, deleteRecord, storage })`
  - `isSupported()`, `restoreSavedFolder()`, `chooseFolder()`, `createSubfolder(name)`, `resetToRoot()`, `clearSavedFolder()`, `writeFiles(files)`, `getUseOriginalFilename()`, `setUseOriginalFilename(bool)`, `getState()`, `onChange(fn)`
- `FolderExportUI.mount({ folderExport, getRecord, onExportBundle, onStatus })`
  - `render(record)`, `setFolderMessage(message, isError)`

## 4. 外部設定檔

- `dist/config/export-config.json`：`dbName`、`dbVersion`、`exportStoreName`、`savedFolderKey`、`useOriginalFilenameStorageKey`、`useOriginalFilenameByDefault`、`maxFolderNameLength`。

## 5. 進度與待辦

- **已完成（v6）**：
  - 完整移除 Google Drive 登入、設定與覆蓋模組。
  - 新增本機資料夾匯出功能：可選擇匯出資料夾、於資料夾內自建新子資料夾並立即切換、自動記憶位址於 IndexedDB（重開網頁仍保留）、支援原檔名直接覆蓋與左右向同步 4 檔整組匯出。
  - 6 項 Node 單元與回歸測試全部通過，本機瀏覽器驗證排版與功能無誤，並已部署至 GitHub Pages（`https://zero8903054.github.io/sprite-editor/`）。
