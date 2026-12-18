#!/usr/bin/env python3
"""Serve only this project's dist folder on loopback, without dependencies."""
import argparse
import functools
import http.server
from pathlib import Path
import threading
import webbrowser


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(description="像素動畫檢查室本機啟動程式")
    parser.add_argument("--port", type=int, default=4173)
    parser.add_argument("--open", action="store_true", dest="open_browser")
    parser.add_argument("--check", action="store_true", help="只檢查必要檔案，不啟動服務")
    args = parser.parse_args()
    directory = Path(__file__).resolve().parents[1] / "dist"
    required = ["index.html", "app.js", "pixel-core.js", "gif-export.js", "file-export.js", "assets/manifest.json"]
    missing = [name for name in required if not (directory / name).is_file()]
    if missing:
        parser.exit(1, "缺少檔案：" + ", ".join(missing) + "\n")
    if args.check:
        print("必要應用程式檔案齊全。")
        return
    if not 1 <= args.port <= 65535:
        parser.error("port必須在1至65535之間")
    handler = functools.partial(Handler, directory=str(directory))
    try:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    except OSError as error:
        parser.exit(1, f"無法啟動本機服務：{error}\n若該埠已有此工具，請開啟現有網址。\n")
    url = f"http://127.0.0.1:{args.port}/"
    print(f"像素動畫檢查室：{url}\n按 Ctrl+C 停止。", flush=True)
    timer = None
    if args.open_browser:
        timer = threading.Timer(0.3, webbrowser.open, args=(url,))
        timer.daemon = True
        timer.start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止本機服務。")
    finally:
        if timer:
            timer.cancel()
        server.server_close()


if __name__ == "__main__":
    main()
