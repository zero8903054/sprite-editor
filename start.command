#!/bin/bash
set -e
sprite_project_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
cd -- "$sprite_project_dir"
if ! command -v python3 >/dev/null 2>&1; then
  echo "需要 Python 3。請讓 Antigravity 協助使用本機現有的 HTTP 伺服器開啟 dist 資料夾。"
  read -r -p "按 Enter 關閉。" sprite_close_reply
  exit 1
fi
exec python3 scripts/serve.py --open
