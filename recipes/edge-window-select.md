# 选对本机 Edge 浏览器窗口（排除 PWA / WebView 组件）

## 何时用
任何“用我的 Edge 打开/操作”的任务动第一个动作之前。踩过的坑：装在任务栏的网页应用（DeepSeek、飞书、Notion、语雀等）也是 `msedge.exe` 进程，`windows {app:"msedge"}` 会把它当成 Edge，`show`/`openUrl` 全打到它身上。

## 判据（三条都满足才算浏览器窗口）
1. `kind` 为 `browser`（服务端按进程命令行判定：`--app-id=` / `--app=` / `--kiosk` / `--source-shortcut=` 任一出现即 `pwa`；`msedgewebview2.exe` 即 `webview`）。
2. UIA 里有标签页（`snapshot` 能看到 TabItem）和地址栏。
3. 标题以 `Microsoft Edge` 结尾，尺寸正常（不是 146×21 之类的最小化残窗）。

## 流程
```powershell
$cli = "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\win-do\bin\wscall.exe"
# 1. 选窗口：默认已剔除 pwa/webview，被剔除的在 skipped[]
& $cli '{"action":"windows","app":"msedge","kind":"browser"}'
# 2. count=0 且带 hint → 不要用 skipped 里的窗口，新建一个
& $cli '{"action":"launch","selector":"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"}'
# 3. 复选，拿到 hwnd 再 openUrl
& $cli '{"action":"windows","app":"msedge","kind":"browser"}'
& $cli '{"action":"openUrl","hwnd":"<hwnd>","url":"https://..."}'
```

## 坑
- `app` 匹配是子串匹配，`"msedge"` 也会命中 `msedgewebview2.exe`，所以只认 `kind`。
- 需要故意操作 PWA 窗口时（例如用户就是要开那个应用的窗口），显式传 `includeFakeBrowser:true`，并在回复里说明操作的是网页应用而不是浏览器。
- 有 PWA 窗口在前台时 `show` 会把它提到前台，看起来“浏览器打开了”，实际页面没变——动作后一定用 `screenshot` 或标题复核落地页。