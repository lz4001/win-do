# win-do (DSH-native port)

豆包（Doubao）用的 Windows 桌面操控技能：直接复用 DeepSeek Harness (DSH) 的原生桌面组件，不依赖、不修改、不影响 DSH 安装与运行。

## 组件

- `dsh/cua-windows/` — DSH `dsh-cua-windows` 原生执行器整包（窗口级 UIA/截图/后台窗口消息输入）。
- `dsh/animator/` — DSH `dsh-cua-animations` D3D12 动画器（只负责钴蓝发光边框、贴合目标 z 序、不抢焦点）。
- `bin/virtual-cursor.exe` — 自研虚拟指针覆盖层（源码 `src/virtual-cursor.cs`）：蓝色半透明紧凑箭头，点击穿透、不抢焦点、不进普通截屏；跨窗口保持位置，贝塞尔曲线滑动 + 距离自适应 120–340ms + 轻拖尾/呼吸光晕/点击波纹/拖拽跟随，30s 闲置淡出。
- `preview.ps1` — 专用“AI 视角”小预览窗（DWM 实时缩略、置顶、记忆位置、动态标题、半透明白色悬浮菜单）。
- `preview.ps1` — 单窗口 AI 视角 DWM 实时预览：圆角、顶部半透明白玻璃悬浮菜单（鼠标移到窗内任意位置即出、移出即收）、标题自动同步目标窗口、最小化/置顶/吸附↔自由缩放/关闭、位置/模式/尺寸记忆、自由模式滚轮缩放。
- `server.mjs` — 常驻桥（127.0.0.1:47823）：原生 helper IPC + 动画器 stdio + 预览管理 + 策略门/审计。
- `bin/wscall.exe` — 首选极速 CLI（~40–90ms；自动拉起桥；`--port 47824` 可连隔离桌面桥）；`bin/winnative.exe` — 原生窗口/剪贴板/截图辅助；`bin/winenum.exe` — 窗口枚举；`bin/sandboxd.exe` — 隔离桌面助手（`WinSta0\WinDoSandbox`，源码 `src/sandboxd.cs`）。
- `call.py` — 旧版命令行入口（仍可用，保留兼容）。
- `icons/`、`references/builtin-browser.md` — 图标资源与豆包内置浏览器调用要点。
- `vendor/`、`hud.ps1` — 旧版 wpm 引擎（已不再调用，保留仅作回滚）。

## 用法

见 `SKILL.md`。基本命令：

```powershell
$cli = "<技能目录>\bin\wscall.exe"
& $cli '{"action":"windows"}'
& $cli '{"action":"snapshot","hwnd":"<hwnd>"}'
& $cli '{"action":"click","hwnd":"<hwnd>","snapshotId":"<snap>","elementId":"<eid>"}'
& $cli --stop
```

收尾纪律：先完成所有窗口关闭/剪贴板/截图清理，**最后**再 `& $cli --stop`；停桥后不要再调用任何 `wscall.exe` / `call.py`，否则会自动重拉桥。

隔离桌面模式（后台独立桌面，不占用户屏幕）：`sandboxd.exe bridge 47824`（会先关掉本机 AI 预览窗，并在本机桌面右上角自动打开实时预览窗 `sandbox-live-preview.ps1`，外观与交互同前台 AI 预览窗：圆角、悬浮菜单最小化/置顶/固定↔自由缩放/关闭、自由模式拖边角或滚轮缩放、状态记忆；后台线程经 `liveframe` 刷新隔离桌面画面）→ `sandboxd.exe run "<命令行>"` → `wscall.exe --port 47824 '<json>'` 操作（隔离桌面内不创建预览窗，截图自动回退 PrintWindow）→ 收尾用 `sandboxd.exe finish ok 47824`（任务完成，关闭实时预览窗且不再打开任何预览窗）或 `sandboxd.exe finish incomplete 47824`（任务未完成，关闭实时预览窗、停桥后在用户本机桌面弹出最后截图静态预览窗 `sandbox-preview.ps1`）→ 如本机桥开过再 `wscall.exe --stop`。`finish` 会结束隔离桌面全部进程并等待私有桌面销毁（`cleanup.desktopClosed:true`），同时清理会话截图、状态文件、`sandbox_live.png` 等实时预览文件和临时 Edge profile；`sandboxd.exe status` 应显示 `desktopExists:false,windows:0`。详见 `SKILL.md`「隔离桌面模式」。

临时日志：`%TEMP%\win-do.log`；截图：`%LOCALAPPDATA%\win-do\shots\`；PID：`%TEMP%\windo_dsh.pid`。