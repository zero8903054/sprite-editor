# 已驗證行為摘要

更新日期：2026-12-18（v7：新增讀取指定資料夾／選取多檔，按上一張／下一張自動切換同資料夾檔案）。

## 自動化測試（`node --test tests/*.test.mjs` — 9/9 通過）

- **本機資料夾讀取（`tests/folder-source.test.mjs`）**：
  - `detectStripGrid` 正確解析 48×48（7／8／9 格）、64×64 水平圖條與非方形單張 PNG。
  - 掃描資料夾並忽略非圖片／隱藏檔與子目錄，自然數字排序（`1_hero.gif`, `2_hero.png`, `10_hero.png`），支援全部／僅 PNG／僅 GIF 篩選、讀取檔案 bytes 與持久化還原資料夾 handle。
  - 支援 `FileList` 多檔匯入排序與過濾。
- **資料夾匯出模組（`tests/folder-export.test.mjs`）**：
  - 選取資料夾、IndexedDB 重載還原、自建子資料夾（含非法名稱防呆）、切回根資料夾與取消／不支援瀏覽器退回。
- **像素核心與匯出回歸（`tests/pixel-regression.test.mjs`）**：
  - 7、8、9 格增刪與單步復原／重做、右向鏡射邊界裁切透明貼上、7／8／9 格固定色盤 GIF89a 編碼。
- **原始素材完整性**：
  - 全部 168 張 `dist/assets/*.png` 與 `dist/assets/manifest.json` 通過 `checksums.sha256` 校驗零變動。

## 本機瀏覽器實測（`http://127.0.0.1:4173/`）

- 零 Console / Page Error；頂部 `.source-bar`（內建角色庫／本機資料夾／開啟本機資料夾／選取多檔）排版清晰。
- 匯入 3 個真實 PNG（`01_bard_front.png`、`02_bard_left.png`、`03_bard_back.png`）後自動切入本機資料夾模式，隱藏四方向列，正確解碼 8 格 `48×48` 動畫。
- 連續點擊「下一張」依序切換 `1 / 3 檔` → `2 / 3 檔` → `3 / 3 檔` → 循環回 `1 / 3 檔`；點擊「上一張」正確切回 `3 / 3 檔`。
- 於本機檔案模式點擊匯出 PNG，正確產生 `03_bard_back.png`（`384 × 48 px · 8 格`）預覽與下載連結。
- 點擊「內建角色庫」無縫切回 42 角色（`1 / 168`）與四方向檢視。
