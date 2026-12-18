# -*- coding: utf-8 -*-
"""
win-do CLI (DSH-native)：
  python call.py '{"action":"windows"}'
  python call.py '{"action":"screenshot","hwnd":"10487172"}'
  python call.py --stop     # 停桥 + DSH 原生 CUA helper + animator + 预览小窗

常驻桥：本文件拉起 node server.mjs（127.0.0.1:47823），空闲 600s 自退。
"""
import ctypes
import json
import os
import socket
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER_JS = os.path.join(HERE, "server.mjs")
PORT = int(os.environ.get("WIN_DO_PORT", "47823"))
HOST = "127.0.0.1"
TMP = os.environ.get("TEMP") or os.environ.get("TMP") or "."
PID_FILE = os.path.join(TMP, "windo_dsh.pid")
LOG_FILE = os.path.join(TMP, "win-do.log")
CREATE_NO_WINDOW = 0x08000000


def _proc_alive(pid):
    try:
        h = ctypes.windll.kernel32.OpenProcess(0x1000, False, int(pid))
        if h:
            ctypes.windll.kernel32.CloseHandle(h)
            return True
    except Exception:
        pass
    return False


def _try_connect(timeout=0.3):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        s.connect((HOST, PORT))
        return s
    except Exception:
        try:
            s.close()
        except Exception:
            pass
        return None


def _ensure_daemon():
    s = _try_connect()
    if s:
        return s
    if not os.path.exists(SERVER_JS):
        raise RuntimeError("缺少 server.mjs")
    subprocess.Popen(
        ["node", SERVER_JS, "--daemon"],
        cwd=HERE, creationflags=CREATE_NO_WINDOW,
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        close_fds=True,
    )
    t0 = time.time()
    while time.time() - t0 < 20:
        time.sleep(0.15)
        s = _try_connect()
        if s:
            return s
    raise RuntimeError("win-do 桥启动超时（20s）")


def _stop_all():
    s = _try_connect()
    if s:
        try:
            s.sendall(b'{"action":"stop"}\n')
            s.settimeout(5)
            s.recv(4096)
        except Exception:
            pass
        try:
            s.close()
        except Exception:
            pass
    # 兜底：等桥清理并退出
    time.sleep(0.6)
    try:
        if os.path.exists(PID_FILE):
            txt = open(PID_FILE, "r", encoding="ascii").read().strip()
            pid = int(txt or "0")
            if pid and _proc_alive(pid):
                subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True,
                               creationflags=CREATE_NO_WINDOW)
            os.remove(PID_FILE)
    except Exception:
        pass
    # 清理旧版 hud 遗留
    for name in ("windo_hud.json", "windo_hud.pid"):
        try:
            p = os.path.join(TMP, name)
            if os.path.exists(p):
                os.remove(p)
        except Exception:
            pass
    print("stopped")


def main():
    argv = sys.argv[1:]
    if not argv:
        print(__doc__)
        return
    if argv[0] == "--stop":
        _stop_all()
        return
    payload = " ".join(argv)
    try:
        req = json.loads(payload)
    except Exception as e:
        print(json.dumps({"ok": False, "error": "bad json: %s" % e}, ensure_ascii=False))
        return
    try:
        s = _ensure_daemon()
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return
    s.settimeout(180)
    try:
        s.sendall((json.dumps(req, ensure_ascii=False) + "\n").encode("utf-8"))
        buf = b""
        while not buf.endswith(b"\n"):
            chunk = s.recv(65536)
            if not chunk:
                break
            buf += chunk
    except Exception as e:
        print(json.dumps({"ok": False, "error": "recv/send: %s" % e}, ensure_ascii=False))
        return
    finally:
        try:
            s.close()
        except Exception:
            pass
    out = buf.decode("utf-8", "replace").strip()
    sys.stdout.buffer.write(out.encode("utf-8"))
    sys.stdout.buffer.write(b"\n")
    sys.stdout.flush()


if __name__ == "__main__":
    main()