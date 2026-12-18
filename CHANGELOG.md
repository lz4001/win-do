# Changelog

## 1.1.0 - 2026-12-18

### 轻量化与去重
- 删除旧 `vendor/` wpm 引擎、`hud.ps1`、`call.py`、旧 `references/builtin-browser.md` 及日志/PDB 等非运行文件，技能包从约 15.7MB 降到约 8.5MB。
- 合并 `preview.ps1` 与 `sandbox-live-preview.ps1` 为单一 `src/preview-host.cs`，预编译为 `bin/preview-host.exe`，取消启动时 PowerShell + Add-Type 现场编译。
- 配方迁入技能内 `recipes/`，删除重复的淘宝配方入口；`references/actions.md` 集中存放完整 action 表。
- 重写 `SKILL.md` 与 `README.md`：收窄触发条件，明确只服务本机 Windows 应用与用户本机 Edge，专用 API 优先，不与内置浏览器/云端电脑技能重叠。

### 运行与隔离桌面
- `server.mjs`：空闲超时支持环境变量；`liveframe` 改走直接截图并丢弃并发重复帧，不再刷新空闲计时；PID 文件在监听成功后写入。
- `sandboxd.exe`：桥接复用；预览窗 PID/停止标记管理与统一清理；`finish ok` 不再打开预览，`finish incomplete` 才打开静态预览；所有预览子进程改用 ShellExecute 启动，避免父进程管道被子进程继承导致命令挂起。
- `sandbox-preview.ps1`：支持停止标记并清理自身临时文件。

### 预览窗口修复
- 自由模式支持四角等比例拖拽缩放与四边独立缩放，扩大圆角处的可命中区域，使用自绘拖拽循环避免原生非客户区尺寸限制。
- 窗口缩放、移动后悬浮菜单宽度/位置实时跟随，按钮布局同步重排，修复按钮点不到的问题。
- 修复菜单按钮鼠标捕获与响应，按下/松开状态稳定。
- 菜单显示/隐藏增加下滑淡入与上滑淡出动画；自由模式靠近窗口边缘时暂不弹出菜单，避免遮挡缩放拖拽。

### 工程
- 新增 Apache-2.0 `LICENSE`、`VERSION`、`CHANGELOG.md` 与 `tests/smoke.ps1` 冒烟脚本。