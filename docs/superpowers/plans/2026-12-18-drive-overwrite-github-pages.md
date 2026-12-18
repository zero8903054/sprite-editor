# Google Drive 一鍵原檔覆蓋與 GitHub Pages 部署實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在「像素動畫檢查室」靜態前端內完成純前端 Google Identity Services（GIS）OAuth 登入與 Google Drive REST API v3 一鍵覆蓋原檔（保留 ID／名稱／父資料夾、衝突比對、逐檔驗證、部分成功回報、重開載入最新版且不丟未存草稿），並部署至 GitHub Pages。

**Architecture:** 維持 `dist/` 零建置、無框架靜態架構。拆出外部設定檔 `dist/config/drive-config.json` 與四個單一職責模組（`drive-auth.js`、`drive-client.js`、`drive-sync.js`、`drive-ui.js`），每檔控制在 300 行以內；IndexedDB `sprite-pixel-editor` 無損升級 v1→v2 新增 `remoteBaselines` store 儲存已驗證遠端基準圖，並以 GitHub Actions workflow 發佈 `dist/` 至 GitHub Pages。

**Tech Stack:** Vanilla ES2020 JavaScript (UMD/IIFE globals), HTML/CSS, IndexedDB v2, Google Identity Services (`gsi/client`), Google Drive REST API v3, Node built-in `node:test` + `assert`, GitHub Pages Actions.

**Spec:** `docs/superpowers/specs/2026-12-18-drive-overwrite-github-pages-design.md`

## Global Constraints
- 嚴格保留既有 168 張 `dist/assets/*.png`、單格 48×48 RGBA、1–64 格動態寬度解析、左右精確鏡射、固定色盤 GIF、選取複製貼上與一次貼上一筆復原。
- 不得把 OAuth Client Secret 或 Access Token 寫入程式碼、設定檔或 Git 倉庫。
- 單一程式碼檔維持 300 行軟上限；所有 Drive 端點、scope、逾時與目標資料夾參數外置於 `dist/config/drive-config.json`。
- 禁止以 `POST` 建立同名副本；必須以 `PATCH uploadType=media` 更新 manifest 白名單內的既有 Drive File ID。
- 寫入成功必須經驗證回應 `id`、`name`、`parents`、`size`、`md5Checksum` 一致後才標記「已儲存」。
- 繁體中文介面與狀態文案；保留全部滑鼠點擊工具操作。

## Review Focus
- **外部變更衝突**：寫入前遠端 `headRevisionId` 或 `md5Checksum` 與本機已知基準不符時，必須阻擋寫入並提供明確選擇（載入最新版／強制覆蓋），不可靜默覆蓋。
- **部分成功**：左右向 4 檔若第 3 檔失敗，前 2 檔顯示「已驗證」、第 3 檔顯示失敗原因、第 4 檔不誤報成功，整組絕不顯示全部儲存完成。
- **逾時不確定**：上傳 `PATCH` 逾時／Abort 後，不可盲目重送；必須呼叫 `inspectFile()` 比對遠端 `md5Checksum` 是否已相符。
- **非 8 格（7／9 格）重開載入與草稿保護**：寫入 7 格或 9 格後重載頁面，必須還原對應格數；若使用者有未存草稿且 Drive 有更新，絕不靜默丟掉草稿。
- **未設定 Client ID／取消登入／離線**：離線或未填入 Client ID 時，現有檢視、編輯、IndexedDB 草稿與本機 PNG／GIF 匯出仍必須 100% 正常運作。

---

### Task 1: 初始化 Git 倉庫與 Drive 外置設定檔

**Files:**
- Create: `dist/config/drive-config.json`
- Create: `dist/.nojekyll`
- Create: `.github/workflows/deploy-pages.yml`

**Interfaces:**
- Produces: `dist/config/drive-config.json` schema `{ googleClientId, driveFolderId, driveApiBase, driveUploadBase, gisScriptUrl, scopes, tokenExpiryBufferSec, requestTimeoutMs }`

- [ ] **Step 1:** 初始化專案根目錄 Git 倉庫（`main` 分支）並建立初始基準 commit，保護原始交接快照可比對。
- [ ] **Step 2:** 建立 `dist/config/drive-config.json`、`dist/.nojekyll` 與 `.github/workflows/deploy-pages.yml`（發布 `dist/`）。
- [ ] **Step 3:** 驗證 JSON 格式與 `python3 scripts/serve.py --check`。

### Task 2: `dist/drive-client.js`（純 Drive REST API v3 與 MD5 校驗）

**Files:**
- Create: `dist/drive-client.js`
- Test: `tests/drive-client.test.mjs`

**Interfaces:**
- Consumes: `fetch` (injected or global), `dist/config/drive-config.json` values
- Produces: `window.DriveClient` / `module.exports`:
  - `parseDriveId(url) -> string`
  - `parseFolderId(url) -> string`
  - `md5Hex(bytes) -> string`
  - `inspectFile(fileId, accessToken, expected, options) -> Promise<RemoteFileMeta>`
  - `downloadFile(fileId, accessToken, options) -> Promise<Uint8Array>`
  - `overwriteFile(fileId, bytes, mimeType, accessToken, options) -> Promise<OverwriteResult>`

- [ ] **Step 1:** 撰寫失敗單元測試 `tests/drive-client.test.mjs`（覆蓋 MD5 RFC1321 向量、Drive URL 白名單解析、錯誤 parent/MIME/trashed 拒絕、`PATCH uploadType=media` 驗證、逾時後 MD5 核查回報 `uncertain` 或 `verified-after-timeout`）。
- [ ] **Step 2:** 執行 `node --test tests/drive-client.test.mjs` 確認失敗。
- [ ] **Step 3:** 實作 `dist/drive-client.js`（< 300 行）。
- [ ] **Step 4:** 重跑 `node --test tests/drive-client.test.mjs` 確認全數通過。

### Task 3: `dist/drive-auth.js`（Google GIS OAuth Token 管理）

**Files:**
- Create: `dist/drive-auth.js`
- Test: `tests/drive-auth.test.mjs`

**Interfaces:**
- Consumes: `dist/config/drive-config.json`, Google GIS `google.accounts.oauth2.initTokenClient`
- Produces: `window.DriveAuth` / `module.exports`:
  - `init(config)`
  - `getClientId() -> string`
  - `setClientId(id) -> string`
  - `getState() -> { configured, signedIn, expiresAt, email, busy, error }`
  - `signIn({ prompt }) -> Promise<string>`
  - `ensureToken() -> Promise<string>`
  - `signOut() -> Promise<void>`
  - `onChange(listener) -> unsubscribe`

- [ ] **Step 1:** 撰寫失敗單元測試 `tests/drive-auth.test.mjs`（覆蓋 Client ID 讀寫與驗證、未設定錯誤、token 過期偵測與續期、使用者取消授權錯誤、登出清除狀態）。
- [ ] **Step 2:** 執行 `node --test tests/drive-auth.test.mjs` 確認失敗。
- [ ] **Step 3:** 實作 `dist/drive-auth.js`（< 220 行，支援延遲載入 `gsi/client`）。
- [ ] **Step 4:** 重跑 `node --test tests/drive-auth.test.mjs` 確認全數通過。

### Task 4: `dist/drive-sync.js`（多檔覆蓋編排、衝突比對、IndexedDB 遠端基準與草稿保護）

**Files:**
- Create: `dist/drive-sync.js`
- Test: `tests/drive-sync.test.mjs`

**Interfaces:**
- Consumes: `DriveClient`, `DriveAuth`, `SpriteExport`, `PixelCore`
- Produces: `window.DriveSync` / `module.exports`:
  - `buildTargets(record, manifest, makeExportFn) -> Array<TargetSpec>`
  - `saveRecord(record, manifest, options) -> Promise<SyncSummary>`
  - `checkRemoteLatest(record, manifest, options) -> Promise<RemoteCheckResult>`
  - `openBaselineStore` helpers (`readBaseline`, `writeBaseline`)

- [ ] **Step 1:** 撰寫失敗單元測試 `tests/drive-sync.test.mjs`（覆蓋正面 2 檔／左右 4 檔鏡射、重複送出鎖定、外部版本衝突阻擋與強制覆蓋、第 3 檔失敗部分成功、7／9 格儲存驗證後寫入基準、已有未存草稿不靜默覆蓋）。
- [ ] **Step 2:** 執行 `node --test tests/drive-sync.test.mjs` 確認失敗。
- [ ] **Step 3:** 實作 `dist/drive-sync.js`（< 280 行）。
- [ ] **Step 4:** 重跑 `node --test tests/drive-sync.test.mjs` 確認全數通過。

### Task 5: `dist/drive-ui.js` 與 `dist/index.html`、`dist/app.js`、`dist/editor.css` 整合

**Files:**
- Create: `dist/drive-ui.js`
- Modify: `dist/index.html`
- Modify: `dist/app.js`
- Modify: `dist/editor.css`
- Test: `tests/pixel-regression.test.mjs`

**Interfaces:**
- `DriveUI.mount({ container, auth, sync, getContext, onBaselineApplied, onExportPreview })`
- `DriveUI.render(record)`
- `app.js`: IndexedDB `sprite-pixel-editor` 升級為 v2（無損保留 `documents`，新增 `remoteBaselines`），`ensureDocument()` 讀取基準順序：`remoteBaselines` → `dist/assets/*.png`，草稿比對同時支援原 `sourceHash` 與新 `baselineHash`。

- [ ] **Step 1:** 撰寫既有像素核心與匯出回歸測試 `tests/pixel-regression.test.mjs`（左右鏡射、透明像素、跨格貼上、復原／重做、7／8／9 格）。
- [ ] **Step 2:** 實作 `dist/drive-ui.js`（登入列、一鍵「儲存並覆蓋 Google Drive 原檔」、逐檔狀態明細、衝突處理解決按鈕、「從 Drive 檢查最新版」、Google Cloud Client ID 設定折疊區與來源網址複製，保留原「下載待覆蓋套件」為折疊備援）。
- [ ] **Step 3:** 局部修改 `dist/index.html`、`dist/editor.css` 與 `dist/app.js` 整合 `DriveAuth` / `DriveClient` / `DriveSync` / `DriveUI` 與 IndexedDB v2。
- [ ] **Step 4:** 執行全部 Node 單元與回歸測試（`node --test tests/*.test.mjs`）並確認 `dist/assets/*.png` 原始檔案 checksums 零變動。

### Task 6: 瀏覽器端到端驗證、`PROJECT_MAP.md`、推送 GitHub 與啟用 GitHub Pages

**Files:**
- Create: `PROJECT_MAP.md`
- Update: `README.md` / `docs/VALIDATION.md`

- [ ] **Step 1:** 啟動本機伺服器 `python3 scripts/serve.py`，使用瀏覽器實測：工具點擊切換、選取複製貼上、復原重做、7／8／9 格、PNG／GIF 匯出預覽與下載、Drive 面板未設定／已填 Client ID 狀態與衝突提示 UI。
- [ ] **Step 2:** 建立 `PROJECT_MAP.md` 並更新 `README.md`、`docs/VALIDATION.md`（如實區分已驗證項目與待使用者填 OAuth Client ID 後實測之真實 Drive 寫入）。
- [ ] **Step 3:** 建立 GitHub Repo `zero8903054/sprite-editor`（Public）、推送 `main`、啟用 GitHub Pages 並驗證線上網址可正常存取。
