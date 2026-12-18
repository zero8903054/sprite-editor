# Antigravity 接手說明

日期：2026-12-18（Asia/Tokyo）。來源：目前已發布的編輯器第 4 版；精確 commit 見 `SOURCE_VERSION.json`。

## 1. 使用者要完成什麼

這是讓使用者逐一檢查、修正小型點陣角色走路動畫的工具。前期曾修正眼睛大小與閃動、角色跳動、黑色輪廓閃動／消失，以及左右向不鏡射、正面眼睛不對稱。軟體變更應保留現有素材與逐像素的可控性。

最新已完成選取複製貼上。仍待完成的主要目標是：在工具內直接按「儲存並覆蓋」，更新 Google Drive「動圖」的原有 PNG、GIF，而不是另建同名副本或要求使用者把資料帶回 ChatGPT 才寫入。

## 2. 來源與架構

目前是可直接提供服務的靜態 HTML／CSS／JavaScript，沒有 framework、bundler、package.json 或第三方 CDN。`dist/` 是手工維護的應用程式來源。

| 檔案 | 職責 |
| --- | --- |
| `dist/index.html` | 繁中介面、工具與按鈕 |
| `dist/style.css` | 播放器與響應式版面 |
| `dist/editor.css` | 像素工具、選區、匯出結果 |
| `dist/app.js` | 角色導航、載入、互動、草稿、檢查紀錄、匯出整合 |
| `dist/pixel-core.js` | RGBA 文件、影格增刪、筆畫與歷史紀錄 |
| `dist/gif-export.js` | 固定全域色盤 GIF 編碼 |
| `dist/file-export.js` | 同步 PNG／GIF 產物、待覆蓋資料包 |
| `dist/assets/manifest.json` | 角色、方向、來源 PNG、hash 與 Drive 檔案對應 |
| `dist/assets/*.png` | 168 張來源精靈圖 |

資料是 7 職業 × 3 階段 × 2 性別，共 42 個角色；每人正、左、右、背四個方向，共168組。來源圖條目前皆384×48，含8格48×48影格。這份包不需要登入 Drive 就能顯示本機素材；Drive原檔連結則仍由帳號權限控制。

## 3. 必須維持的資料合約

### 原生像素與影格

單格固定48×48 RGBA。縮放倍率與格線只用於預覽；保存與匯出須使用 `doc.frames`，不能擷取加上格線或選框的顯示canvas。`framesFromImage()` 已改為以實際圖寬除以48解析1–64格，並檢查高度48與整數格數。不要退回固定讀8格。

### 左右鏡射

`canonicalDirection('right')` 會回傳 `left`。兩方向共用同一份 `PixelCore.Document`；右向只在顯示、匯出、滑鼠／選區座標上做水平鏡射：`documentX = 47 - displayX`。影格增刪同樣同步。正面、背面各有獨立文件。

### 選取與複製貼上

矩形選區使用目前顯示方向的座標。剪貼簿為獨立RGBA深拷貝，保留透明像素；切換影格、角色或方向仍可貼上。貼上左上角由使用者點畫布指定，超出邊界裁切，透明像素會覆蓋目的地。一次貼上對應一筆stroke歷史，能一次復原／重做。選區和定位預覽不寫入影像資料。

### 匯出

PNG是水平圖條，尺寸為`48 * frameCount`乘48。GIF是48×48、預設每格100ms、無限循環，使用整段共用色盤，保留透明與純黑／純白。超過色數預算時會顯示減色提示，不能改成逐格各自量化造成閃色。

現在產物會留在匯出按鈕旁，附上檔名、尺寸、格數、預覽與下載連結。原本「兩個匯出按鈕沒反應」的實測結果是檔案成功下載到ChatGPT的雲端瀏覽器，而沒有出現在使用者的電腦；新版文案已區分「已產生」與下載要求，未宣稱已到使用者電腦。本機版請用使用者的本機瀏覽器驗證下載。

## 4. 草稿與跨環境移轉

| 資料 | 儲存位置 |
| --- | --- |
| 編輯文件草稿 | IndexedDB `sprite-pixel-editor`，store `documents` |
| 待寫回資料包 | 同一store，獨立 `drive-overwrite-v1:` key |
| 檢查備註 | localStorage `sprite-review-stable-v2-v1` |
| 檢視位置 | localStorage `sprite-editor-view-v2` |
| Undo／Redo、選區、剪貼內容 | 目前頁面記憶體 |

草稿key帶有manifest revision與canonical角色方向；載入時比對`sourceHash`。原站與localhost、不同主機名稱或埠號的儲存區不同。這份原始碼ZIP沒有搬移瀏覽器資料。

接手後若需要搬移現有修改，可先設計與驗證專案匯出／匯入，或讓使用者從原播放器取得PNG／待覆蓋資料包，再實作對應匯入。現有程式尚未提供通用專案匯入器。不可把「ZIP有來源素材」描述為「所有尚未保存的使用者修改已搬過來」。

## 5. Google Drive：現況與真正待辦

來源資料夾：
https://drive.google.com/drive/folders/1KUzZ-VvBV0chTCsuWrc-CDMo3E-42ADj

寫回目標「動圖」：
https://drive.google.com/drive/folders/10zk7fcTqHM3rzHQALTsjDm-W0oUqX43W

每個角色／方向的既有PNG及GIF URL已記錄在manifest中。應由這份映射解析目標檔案ID，實際寫入前再向Drive確認名稱、MIME與parent。不要對最初來源資料夾的靜態素材進行覆蓋。

### 已有的準備流程

`prepareDriveOverwrite()` 會產生包含影像實體bytes的JSON，schema為`sprite-drive-overwrite-v1`，state固定為`prepared-not-uploaded`。正面／背面準備PNG與GIF兩個原檔；左右準備四個原檔。內容包括角色ID、方向、原檔名、既有Drive ID、尺寸、格數、時間與base64 bytes。產生後保存在IndexedDB；若再編輯影格，快照比對會停用過期資料包。

### 為什麼尚未完成一鍵保存

現有ChatGPT Site是靜態網頁，無法直接呼叫對話裡的Google Drive原生工具；當時也沒有可供Site使用的binary upload／file reference轉接。原生對話工具可以取得本機檔案後更新既有Drive ID，但這不等於網頁已具備獨立執行的保存能力。

Antigravity環境的工具、帳號授權與部署能力需在該環境實際確認；本包不提供或移交ChatGPT的連線憑證。即使Antigravity能代為執行一次Drive工具，若使用者的目標是「以後自行按網站按鈕即可保存」，仍須實作應用程式執行時的授權與寫入流程。

### 建議的最小完成順序

1. 先在本機啟動現有版本，確認現有編輯與匯出可用。
2. 確認當前環境可用的Drive寫入能力與使用者帳號。若需OAuth或後端，先選定適合本機／部署環境的正式方案，再請使用者完成必要登入設定。不要把憑證寫進前端、來源或匯出資料包。
3. 將現成PNG／GIF產生流程接到真正的保存路由。寫入由使用者明確點擊觸發；以manifest白名單決定角色、方向及目標，防止同一份請求重複提交。
4. 更新原有檔案的bytes並保留ID、名稱與parent；先確認外部版本變化再處理衝突。依實際API提供的條件更新能力實作，不要把一次讀取比對宣稱為原子保護。
5. 每個PNG／GIF分別記錄成功或失敗。兩個或四個檔案不是天然原子交易；出現部分成功要具體顯示，逾時結果不確定時先核查，不盲目重送。
6. 驗證遠端結果：至少確認同一個檔案ID、大小、checksum或下載後bytes／影像內容，成功後才顯示「已儲存」。
7. 定義「重新開啟最新版本」的讀取來源。可從經授權的Drive讀最新檔，或維護與保存流程同步的應用程式資產；同步來源PNG與hash時須考慮既有草稿。不要保存成功但下次仍顯示舊圖，也不要讓hash變更靜默丟掉未儲存修改。

## 6. 完成判準

- 所有工具仍可用滑鼠按鈕切換。
- 任一正面／背面可保存PNG＋GIF；左右可保存四個鏡射檔案。
- 寫回後Drive ID、名稱、資料夾保持不變，沒有額外同名副本。
- 7、8、9格都能儲存與重新載入，內容不截斷、不補錯透明格。
- 跨影格貼上保留原色與透明，整次貼上可一次復原／重做；右向的座標轉換正確。
- 匯出PNG寬度與格數相符；GIF格數、時間、循環、透明與鏡射正確。
- 未登入、取消授權、網路失敗、衝突及部分成功都有清楚的實際狀態。
- 在使用者的本機瀏覽器驗證實際檔案下載；對尚未驗證的Drive寫入如實報告。

## 7. 原站與部署

原站是私人Site，網址記錄於README。此交接包的`dist/`保留已發布內容；`deployment/chatgpt-sites-reference.json`只是原站project與commit的參考，不是可直接沿用的部署憑證。

修改後若要更新同一個ChatGPT Site，可把完整專案交回原對話，沿用原站部署流程。若另行部署，應在新環境完成對應的存取、授權與保存設定。不要假定原站的登入及隱私設定會隨靜態檔自動出現在新主機。
