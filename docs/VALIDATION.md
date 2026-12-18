# 已驗證行為與尚未驗證項目

更新日期：2026-12-18（v5：純前端 Google Drive GIS OAuth 覆蓋 + GitHub Pages）。

## 已完成自動化驗證（`node --test tests/*.test.mjs` — 16/16 通過）

- **Drive API 客戶端（`tests/drive-client.test.mjs`）**：
  - `parseDriveId` / `parseFolderId` 白名單解析與非法網址拒絕。
  - 純 JS `md5Hex` 與 Node `crypto` MD5 逐位元組完全一致。
  - `inspectFile` 驗證 `id`、`name`、`mimeType`、`parents`（動圖資料夾）並拒絕垃圾桶／不符目標。
  - `overwriteFile` 強制使用 `PATCH /upload/drive/v3/files/{id}?uploadType=media` 原地覆蓋，並驗證回傳 `id`、`parents`、`size`、`md5Checksum`。
  - 上傳逾時（`AbortError`）不盲目重送，改查遠端 MD5：相符則回報 `recoveredAfterTimeout`，不符則回報 `UNCERTAIN_TIMEOUT`。
- **OAuth 授權管理（`tests/drive-auth.test.mjs`）**：
  - Client ID 格式驗證與 `localStorage` 讀寫、未設定時回報 `MISSING_CLIENT_ID`。
  - GIS token 快取、臨近過期自動續期、使用者關閉視窗回報 `AUTH_CANCELLED`、登出撤銷 token。
- **多檔編排與基準同步（`tests/drive-sync.test.mjs`）**：
  - 正面更新 2 個原檔（9 格儲存驗證後寫入遠端基準）。
  - 左右向同步更新 4 個鏡射原檔；第 3 檔失敗時精確回報 `partial` 與逐檔狀態，不誤標整組成功。
  - 偵測外部版本變更回報 `conflict` 並阻擋寫入；明確指定 `forceOverwrite: true` 才執行覆蓋。
  - 檢查遠端最新版時，若有未存草稿且遠端像素不同回報 `draft-conflict`（保留草稿）；若遠端像素與目前底圖一致回報 `up-to-date`。
- **像素核心與匯出回歸（`tests/pixel-regression.test.mjs`）**：
  - 7、8、9 格增刪與單步復原／重做。
  - 右向鏡射邊界裁切跨格貼上（含透明像素覆蓋）與單步復原。
  - 7、8、9 格固定色盤 GIF89a 編碼（100ms 影格時間）。
- **原始素材完整性**：
  - 全部 168 張 `dist/assets/*.png` 與 `dist/assets/manifest.json` 通過 `checksums.sha256` 校驗零變動。

## 已完成本機瀏覽器實測（`http://127.0.0.1:4173/`）

- 頁面零 Console / Page Error 載入；`正面` 顯示 `2 個原檔`，切換 `左向` 顯示 `左向＋右向（同步鏡射） · 4 個原檔`。
- 滑鼠點選 `畫筆`／`橡皮擦`／`選取` 工具正常切換並自動進入修正模式。
- 複製影格至 9 格後匯出 PNG（`432 × 48 px · 9 格`）與 GIF（`48 × 48 px · 9 格`），兩者預覽與下載連結皆正常載入。
- 刪除影格至 7 格並重新整理頁面，IndexedDB v2 正確還原 7 格草稿；還原原圖可回復 8 格。
- 未設定 Client ID 時點擊「儲存並覆蓋」會自動展開設定區並顯示缺漏提示（不誤報已儲存）；`#drive-origin-text` 正確顯示目前來源網址；Client ID 格式驗證與清除運作正常。

## 尚未實測（需使用者完成 Google Cloud OAuth 設定）

- **真實 Google Drive 雲端原檔寫入**：因本環境不含使用者的 Google Cloud OAuth 網頁用戶端 ID，尚未對真實 Drive「動圖」資料夾執行實際 `PATCH` 寫入。待使用者填入 Client ID 並登入後，首次寫入請抽查原檔 ID、檔名、資料夾無副本且重開後載入最新格數。
