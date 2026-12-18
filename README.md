# 像素動畫檢查室：Antigravity 接手專案

這是目前已發布第 4 版的完整應用程式來源與角色素材，可直接在本機執行、繼續修改。前端是 HTML、CSS、JavaScript，沒有 npm 套件或建置步驟。

## 交給 Antigravity

1. 解壓縮整個 ZIP，保留 `sprite-editor-antigravity` 資料夾。
2. 在 Antigravity 建立專案，使用 **Add Folder** 加入這個資料夾；若使用 IDE 介面，開啟這個資料夾作為工作區。
3. 把 `ANTIGRAVITY_PROMPT.txt` 的內容貼給它。
4. 請它先讀 `HANDOFF.md`，啟動現有版本，再繼續實作。

官方專案說明：https://antigravity.google/docs/projects/
官方入門說明：https://antigravity.google/docs/getting-started/

## 在本機開啟

需要 Python 3；應用程式本身沒有第三方套件需求。在專案根目錄執行：

```sh
python3 scripts/serve.py --open
```

Windows 若使用 Python Launcher，可執行：

```powershell
py -3 scripts/serve.py --open
```

Mac 也可雙擊 `start.command`。若沒有 Python 3，請讓 Antigravity 使用環境中現有的靜態 HTTP 伺服器提供 `dist/`。

網址是 **http://127.0.0.1:4173/**。關閉伺服器可在終端機按 Ctrl+C。請透過 HTTP 開啟；直接雙擊 HTML 的 `file://` 方式不能可靠讀取 manifest。

後續盡量固定使用同一個主機名稱與埠號，讓瀏覽器能讀取原來的本機草稿。若 4173 已被占用，啟動程式會明確提示，不會自動換埠號造成草稿看似消失。

## 已完成（v5）

- 42 個角色、168 組正面／左向／右向／背面動畫（原始 168 張 PNG 零變動）。
- 播放、暫停、逐格、倍率、格線、四方向檢視與檢查備註。
- 可點擊切換的畫筆、橡皮擦、吸色、矩形選取。
- 複製／刪除影格，復原／重做，跨影格與角色複製貼上。
- 左右同步鏡射，原生 48×48 像素資料，1–64 格。
- 瀏覽器草稿（IndexedDB v2）、PNG 精靈圖／GIF 動圖匯出、頁內預覽及下載連結。
- **純前端 Google Drive 一鍵原檔覆蓋（Google Identity Services OAuth + Drive REST API v3）**：保留原檔 ID、名稱與「動圖」資料夾，左右向同步更新 4 個鏡射原檔，含前置版本衝突檢查、逐檔 MD5 驗證、部分成功明細、逾時核查與遠端基準快取。
- **GitHub Pages 自動部署**：Push 至 `main` 即自動發佈 `dist/`。

## 首次啟用 Google Drive 一鍵覆蓋（約 3 分鐘）

1. 前往 [Google Cloud Console](https://console.cloud.google.com/) 建立或選取專案，在「API 和服務 → 程式庫」啟用 **Google Drive API**。
2. 至「Google Auth Platform / OAuth 同意畫面」設定為外部（External），在「測試使用者」加入你擁有「動圖」資料夾權限的 Google 帳號。
3. 至「憑證 → 建立憑證 → OAuth 用戶端 ID」，應用程式類型選 **網頁應用程式（Web application）**。
4. 在「已授權的 JavaScript 來源（Authorized JavaScript origins）」加入你的網站來源網址：
   - GitHub Pages：`https://zero8903054.github.io`
   - 本機測試（選填）：`http://127.0.0.1:4173`
5. 複製建立好的用戶端 ID（結尾為 `.apps.googleusercontent.com`），貼進網頁右側「Google Drive 連線設定」並按「儲存設定」，即可點「登入 Google Drive」開始一鍵覆蓋原檔（也可將該公開用戶端 ID 寫入 `dist/config/drive-config.json` 的 `googleClientId` 欄位，跨裝置免重填）。

## 測試指令

```sh
node --test tests/*.test.mjs
```

## 這份交接包的範圍

`dist/` 與目前已發布版本逐檔相同，包括完整 168 張來源 PNG。它不包含原網站瀏覽器裡尚未匯出的草稿、檢查備註、剪貼內容或待寫回資料；也不會帶入 ChatGPT 的 Google Drive 連線。

原站資料與來源版本記錄在 `SOURCE_VERSION.json`。原站部署設定只放在 `deployment/chatgpt-sites-reference.json` 作為參考，沒有放成此專案的啟用設定。原站仍可使用：

https://sprite-review-kaga-r48.jovialsorbet2.chatgpt.site

若要沿用原網址，可把 Antigravity 改好的專案交回原對話，透過原站的部署流程更新。
