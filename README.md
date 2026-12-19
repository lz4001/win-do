# win-do

豆包（Doubao）用的 Windows 本机桌面操控技能：复用 DSH 原生窗口执行器与 D3D12 动画器，不依赖、不修改 DSH 安装与运行。

## 组件

- `dsh/cua-windows/` — DSH 窗口级 UIA/截图/后台窗口消息输入执行器。
- `dsh/animator/` — DSH D3D12 钴蓝高光边框（按需启动）。
- `bin/preview-host.exe`（源码 `src/preview-host.cs`）— 统一预览宿主：`--mode foreground`（单窗口 DWM 缩略预览）与 `--mode sandbox`（隔离桌面实时画面）；圆角、悬浮菜单（最小化/置顶/吸附↔自由缩放/关闭）、位置/模式/尺寸记忆；不再用 PowerShell + Add-Type 现场编译。
- `bin/virtual-cursor.exe` — 自研虚拟指针覆盖层（点击穿透、不抢焦点、贝塞尔移动/拖尾/波纹）。
- `server.mjs` — 常驻桥（127.0.0.1:47823，空闲自退），接原生执行器、动画器、虚拟光标与预览宿主；策略门/审计；`sequence` 批量。
- `bin/wscall.exe` — 唯一命令行入口（约 40–90ms；自动拉起桥；`--warm` 只预热不执行动作；`--port 47824` 连隔离桌面）。
- `bin/winnative.exe`（窗口/截图/剪贴板/PrintWindow 辅助）、`bin/winenum.exe`（窗口枚举）、`bin/sandboxd.exe`（隔离桌面助手：`WinSta0\WinDoSandbox`，支持 `bridge`/`preview`/`run`/`finish`/`destroy`/`status`）。
- `recipes/`（技能内配方）、`recipes.py`（检索工具）、`references/`（`actions.md` 全部 action；`workflow.md` 淘宝 CDP）、`icons/`。
- 已移除旧 wpm 引擎、`hud.ps1`、`call.py` 与第三方浏览器文档，保持技能轻量。

## 用法

见 `SKILL.md`。基本命令：

```powershell
$skills = "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills"
$cli = "$skills\win-do\bin\wscall.exe"
& $cli '{"action":"windows"}'
& $cli '{"action":"snapshot","hwnd":"<hwnd>"}'
& $cli '{"action":"click","hwnd":"<hwnd>","snapshotId":"<snap>","elementId":"<eid>"}'
& $cli --stop
```

收尾纪律：先完成所有窗口关闭/剪贴板/截图清理，**最后**再 `& $cli --stop`；停桥后不要再调用任何 `wscall.exe` 动作，否则会自动重拉桥。

隔离桌面模式（后台独立桌面，不占用户屏幕）：`sandboxd.exe bridge 47824`（已有桥则复用、只补预览窗；否则新建会话并自动弹出实时预览窗 `bin\preview-host.exe --mode sandbox --port 47824`）→ `sandboxd.exe run "<命令行>"` → `wscall.exe --port 47824 '<json>'` 操作 → 收尾：
- `sandboxd.exe finish ok 47824`：任务完成，关闭实时/静态预览、停桥清桌面、清理会话截图与临时文件，不再开预览窗。
- `sandboxd.exe finish incomplete 47824`：任务未完成，关闭实时预览、停桥清桌面后弹出静态截图预览窗 `sandbox-preview.ps1`（关闭时自删）。
- 手动关掉实时预览后需重开：`sandboxd.exe preview 47824`；不要重跑 `bridge`（会新建会话清空现场）。
- `sandboxd.exe status` 应显示 `desktopExists:false,windows:0`；详情见 `SKILL.md`「隔离桌面模式」。

临时状态：`%LOCALAPPDATA%\win-do\`；日志 `%TEMP%\win-do.log`；截图 `%LOCALAPPDATA%\win-do\shots\`；PID `%TEMP%\windo_dsh.pid`。