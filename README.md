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

## 已完成

- 42 個角色、168 組正面／左向／右向／背面動畫。
- 播放、暫停、逐格、倍率、格線、四方向檢視與檢查備註。
- 可點擊切換的畫筆、橡皮擦、吸色、矩形選取。
- 複製／刪除影格，復原／重做，跨影格與角色複製貼上。
- 左右同步鏡射，原生 48×48 像素資料，1–64 格。
- 瀏覽器草稿、PNG 精靈圖／GIF 動圖匯出、頁內預覽及下載連結。
- 準備 Google Drive 原檔覆蓋資料包；它目前只準備資料，尚未直接寫入 Drive。

## 接手的首要目標

讓使用者按一次「儲存並覆蓋」，就能把目前修正版 PNG、GIF 更新至 Google Drive「動圖」裡的既有檔案，保留原檔 ID、名稱與資料夾。左右方向要一起更新，並持續維持鏡射。

具體的資料流程、必要授權、部分失敗處理與驗收項目都在 `HANDOFF.md`。

## 這份交接包的範圍

`dist/` 與目前已發布版本逐檔相同，包括完整 168 張來源 PNG。它不包含原網站瀏覽器裡尚未匯出的草稿、檢查備註、剪貼內容或待寫回資料；也不會帶入 ChatGPT 的 Google Drive 連線。

原站資料與來源版本記錄在 `SOURCE_VERSION.json`。原站部署設定只放在 `deployment/chatgpt-sites-reference.json` 作為參考，沒有放成此專案的啟用設定。原站仍可使用：

https://sprite-review-kaga-r48.jovialsorbet2.chatgpt.site

若要沿用原網址，可把 Antigravity 改好的專案交回原對話，透過原站的部署流程更新。
