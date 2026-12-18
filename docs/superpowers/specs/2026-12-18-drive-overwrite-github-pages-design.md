# 設計規格：純前端 Google Drive 一鍵原檔覆蓋與 GitHub Pages 部署（方案 B）

日期：2026-12-18

## 1. 目標與範圍

- **核心目標**：在「像素動畫檢查室」網頁內，讓使用者登入 Google 帳號後按一次「儲存並覆蓋 Google Drive 原檔」，即可直接覆蓋 Google Drive「動圖」資料夾內對應的既有 PNG 與 GIF 原檔（保留原檔 ID、檔名與父資料夾），不建立同名副本。
- **部署目標**：專案維持純靜態前端（無 build step、無後端伺服器），推送至 GitHub 並透過 GitHub Pages 部署，讓使用者隨時隨地開啟網頁使用，同時繼續相容本機 `http://127.0.0.1:4173/`。
- **非目標（Non-Goals）**：
  - 不重新生成、自動重繪或重取樣角色像素；不改動 `dist/assets/*.png` 既有 168 張來源圖。
  - 不在前端、程式碼或 GitHub Repo 中存放任何 OAuth Client Secret 或 Access Token。
  - 不強制取代既有離線功能；未登入 Drive 時仍可正常檢視、編輯、保存瀏覽器草稿與本機匯出 PNG／GIF。
- **反目標（Anti-Goals）**：
  - 絕不把「準備完成」或「送出請求」顯示為「已儲存」；必須驗證遠端結果才標示完成。
  - 絕不以新增同名檔案偽裝覆蓋。
  - 絕不因遠端或本機 hash 變更而靜默丟棄使用者未儲存的草稿。

## 2. 既有資料合約（必須 100% 保留）

- 單格固定 `48×48` RGBA，1–64 格（依 PNG 實際寬度除以 48 解析），預覽縮放與格線絕不寫入儲存資料。
- 右向為左向單一 `PixelCore.Document` 的精確水平鏡射；左／右任一方向儲存時同步更新 4 個 Drive 原檔（左 PNG、左 GIF、右 PNG、右 GIF），正／背面各自更新 2 個原檔（PNG、GIF）。
- 保留滑鼠點擊切換工具、跨影格選取複製貼上（含透明覆蓋、邊界裁切、一次貼上一筆復原）、固定全域色盤 GIF 編碼。

## 3. 技術方案比較與選定

- **方案 A（未選）**：本機 Python 後端處理 OAuth 與 Drive 寫入並回寫本機 `dist/assets/*.png`。限制僅能在單一本機使用，無法部署至純靜態 GitHub Pages。
- **方案 B（已選）**：純前端 Google Identity Services（GIS）OAuth Token Client + 瀏覽器直連 Google Drive REST API v3 + IndexedDB 遠端基準快取，搭配 GitHub Actions 自動部署 `dist/` 至 GitHub Pages。
  - 取捨：Access Token 有效約 1 小時（過期時提示一鍵續期授權），需在 Google Cloud Console 建立一次 OAuth「網頁應用程式」Client ID（屬公開識別碼，不含 Secret），並將 `http://127.0.0.1:4173` 與 GitHub Pages 網域加入「已授權的 JavaScript 來源」。

## 4. 模組架構與公開接口契約

遵守單一職責與 300 行軟上限，新增模組置於 `dist/`，外部參數抽離至 `dist/config/drive-config.json`：

| 檔案 | 職責 | 主要公開接口 |
| --- | --- | --- |
| `dist/config/drive-config.json` | Drive API 端點、目標資料夾 ID、預設 OAuth Client ID（可留空由介面填寫）、逾時與 scope 設定 | JSON 設定檔 |
| `dist/drive-auth.js` | 延遲載入 Google GIS 腳本、管理 OAuth Client ID（config 預設 + `localStorage` 覆蓋）、取得／續期／撤銷 Access Token（scope: `https://www.googleapis.com/auth/drive`） | `DriveAuth.init(config)`, `getClientId()`, `setClientId(id)`, `getState()`, `signIn({ prompt })`, `ensureToken()`, `signOut()`, `onChange(fn)` |
| `dist/drive-client.js` | 純 Drive REST API v3 封裝與純 JS MD5 校驗（可在 Node 單元測試） | `DriveClient.parseDriveId(url)`, `parseFolderId(url)`, `md5Hex(bytes)`, `inspectFile(fileId, token, expected)`, `downloadFile(fileId, token)`, `overwriteFile(fileId, bytes, mimeType, token, options)` |
| `dist/drive-sync.js` | 多檔覆蓋編排（2 檔或 4 檔）、防重複提交鎖、外部變更衝突比對、逾時後先核查再回報、遠端驗證、IndexedDB `remoteBaselines` 持久化與草稿協調 | `DriveSync.saveRecord(record, manifest, options)`, `fetchLatestFromDrive(record, manifest, options)`, `readRemoteBaseline(storageKey)`, `saveRemoteBaseline(entry)` |
| `dist/drive-ui.js` | Drive 區塊渲染（登入狀態、Client ID 設定折疊區與來源網址複製、逐檔進度／成功／衝突／失敗明細、手動同步最新版按鈕） | `DriveUI.mount(deps)`, `DriveUI.render(record)` |
| `dist/app.js` / `dist/index.html` / `dist/editor.css` | 最小侵入整合：IndexedDB 升級 v1→v2（新增 `remoteBaselines` store，不動既有 `documents`）、載入優先序與草稿保護提示、移除過時的 ChatGPT 雲端瀏覽器文案 | 既有介面與事件掛鉤 |
| `.github/workflows/deploy-pages.yml` | Push 到 `main` 時自動部署 `dist/` 至 GitHub Pages | GitHub Actions workflow |
| `PROJECT_MAP.md` | 專案靜態架構、模組契約與進度交接地圖 | 根目錄文件 |

## 5. 關鍵資料流與安全機制

### 5.1 權限範圍說明
- 必須使用 `https://www.googleapis.com/auth/drive`（不能用 `drive.file`），因為「動圖」資料夾內 336 個既有 PNG／GIF 並非由本 OAuth App 新建，使用 `drive.file` 會因權限不足無法讀取與覆蓋既有 File ID。

### 5.2 覆蓋既有原檔流程（逐檔驗證，非偽原子）
1. **白名單解析**：僅接受 `manifest.json` 對應角色與方向之 `png_url` / `gif_url` 解析出的 File ID，以及 `manifest.drive_folder_url` 解析出的資料夾 ID；左右向強制產生 4 個鏡射檔案。
2. **前置驗證與衝突檢查**：寫入前對每個目標呼叫 `GET /drive/v3/files/{id}?fields=id,name,mimeType,parents,size,md5Checksum,headRevisionId,version,modifiedTime,trashed&supportsAllDrives=true`：
   - 確認 `trashed === false`、`id`、`name`、`mimeType` 與 `parents` 包含「動圖」資料夾 ID。
   - 若本機已有上次已知遠端版本（`headRevisionId` / `md5Checksum`）且遠端已變更，停止寫入並顯示衝突選項（改載入遠端最新版，或使用者明確點擊「確認強制覆蓋」）。註：Drive API `uploadType=media` 不提供真正的伺服器端原子鎖，UI 文案如實標示為「寫入前版本檢查」。
3. **原地覆蓋上傳**：呼叫 `PATCH https://www.googleapis.com/upload/drive/v3/files/{id}?uploadType=media&...`（只更新檔案內容 bytes，保留原 File ID、檔名與資料夾，絕不呼叫 `POST`）。
4. **逾時不確定處理**：若上傳請求逾時或網路中斷，不盲目重送；先呼叫 `inspectFile()` 比對遠端 `md5Checksum` 是否已等於本次送出的 MD5，如實回報「已核查成功」或「狀態不確定，請先檢查再決定是否重試」。
5. **寫後驗證**：檢查回應的 `id`、`name`、`parents`、`size` 與 `md5Checksum` 是否與本次上傳的 PNG／GIF bytes 完全一致，通過才標記該檔 `已驗證`。
6. **部分成功回報**：逐檔顯示 2 或 4 個檔案各自狀態（成功／失敗／衝突／不確定），僅當該次所有目標檔案皆驗證成功時，才將整組狀態標為「已儲存並驗證」。

### 5.3 重開載入最新版本與草稿保護
- IndexedDB `sprite-pixel-editor` 由 v1 升級為 v2，保留 `documents` store（既有草稿與待覆蓋套件零損失），新增 `remoteBaselines` store（key: `storageKey`）。
- **載入來源順序**：
  1. 若本機 `remoteBaselines` 有已同步／已儲存的 PNG bytes，以其作為目前基準圖（即使未登入或離線重開，也立刻顯示剛存好的 7／8／9 格最新版本）。
  2. 否則以 `dist/assets/*.png` 作為基準圖。
  3. 載入 `documents` 草稿時，比對草稿對應的基準 hash（同時相容舊版 `sourceHash` 與新版 `baselineHash`），未儲存草稿永遠優先保留。
  4. 若使用者已登入 Drive 且主動點擊「從 Drive 檢查最新版」（或開啟自動同步）：
     - 若遠端 PNG 與目前基準不同且**沒有未儲存草稿**：直接更新基準與畫面並寫入 `remoteBaselines`。
     - 若**已有未儲存草稿**：保留草稿不動，顯示明確提示列讓使用者選擇「繼續保留本機草稿」或「套用 Drive 最新版（透過 `doc.reset()`，可按復原救回）」。
- **儲存驗證成功後**：將剛上傳驗證通過的 canonical PNG bytes 與遠端 metadata 寫入 `remoteBaselines`，更新記憶體內 `record` 基準並清除該組已存草稿（不影響其他角色草稿）。

## 6. 驗證計畫

1. **自動化測試（Node 測試腳本，無需外部套件）**：
   - `pixel-core.js` / `file-export.js` 既有合約回歸：左右鏡射、透明像素、跨格貼上、復原／重做、7／8／9 格解析與編碼。
   - `drive-client.js` & `drive-sync.js` 模擬測試：白名單驗證、錯誤 parent/MIME 拒絕、外部版本衝突阻擋與強制覆蓋、部分成功（例如第 3 檔失敗）逐檔狀態、逾時後 MD5 核查、成功後基準更新與 7／8／9 格重載、未存草稿不被靜默覆蓋。
2. **本機瀏覽器端到端驗證（`http://127.0.0.1:4173/`）**：
   - 啟動現有／更新後頁面，驗證工具按鈕點擊、選取複製貼上、復原重做、7／8／9 格匯出 PNG／GIF 預覽與下載、Drive 面板未設定／未登入／設定 Client ID 狀態切換。
3. **真實 Drive 寫入與 GitHub Pages**：
   - 使用者填入 Google Cloud OAuth Client ID 並登入後，於本機或 GitHub Pages 實測一次原檔覆蓋並核對 Drive File ID、檔名、資料夾與重開結果；未完成實測前如實標記「真實 Drive 寫入待使用者完成 OAuth 憑證設定後驗證」。
