# PROJECT_MAP — 像素動畫檢查室

## 1. 技術棧與共用資料結構

- **前端架構**：純靜態 HTML／CSS／Vanilla ES2020 JavaScript（無 framework、無 bundler、無第三方 npm 套件），可直接透過 `python3 scripts/serve.py` 或 GitHub Pages 提供 `dist/` 服務。
- **測試工具**：Node 內建 `node:test` + `node:assert/strict`（`node --test tests/*.test.mjs`）。
- **核心像素合約**：
  - 單格 `48×48` RGBA（`FRAME_BYTES = 9216`），支援 `1–64` 格（依 PNG 寬度 `width / 48` 動態解析）。
  - 左右方向共用同一份 `canonical = 'left'` 的 `PixelCore.Document`；右向僅於顯示、匯出與滑鼠座標執行 `documentX = 47 - displayX` 水平鏡射。
  - IndexedDB `sprite-pixel-editor`（v2）：
    - `documents` store：未儲存編輯草稿（key: `${revision}:${characterId}:${canonical}`）與離線待覆蓋套件（key: `drive-overwrite-v1:${storageKey}`）。
    - `remoteBaselines` store：已驗證同步的遠端基準 PNG（`{ key, characterId, canonical, frameCount, pngBytes, pngMd5, savedAt, remoteMeta }`）。

## 2. 檔案清單與職責

- `dist/index.html` — 繁體中文編輯器、匯出與 Google Drive 覆蓋操作介面
- `dist/style.css` — 主播放器與響應式佈局樣式
- `dist/editor.css` — 像素工具列、選取框、匯出預覽與 Drive 面板樣式
- `dist/pixel-core.js` — `48×48` RGBA 文件模型、筆畫、影格增刪、Undo／Redo
- `dist/gif-export.js` — 固定全域色盤 GIF89a 編碼（保留透明、純黑、純白與循環）
- `dist/file-export.js` — 瀏覽器同步 PNG 圖條、GIF 匯出與離線待覆蓋 JSON 套件
- `dist/drive-client.js` — 純 Google Drive REST API v3（`GET` 驗證、`PATCH uploadType=media` 原地覆蓋、下載）與 RFC1321 MD5 校驗
- `dist/drive-auth.js` — Google Identity Services（GIS）OAuth 2.0 Token 管理與 Client ID 設定儲存
- `dist/drive-sync.js` — 2 檔／4 檔鏡射寫入編排、防重複送出鎖、外部衝突偵測、部分成功與遠端基準檢查
- `dist/drive-ui.js` — Drive 登入列、逐檔進度清單、衝突決策列與 Client ID 設定折疊區
- `dist/app.js` — 角色導航、畫布互動、IndexedDB v2 讀寫與各模組整合
- `dist/config/drive-config.json` — Drive API 端點、目標「動圖」資料夾 ID、scope、逾時與預設 Client ID 外置設定
- `dist/assets/manifest.json` — 42 角色 × 4 方向（168 組）素材、hash 與 Drive 原檔 URL 白名單
- `dist/assets/*.png` — 168 張原始 384×48 來源精靈圖（不可自動重繪）
- `scripts/serve.py` — 本機靜態 HTTP 伺服器（`http://127.0.0.1:4173/`）
- `.github/workflows/deploy-pages.yml` — Push 至 `main` 自動發佈 `dist/` 至 GitHub Pages
- `tests/*.test.mjs` — `drive-client`、`drive-auth`、`drive-sync` 與像素回歸測試

## 3. 模組接口契約（Interface）

- `PixelCore.Document(width, height, frames, { baselineFrames })`
  - `beginStroke(frameIndex)`, `paintLine(x0, y0, x1, y1, rgba, size)`, `endStroke()`, `duplicateFrame(index)`, `deleteFrame(index)`, `reset(frames)`, `undo()`, `redo()`, `.changed`
- `SpriteExport`
  - `createFile({ format, frames, width, height, durationMs, filename }) -> { blob, bytes, filename, format, width, height, frameCount, durationMs, lossy }`
  - `createDrivePackage({ revision, characterId, characterName, directions, files }) -> { blob, bytes, filename, format: 'json' }`
- `DriveClient`
  - `parseDriveId(url) -> string`, `parseFolderId(url) -> string`, `md5Hex(bytes) -> string`
  - `inspectFile(fileId, accessToken, expected, options) -> Promise<RemoteFileMeta>`
  - `downloadFile(fileId, accessToken, options) -> Promise<Uint8Array>`
  - `overwriteFile(fileId, bytes, mimeType, accessToken, options) -> Promise<OverwriteResult>`
- `DriveAuth.create({ config, storage, now, loadGis, fetchImpl })`
  - `getClientId()`, `setClientId(id)`, `getState()`, `signIn({ prompt })`, `ensureToken()`, `invalidateToken(msg)`, `signOut()`, `onChange(fn)`
- `DriveSync`
  - `buildTargets(record, manifest, makeExport, client) -> Array<TargetSpec>`
  - `saveRecord(record, manifest, { accessToken, forceOverwrite, client, makeExport, readBaseline, writeBaseline, onProgress }) -> Promise<SyncSummary>`
  - `checkRemoteLatest(record, manifest, { accessToken, client, readBaseline, localPngMd5, isSameAsBaseline }) -> Promise<RemoteCheckResult>`
- `DriveUI.mount({ auth, sync, client, getContext, makeExport, readBaseline, writeBaseline, finishStroke, onBusyChange, onExportPreview, onBaselineSaved, onRemoteApplied })`
  - `render(record)`, `isBusy()`

## 4. 外部設定檔

- `dist/config/drive-config.json`：`googleClientId`、`driveFolderId`、`driveApiBase`、`driveUploadBase`、`gisScriptUrl`、`userinfoUrl`、`scopes`、`tokenExpiryBufferSec`、`requestTimeoutMs`、`clientIdStorageKey`。

## 5. 進度與待辦

- **已完成**：
  - 純前端 Google Drive GIS OAuth + Drive REST API v3 一鍵原檔覆蓋（正面／背面 2 檔、左右鏡射 4 檔）。
  - 前置 ID／檔名／MIME／父資料夾白名單驗證、外部版本衝突檢查、逾時後遠端 MD5 核查、逐檔狀態與部分成功回報。
  - IndexedDB v2 `remoteBaselines` 同步基準與未存草稿保護（7／8／9 格重開即最新版、不丟未存草稿）。
  - 16 項 Node 單元與回歸測試、本機瀏覽器端到端驗證、GitHub Actions Pages 自動部署流程。
  - Google Cloud Console（專案 `galvanic-ripsaw-439603-f6`）已啟用 Google Drive API、設定外部測試模式（測試使用者 `zero8903054@gmail.com`）與網頁 OAuth 用戶端 ID，並寫入 `dist/config/drive-config.json`。
- **待使用者完成**：
  - 開啟 `https://zero8903054.github.io/sprite-editor/` 登入 `zero8903054@gmail.com` 並實測一次真實 Google Drive「動圖」原檔覆蓋與重開驗證。
