---
name: win-do
description: 仅当用户明确要求“操作我的电脑帮我做…”“你来直接帮我干…”“帮我打开/点击/输入/截图/操控本机窗口或桌面”时使用。Windows 桌面操控：窗口级 UIA/截图、后台消息输入、不抢鼠标、实时预览、隔离桌面。普通搜索/查询/问答等有专用 API 或工具可完成的任务不要用本技能。
---

# Win Do（DSH 原生桌面控制增强版）

## 触发范围（严格，优先级高于下文所有能力说明）
- **仅在这些情况使用本技能**：用户明确要求对这台电脑实施界面操作，例如“操作我的电脑帮我做…”“你来直接帮我干…”“帮我打开/点击/输入/截图/操控某个本机窗口、软件或桌面”。
- **明确不用本技能**：普通搜索、信息查询、问答、写作、数据处理等已有专用 API/连接器/内置工具能完成的任务（如知乎搜索/热榜、GitHub 操作、地图、金融数据等），即使提到某网站或应用也优先走对应接口，**禁止**因此打开浏览器或桌面。
- **仅在用户明确指定界面方式时才走浏览器/GUI**：例如“用 Edge 打开…”“在浏览器里帮我点…”“截个图给我看”“操作这个窗口/软件”；不得主动用本技能开 Edge 或拉预览窗。
- 用户手动明确要求浏览器/GUI 时，以用户指令为准；其余情况把桌面操控当作专用接口不可用时的最后兜底。

实现组成（两个原生 exe 直接拷自 DSH，放在本技能 `dsh/` 下；运行时完全不读写 DSH 安装目录、不连接 DSH 的 helper，不影响 DSH 运行）：
- `dsh/cua-windows/dsh-cua-windows.exe`：DSH 原生窗口执行器。按窗口读 UIA 树/截图；鼠标默认用窗口消息后台派发，不移动系统鼠标、不激活窗口；键盘输入短闪目标窗口后自动还原（DSH restore）。
- `dsh/animator/dsh-cua-animator.exe`：DSH D3D12 动画器。**只负责目标窗口钴蓝发光边框**（60s 后淡出、按 z 序贴在目标窗口正上方）；server 不再向它发送 `point`，避免和自研指针出现双光标。
- `bin/virtual-cursor.exe`（源码 `src/virtual-cursor.cs`，系统 csc 编译）：自研轻量虚拟指针覆盖层（点击穿透分层窗口，`UpdateLayeredWindow` 逐像素透明，不抢焦点、不进普通截屏）。蓝色半透明渐变箭头（紧凑尺寸、浅蓝描边），保留轻微移动拖尾、呼吸光晕、点击波纹与拖拽跟随；服务端先把窗口内物理坐标换算成屏幕坐标再下发；光标状态跨窗口保留，从上一落点用缓入缓出贝塞尔曲线滑向新目标（距离自适应时长约 90–220ms，短距离不拖沓、长距离有滑动感），带轻微弧线、移动拖尾、呼吸光晕、点击按下/波纹、拖拽跟随；点击后先到位再派发后台操作；30s 无操作自动淡出，隐藏后再次出现直接落在目标点。桥状态里的 `cursorRunning/cursorLastMoveMs` 可查。
- `preview.ps1`：单窗口“AI 视角”实时预览（DWM 缩略、圆角、长边 360px）。总在任务栏显示按钮（最小化到任务栏后点任务栏可还原），使用独立应用图标 `icons/app.png`（曜石黑蓝哑光圆角底 + 双层铂银细线窗框 + 香槟金聚焦光点，商务极简风，AppUserModelID=WinDo.AIView.v2）。顶部标题每约 0.24s 自动读取目标窗口当前标题，同一窗口内切标签/页面加载完成后也会更新，无需重开预览窗。悬浮菜单默认完全隐藏，**鼠标移到预览窗任意位置**立即在窗体顶部弹出（无动画、延迟≈1 个 tick）；鼠标离开窗体立即收起。菜单位置紧贴窗体顶部内缩（左 2、上 1、宽 = 窗体宽 - 4，高 30px），采用**分层窗口（WS_EX_LAYERED + UpdateLayeredWindow）**实现真正的逐像素半透明白玻璃菜单（白→浅灰蓝竖向渐变，alpha≈216→198，圆角 11px），图标保持不透明，仅按下时降到 0.62 并略缩小。菜单 4 个纯图标 PNG 按钮（icons/min|pin|attach|free|close.png，白色扁平底图反相着色为深石板灰，悬停提亮+1.08 放大+淡蓝圆角底，按下缩小变暗，激活态蓝色药丸底）：①横杠＝最小化到任务栏 ②图钉＝置顶切换 ③磁铁/对角双箭头＝吸附固定 ↔ 自由缩放切换 ④×＝关闭。
  - **位置/模式/尺寸记忆**：位置、吸附/自由模式、自由尺寸统一写入 `%LOCALAPPDATA%\win-do\preview_state.txt`（格式 `x y attachedFlag freeW freeH`，同时兼容旧 `preview_free_size.txt`）。拖动结束、自动外移、切换模式、进入自由模式缩放、关闭窗体时都会保存；下次启动（含桥自动拉起预览窗）原样恢复上次的位置、模式和自由尺寸，不再强制贴回目标右下角。
  - 吸附固定（默认）：自动贴目标窗口右下角并跟随移动；尺寸固定（滚轮不缩放、窗体边框不响应缩放，仅内部 6px 边缘之外可拖动）。**可拖动移动**，松手后自动磁吸对齐：目标窗口四条边、屏幕工作区边缘、以及其它可见顶层窗口的四条边（阈值 24px，横纵独立吸附）；一旦手动挪过就保持用户位置，不再跟随目标。
  - 自由缩放：不吸附、不跟随目标；可拖任意位置，窗体自行处理 WM_NCHITTEST，四条边/四角 6px 内可拖拽缩放，滚轮按 10% 比例缩放（160–960px）。尺寸即写即存，下次切回自由模式或下次启动沿用；切回吸附模式回到 360 长边固定尺寸并重新贴回目标右下角。
  - 置顶：默认置顶；点击图钉切换。取消置顶会立即把预览窗与菜单降到目标窗口正下方（不会停在普通窗口最上层造成“假置顶”）；恢复置顶先临时收起菜单、主窗进入置顶层后再恢复菜单，约 0.1s 内完成。`WIN_DO_NO_IDLE=1` 环境变量可让桥进入测试模式（不自动清理高光/预览窗）。独立（自由缩放）模式保留用户摆放位置，120s 空闲后才自动关闭。
- `server.mjs` + `call.py`：常驻桥（127.0.0.1:47823，空闲 600s 自退），把一次命令行 JSON 转给原生执行器并接上边框动画器、自研虚拟光标与预览窗。每次窗口操作**并行**触发动画器 `settle` 亮起目标边框；20s 无请求自动清高光、隐藏光标并关吸附态预览窗；停桥时一并关闭 `virtual-cursor.exe`。支持 `actions` 与 `sequence` 一次请求串行执行多步；内置策略门（`policy.json`）、审计日志（`%LOCALAPPDATA%\win-do\audit.jsonl`）和 DSH 对齐动作集。
- `bin/winenum.exe`：本地快速窗口枚举（约 0.1s，仅用于 `windows` 列表与定位 hwnd）。
- `bin/winnative.exe`（源码 `src/winnative.cs`，系统 csc 编译）：~0.2s 原生辅助，提供 `monitors`、窗口最小化/还原/移动/缩放/置顶、UIA `get`/`focus`/`wait`、剪贴板读写、鼠标按下抬起、系统空闲检测、全屏截图与截图裁剪/缩放、`printshot`（PrintWindow 窗口截图，隔离桌面回退用）。替代一次性 PowerShell 冷启动。
- `bin/sandboxd.exe`（源码 `src/sandboxd.cs`，系统 csc 编译）：隔离桌面助手。在当前 window station 创建私有 Windows 桌面 `WinSta0\WinDoSandbox`，把进程投到该桌面上启动，用于后台跑不占用户屏幕和焦点的任务（用法见下节）。

## 隔离桌面模式（Win Do Sandbox：后台独立桌面，不占用户屏幕）

用户要求「开隔离桌面 / 后台跑别占我屏幕 / 别动我当前桌面 / 自己开个桌面干活」时用本模式；用户想用豆包自带的**云电脑（远程专属云电脑）**则属于豆包输入框「本地电脑/云电脑」切换的产品能力，本技能不能代为开通，只能提示用户切到云电脑；本地隔离桌面用下面的 `sandboxd.exe` 自建，等价实现“后台独立桌面、用户桌面无窗口无焦点占用”。

1. **起隔离桌面桥（专用端口 47824）**：
   ```powershell
   $sd   = "C:\Users\liyue\AppData\Local\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\win-do\bin\sandboxd.exe"
   $cli  = "C:\Users\liyue\AppData\Local\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\win-do\bin\wscall.exe"
   & $sd bridge 47824
   ```
   会在 `WinSta0\WinDoSandbox` 上以后台方式启动一个 `server.mjs`（带 `WIN_DO_PORT=47824`、`WIN_DO_SANDBOX=1`），约 2–3s 就绪。`windows/snapshot/click/type/screenshot/window/launch…` 等全部动作照常可用，只需在 `wscall.exe` 后加 `--port 47824`。
2. **在隔离桌面启动应用**：`& $sd run '"<exe 完整路径>" [参数...]'`（整条命令行作为一个字符串参数传入；可多次调用叠加多个应用）。例：
   - 记事本：`& $sd run "C:\Windows\System32\notepad.exe"`
   - Edge（**必须用独立用户数据目录**，避免和用户本机 Edge 抢 profile/单实例冲突）：
     `& $sd run '"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --user-data-dir="C:\Users\liyue\AppData\Local\win-do\sandbox-edge-profile" --no-first-run --no-default-browser-check about:blank'`
   单实例应用（已在本机运行的微信/QQ/豆包等）新启动可能只会唤起用户本机已有实例，这类应用不适合隔离桌面。
3. **操作隔离桌面里的窗口**：`& $cli --port 47824 '{"action":"windows"}'` → 拿 hwnd → `snapshot`/`screenshot`/`click`/`setValue`/`typeText`…，流程和普通模式完全一致。此端口不会自动拉起桥，必须先用 `& $sd bridge 47824`。
   - 隔离桌面不是当前活动桌面，DSH 自带抓屏会失败，server 已自动回退到原生 `printshot`（PrintWindow，窗口截图可用；Chromium/Edge 实测正常）。`fullScreen:true` 截的是当前活动桌面而非隔离桌面，隔离模式不要用，统一用窗口 `screenshot {hwnd}`。
   - 隔离桌面内部的预览小窗、钴蓝高光、虚拟指针、动画器都运行在隔离桌面内部，不花屏不抢焦点；用户在本地桌面能看到的是 `bridge` 自动弹出的**实时预览窗**（`sandbox-live-preview.ps1`，见下条），不影响动作派发与截图。
   - UIA `snapshot` / `setValue` / `invoke` / `click` 与隔离桌面内 Edge 页面、记事本均实测可用；坐标点击建议用 `screenshot` + `space:"image"`。
4. **预览窗规则（硬性）**：进入隔离桌面（`sandboxd bridge 47824`）时会自动关掉用户本机桌面上已有的 AI 预览窗，并在**本机桌面右上角自动弹出实时预览窗** `sandbox-live-preview.ps1`。该预览窗与前台 AI 预览窗（`preview.ps1`）**同步同一套外观和交互**：圆角（RADIUS 16 + DWM 圆角）、紫色描边、独立任务栏图标、鼠标移入顶部弹出半透明悬浮菜单（最小化到任务栏 / 置顶 / 吸附固定↔自由缩放 / 关闭）、原生平滑拖动；自由缩放模式下可拖边角缩放 + 滚轮缩放，位置/模式/尺寸记在 `sandbox_preview_state.txt`。画面由后台线程约每 0.36s 向 47824 发 `{"action":"liveframe"}` 取隔离桌面当前活动窗口的小图 `%LOCALAPPDATA%\win-do\sandbox_live.png`，只在画面真正变化时才重绘（双缓冲、拖动不卡不闪）；隔离桌面暂无窗口时显示等待提示。隔离桌面内部执行动作一律**不创建预览窗**（`WIN_DO_SANDBOX=1` 时 `PreviewManager.touch` 直接返回）。任务结束时：**完成 → 实时预览窗立即关闭、不再打开任何预览窗；未完成 → 实时预览窗关闭后弹出本机静态预览窗**（见下条 `finish`）。用户手动关掉实时预览窗不影响隔离桌面继续运行（需要重开时重跑一次 `sandboxd bridge 47824` 或单独启动 `sandbox-live-preview.ps1`）。
5. **收尾（必做，用 `finish` 代替手动 stop+destroy）**：`finish` 会先写停止标记关闭实时预览窗（超时再按 `sandbox_live_pid.txt` 结束），再停隔离桌面桥、结束隔离桌面上所有进程（窗口所属进程 + 记录的启动进程树，`taskkill /T /F`），等系统销毁私有桌面对象（输出 `cleanup:{killed,failed,desktopClosed}`），并清理本次会话残余文件：隔离桌面产生的截图、`%LOCALAPPDATA%\win-do\sandbox_last.json`、`sandbox_shots.txt`、`sandbox-pids.txt`、`sandbox_live.png`、`sandbox_live_pid.txt`、`sandbox_preview_stop.txt`、`sandbox_preview_state.txt`、临时 Edge 配置目录 `sandbox-edge-profile`。开始新会话时 `bridge` 也会先关掉上一轮实时预览并清掉上一轮残留。
   - `& $sd finish ok 47824`：任务**完成**（用户目标已达成并验证过）→ 上述清理全部执行，**预览窗保持关闭不再打开**。
   - `& $sd finish incomplete 47824`：任务**未完成**（失败、被阻塞、缺信息、等待用户接管、中途放弃等）→ 先关实时预览窗，停桥 + 清进程 + 关桌面 + 清 profile 后，自动在用户本机桌面右上角弹出静态预览窗 `sandbox-preview.ps1`，显示隔离桌面最后一张 `screenshot` 的画面与窗口标题（拖动可移动，点 ✕ 或 Esc 关闭；关闭时预览脚本自动删除那批截图和状态文件；隔离期间没截过图则显示占位提示）。所以隔离模式下关键步骤后要截一张图留底，方便未完成时定位。
   - 必须按实际结果选 `ok` / `incomplete`，不要一律填 `ok`；`finish` 输出 `previewOpened` 和 `cleanup.desktopClosed` 可确认，**必须 `desktopClosed:true`**。完成后可再跑一次 `& $sd status`，应返回 `{"desktopExists":false,"windows":0}`；再按普通收尾 `& $cli --stop`（如本机桥开过），并用 PowerShell 复查 47823/47824 无监听、无 `node`/`dsh-cua`/`animator`/`virtual-cursor`/`preview.ps1`/`sandbox-live-preview.ps1`/`sandbox-preview.ps1` 残留。

## 浏览器选择：默认用用户原本的 Edge；仅淘宝专用任务用调试 Edge CDP；可显式切豆包内置浏览器

- **默认（未特别说明）**：用户说“打开网页/帮我查一下/搜一下/上 B 站”等一般网页任务 → 直接用**用户原本的 Edge**（正常 profile 和登录态），走窗口通道：`windows {app:"msedge"}` 取 hwnd → `openUrl {hwnd,url}` → `snapshot`/`screenshot`/`click`。**不要**为普通网页任务启动 `browser-run.mjs --launch`，**不要**开固定调试 profile `%TEMP%\edge-debug-profile`。禁止用 `Start-Process msedge <url>`。如果当前没有任何 Edge 窗口：`launch {"selector":"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"}`（用绝对路径 selector；`app:"msedge"` 曾匹配失败）→ 等 1–2s → `windows {"app":"msedge"}` 取 hwnd。
- **仅淘宝/天猫专用流程**（淘宝按关键词/价格区间批量加购、购物车前 N 项删除等配方 `taobao-edge-cart` / `taobao-cart-delete`）才使用本技能 **调试 Edge + 本地 CDP 工作流** `bin/browser-run.mjs --launch --port 9222`（固定调试 profile，保留淘宝登录态；整件事一个脚本跑完）。其他网站不套用这套流程；其他软件/网站走通用执行层或原本浏览器窗口通道，以后另做独立站点适配器。
- **用户明确说“用豆包浏览器 / 豆包内置浏览器 / 内置浏览器里干活”** → 不要碰 Edge，改用 `omni_device_use` 工具（持久 Node REPL，`gcu` 已绑定）驱动豆包内置浏览器 `browserId: 'bib'`。调用要点（完整说明见同目录 `references/builtin-browser.md`）：
  1. **REPL 变量只能直接赋值**（`tab = await gcu.getTab(tabId, {browserId: 'bib'})`），禁止 `let` / `const` / `var`；页面 DOM（`document`/`window`/`location`）只能写在 `tab.evaluate(String.raw`...`)` 里，且要有外层 `return`。
  2. **首次调用做一个入口调用**（可赋值），先读返回的引导与状态再继续：新建/打开页 `tab = await gcu.createBrowserTab('bib', url)`；列标签 `await gcu.listTabs({browserId: 'bib'})`；绑定已知标签 `tab = await gcu.getTab(tabId, {browserId: 'bib'})`；列浏览器 `await gcu.listBrowsers()`。
  3. **观察→操作→观察**：`await tab.getState()` 拿 AX 状态（编号节点，如 `16 button "搜索"`）→ `await tab.click(16)`、`await tab.typeText(16, '关键词', {mode: 'replace', submit: true})`、`await tab.pressKey('Enter')`、`await tab.scroll(8, 'down', 900)`、`await tab.goto(url)`（同一格内配对 `getState()`/`extractContent()`）；读取：`await gcu.write(await tab.extractContent())`、`await gcu.write(await tab.readAll(tab.locator('...'), {fields: ['text', 'href'], limit: 500}))`、`await tab.screenshot()`；过滤/裁剪前给自动输出的调用加 `{emit: false}`，再 `await gcu.write(...)`，不要重复输出。需要确认签名时 `await gcu.write(await gcu.documentation.get('browser-use-core'))`。
  4. **登录/验证码/人工确认** → 调 `interaction_request_action`，`type="browserControl"`，把当前登录页留在最前标签交给用户，回来后重新 `getState()` 再操作。
  5. **两个通道不混用**：内置浏览器 `bib` 不共享本机 Edge 的窗口/登录态；`Win Do` 够不到 `bib`，`gcu` 也够不到本机 Edge 窗口。用户没指定别擅自切换；指定了就只用 `bib`，不要因为某通道不可用就偷偷换回 Edge（如实告诉用户）。
  6. **清理**：豆包内置浏览器里自己开的临时标签用 `await tab.close()` 收尾，保留用户原有标签；不要用 `Win Do` 去关豆包 App/内置浏览器的窗口。

## 配方缓存（recipes，按需命中，零查询开销）

重复性流程放硬盘缓存：`%LOCALAPPDATA%\win-do\recipes\`（正文 `<id>.md`，`index.json` 仅归档）。
- **内联索引（直接看这一行，不运行任何脚本、不额外调工具）**：
  - `taobao-add-to-cart` — 淘宝按关键词批量加购 N 件商品到购物车（豆包内置浏览器 bib）；正文：`%LOCALAPPDATA%\win-do\recipes\taobao-add-to-cart.md`
  - `taobao-edge-cart` — 淘宝按关键词/价格区间本地 CDP 批量搜索筛选加购（本机 Edge 调试 profile，脚本闭环）；正文：`%LOCALAPPDATA%\win-do\recipes\taobao-edge-cart.md`
  - `taobao-cart-delete` — 淘宝购物车（本机 Edge）：识别前 N 项、按关键词筛选并逐项删除；正文：`%LOCALAPPDATA%\win-do\recipes\taobao-cart-delete.md`
- **沉淀边界**：可复现的多步流程写配方缓存；跨场景的通用规则/踩坑写本文件“防踩坑”；程序缺陷直接修 server/helper/wscall 代码，不要只靠文档绕过或把一次性流程塞进 SKILL.md。
- 命中（用户需求与上面的名字/场景明显一致）→ 用一次 Read 读对应正文，按流程做；未命中 → 不读文件、不调用 `recipes.py`，直接常规流程。
- 任务成功后若流程明显可复用，再写 `<id>.md` 到该目录、更新 `index.json`，并在这行索引补一条（不要把一次性技巧写回本 SKILL.md）。
- `recipes.py`（list/match/show）只用于人工维护/检索缓存，执行任务时不要拿它当前置步骤。

## 调用方式

```powershell
$cli = "C:\Users\liyue\AppData\Local\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\win-do\bin\wscall.exe"
& $cli '{"action":"windows"}'
& $cli '{"action":"snapshot","hwnd":"10487172","maxElements":400}'
& $cli '{"action":"screenshot","hwnd":"10487172"}'
& $cli '{"action":"click","hwnd":"10487172","snapshotId":"…","elementId":"42/…"}'
& $cli --stop     # 停桥 + CUA helper + 动画器 + 预览小窗
```

- 首选 `bin\wscall.exe`（.NET 极速客户端，~40–90ms 往返，自动拉起桥）；旧的 `python call.py '<json>'` / `python call.py --stop` 仍可用（~130ms 往返）。
- 首次调用自动后台拉起桥（冷启动约 3–5s：helper 拉起 + 首次解析目标应用 ~2.4s；之后同一窗口暖态单步约 0.2–0.6s；`monitors/window/get` 原生辅助约 0.2–0.4s）。
- 所有返回均为单行 JSON：成功 `{"ok":true,...,"level":4|3|2|1,"door":"silent|background|foreground-flash|takeover"}`，失败 `{"ok":false,"error":"…","code":"…"}`。
- 任务结束**最后**执行 `& $cli --stop` 收尾；停桥后不要再调用任何 `wscall.exe` / `call.py` 动作，否则会自动重新拉起桥。

## 策略门与审计（对齐 DSH，默认 balanced 不挡日常操作）

配置文件 `%LOCALAPPDATA%\win-do\policy.json`（不存在则用默认值，改完下一次请求即生效，无需重启）：
- `policy`: `readonly`（只许读动作，写动作返 `policy_denied`）| `quiet` | `balanced`（默认，允许 L4 静默 + L3 后台）| `full`（允许 L1 门控）。
- `takeoverAllowed` / `mouseInjectAllowed` / `keyInjectAllowed`：默认 `false`。只有 `policy=full` + 对应开关为 true + 调用显式 `takeover:true` 才放行 L1（`useSystemInput:true` / `mouse down/up`），否则拒绝并给 `policy_denied` 或 `takeover_unavailable` / `mouse_inject_unavailable`。
- `appLaunchAllowed`: 默认 `true`；`appLaunchAllow`: 默认 `[]`（空=不限制）；非空时 `launch` 的 `target/app/selector/exe` 必须精确匹配其中一项，否则 `app_launch_denied`。
- `audit`: 默认 `true`，每次调用追加一行到 `%LOCALAPPDATA%\win-do\audit.jsonl`（action、hwnd、level、door、ok、code、ms；文本只记长度不记内容）。
- 拒绝码：`invalid_argument` `policy_denied` `takeover_unavailable` `mouse_inject_unavailable` `app_launch_denied` `stale_snapshot` `stale_screenshot` `ambiguous_target` `unreachable` `window_unavailable` `timeout`。

## 核心流程（DSH 契约）

1. `windows` 拿窗口 hwnd（含 app/title/bounds/isOnScreen/foreground）。
2. **元素操作**：`snapshot {hwnd}` 取 UIA 树和 `snapshotId` → 用树里方括号内的 `elementId` + 同一个 `snapshotId` 调 `click` / `invoke` / `setValue`。快照失效（`STALE_SNAPSHOT`）就重新 `snapshot`；每个元素动作前都要保证 snapshot 是新的。
3. **坐标操作**（浏览器/画布）：先 `screenshot` 或 `snapshot` 观察一次，再 `click {hwnd,x,y}`（坐标 = 最近一次窗口截图/观察里的窗口物理像素，窗口左上角为 0,0；`relative:true` 时 x/y 为 0–999 千分比）。Win32 子控件优先用 `snapshot` + `elementId`，必要时 snapshot 后再用坐标点。
4. 每次窗口操作会立刻 `settle`：目标窗口钴蓝边框在动作派发**之前**就亮起（约 60s 后淡出）；带坐标的指针动作由 `virtual-cursor.exe` 先滑到目标（120–340ms 自适应，空闲 30s 淡出），到位后再派发操作，点击/拖拽波纹随之播放；全程不移动真实鼠标、不激活目标窗口。注意：`invoke` / `setValue` 以及元素级 `click {elementId}` 可能没有屏幕坐标，此时不会播虚拟指针（只有 `click {x,y}` / `hover` / `drag` 才有轨迹和波纹）；想让用户看清操作位置时，优先用 snapshot 定位后改用截图+坐标点击。
- **同一时刻只高亮一个窗口（全通道统一焦点标准）**：无论是 `wscall` 动作还是本地 CDP/脚本工作流，焦点到哪个窗口，钴蓝高光边框和预览就跟到哪个窗口；切换到另一个 hwnd 时，桥先对 DSH 动画器发 `clear` 清掉旧窗口的钴蓝边框，再对新窗口 `settle`，不会出现两个窗体同时高亮的画面。`browser-run.mjs` 默认在任务页 attach 后按所在 Edge 顶层窗口调用一次 `highlight` 并每 6s 心跳保持（超过桥 20s 空闲也不会灭）；**高光绑定窗口而不是标签页**，同一窗口内复用/切换标签不重复发 `highlight`，只在 hwnd 变化时切换高光/预览，避免预览刷新闪烁。淘宝任务使用常驻任务标签页（`browser.taskPage('taobao')`），不按任务或按商品反复 `newPage` / `page.close`；确需新标签时只在当前 Edge 窗口内开（`newWindow:false`），不另开窗口。任务结束/异常时清除本次高光并停掉自己拉起的桥；调试 Edge 窗口本身常驻复用，避免反复开关窗。启动调试 Edge 记录并恢复用户原前台窗口，不抢焦点不把焦点丢在外头。**虚拟指针不随 `clear` 消失**：它保留上一次屏幕坐标，下一动作时直接从旧落点滑到新窗口目标点（跨窗口连续滑动，不闪跳、不出现双指针）。
- **全屏视频/独占全屏边界**：用户前台在播全屏视频时，Windows 会把全屏窗口提升到普通置顶窗口之上，虚拟指针和边框可能被它盖住；这是系统行为，不影响后台点击派发，不要为此抢占前台或关用户的视频。退出全屏后的下一次指针动作会重新置顶。
- **Edge 多窗口**：用户常把一个标签拖出来单独成一个 Edge 窗口。要操作“原来那个 Edge”时，`windows {app:"msedge"}` 里会出现多个 msedge 窗口——按标题（如“和另外 N 个页面”N 更大、或用户点名的那页标题/内容）指定 hwnd，不要按 `foreground` 或“最近创建”去猜（拖出来的窗口往往刚被激活）。打开新页面一律用 `openUrl {hwnd, url}`（动作只落在该 hwnd 的 Edge 窗口内），绝不用 `Start-Process msedge <url>`。
5. 操作窗口时只保留一个 AI 预览窗：切换到另一个 hwnd 会原地切换预览源，不再弹出多个。默认吸附在目标右下角、固定尺寸并跟随目标移动；**鼠标移到预览窗任意位置**菜单立即在顶部弹出（无延迟动画），鼠标移出窗体立即收起；4 个图标按钮分别是：最小化到任务栏 / 置顶开关 / 吸附固定↔自由缩放 / 关闭。关闭当前目标后，切到新窗口会再次出现；也可用 `preview` 显式重开。
6. 任务被中断或结束而不再有请求时：20s 无请求自动清掉高光边框并关闭吸附态预览窗（自由缩放态 120s）；桥在 600s 后整体退出。`call.py --stop` 立即全清。

## 常用 action

| action | 参数 | 说明 |
|---|---|---|
| `windows` | `visibleOnly? app? title?` | 快速列窗口：hwnd/windowId/app/title/pid/exe/bounds/isOnScreen/minimized/foreground |
| `monitors` | — | 显示器列表：bounds/workingArea/primary/deviceName |
| `snapshot` | `hwnd maxElements? maxDepth? interactableOnly? find? root? depth? sinceSnapId?` | 窗口级 UIA 树；返回 `snapId`/`snapshotId`/`tree`/`elements[{label,elementId,controlType,name,automationId}]`/`count`；`sinceSnapId` 返回 `diff{added,removed,changed,counts}`；`find` 正则过滤，`root` 取子树，`interactableOnly:true` 只留带 patterns 的节点 |
| `screenshot` | `hwnd` 或 `fullScreen:true`；`region? [x,y,w,h] maxWidth? maxEdge?` | 截图存 `%LOCALAPPDATA%\win-do\shots\`；返回 `shotId/path/width/height/imageSize/scale/screenRect/bounds/regionApplied`。`scale` 是图像/窗口缩放比（≈ 图像像素 ÷ 窗口物理像素）；用 `space:"image"` + `shotId` 会自动换算，不要自己手乘 |
| `click` | `hwnd elementId+snapshotId` 或 `hwnd x+y`；`space? "image"/"screen"` `shotId?` `label?` `clickCount? mouseButton? modifiers? holdMs?` | 后台点击；默认 x/y 为窗口物理像素（旧约定）；`space:"image"` 配合 `shotId` 用截图图像坐标，自动按 `scale`/裁剪换算；`space:"screen"` 用屏幕绝对坐标 |
| `hover` / `mouseMove` | `hwnd x+y` 或 `elementId+snapshotId` | 后台鼠标移到目标并播虚拟指针移动动画 |
| `drag` | `hwnd fromX/fromY/toX/toY`（或 `relative`） | 后台拖拽，带虚拟指针拖拽动画 |
| `scroll` | `hwnd x+y deltaLinesX? deltaLinesY?` | 滚动（系统输入，会短闪目标窗口前台） |
| `type` / `typeText` | `hwnd text` | 文本输入（系统输入，会短闪目标窗口前台后还原） |
| `key` / `pressKey` | `hwnd key modifiers?` | 按键（后台键盘消息，部分控件需先聚焦） |
| `paste` | `hwnd text format?` | 粘贴（系统输入） |
| `invoke` | `hwnd snapshotId elementId` | 直接触发 UIA Invoke |
| `setValue` | `hwnd snapshotId elementId value` | UIA 赋值 |
| `get` | `hwnd elementName` 或 `label+snapId`；`property?` | 读单个 UIA 属性，属性闭集：`value|bounds|name|enabled|patterns|automationId|offscreen|controlType|toggle|selected`；无 ValuePattern 时 value=null 并附 note |
| `focus` | `hwnd elementName` 或 `label+snapId` | UIA SetFocus 聚焦单个控件；重名返回 `ambiguous_target`，找不到返回 `unreachable` |
| `wait` | `condition: element|window|idle`；`elementName? state? titleContains? idleMs? timeoutMs?` | 事件等待，100ms 轮询，timeoutMs 默认 3000 上限 30000；失败返回 `{ok:false,code:"timeout",detail:"timeout",elapsedMs}`（是结果不是异常） |
| `clipboard` | `op: read|write|clear`；`format? text|image`；`text?` `shotId?` | 静默读写剪贴板；文本上限 64KB；图片写需 `shotId`（截图得到），图片读返回 PNG 路径+尺寸；审计只记录长度不记录内容 |
| `window` | `op: min|rest|max|move|resize|topmost|get`；`x? y? width? height? topmost?` | Win32 窗口后台控制（不激活窗口）；返回操作后 `bounds/visible/minimized/maximized/topmost` |
| `mouse` | `direction: down|up` `mouseButton: left|right|middle` `takeover:true` | 仅 L1：需 `policy=full` + `takeoverAllowed` + `mouseInjectAllowed` 且显式 `takeover:true`，否则 `policy_denied`/`mouse_inject_unavailable` |
| `handoff` | `op: hold|release|status`；`ttlMs? owner?` | 会话租约（1000–3600000ms，默认 600000），`status` 返回剩余时长 |
| `show` / `activate` | `hwnd` | 还原窗口 / 显式切到前台（仅确认必要且用户允许时用） |
| `openUrl` | `hwnd url newTab?` | **在指定浏览器窗口（hwnd）里**新开标签页并打开 URL（Ctrl+T→Ctrl+L→输入→回车，由原生执行器只作用于该 hwnd，焦点短闪后自动还原）。禁止用 `Start-Process msedge <url>` 开网页 |
| `preview` | `hwnd? on? off?` | 查看/切换/重开/关闭单窗 AI 预览；`{"hwnd":"…"}` 切到指定窗口，`{"on":true}` 重开当前窗口，`{"off":true}` 全部关闭 |
| `highlight` | `hwnd` 或 `off:true` | 非 `wscall` 执行器（如本地 CDP 脚本）用的焦点高光入口：给指定窗口点亮唯一的钴蓝边框并同步预览；`{"off":true}` 清除高光并停掉预览。`browser-run.mjs` 默认自动调用，`--no-highlight` 可关 |
| `status` | — | 桥、helper、动画器、预览窗、当前 focus/queue/lease/policy/gates 状态 |
| `actions` | `actions:[...]`、`continueOnError?` | 批量串行执行多个 action，返回 `results` 数组 |
| `sequence` | `steps:[...]`、`continueOnError?` | 同批量串行，但按 DSH 契约返回 `completed[{index,action}]` 与 `refusedAt`（首个失败步骤） |
| `launch` | `selector` 或 `app` | 启动已知应用；受 `appLaunchAllowed/appLaunchAllow` 约束 |

## 动态浮层 / 自定义控件通用策略（默认零额外开销）

后台鼠标消息在普通页面上最快；但价格筛选、SKU、日期、地址下拉、portal 浮层等依赖 hover/真实指针状态的控件，后台点击可能出现“点内部反而把浮层关掉”。统一按以下策略处理，不针对单个网站打补丁：

1. **常态不减速**：普通点击仍走原后台路径，不强制每步截图/校验；只在目标明显是动态浮层，或点击后预期结果没出现时，才做一次轻量确认（截图或读状态）。
2. **失败不重试同招**：同一坐标/同一后台点击最多 1 次；浮层被关掉或目标没变化，立即换策略，禁止连续重复点击。
3. **兜底顺序（最多 2 步）**：① 键盘操作（Tab / 方向键 / Enter，或直接搜关键词/改 URL）→ ② 需要时用已有短闪前台的系统输入动作（typeText / scroll / pressKey）并自动还原；选完立刻确认页面状态。
4. **回退与缓存**：浮层操作失败先按 Esc/返回恢复页面；成功且可复用的多步流程再写入硬盘配方缓存，失败尝试只提炼根因，不写进 recipe。
5. **选品/表单类任务**：优先用可验证的字段或关键词直接缩小范围，别在没有生效的筛选器上反复点击；一旦确认筛选未生效，立刻改用关键词/排序或手动挑选。

## 工作流：网页任务默认本地脚本闭环（不把截图/模型放进循环）

**核心原则：脚本在本地把整件事跑完，模型只看最终 JSON；视觉识别只做最后兜底。一次视觉识别≈几十次 DOM 数据调用。**

1. **网页批量/可脚本化任务：CDP 本地脚本闭环当前仅用于淘宝/天猫专用适配器**。不要把淘宝 DOM 流程默认套到其他网站；其他网站或其他桌面软件走通用执行层（窗口通道/UIA/CLI/本地结构化批处理），以后若其他站点也出现类似反机器陷阱，再为那个站点单独新增适配器，不污染通用核心。淘宝流程一次搜索、不连续换词/翻页、遇到登录/验证码立即停；细节见配方 `taobao-edge-cart`。不要走“截图→模型看→点击”的窗口循环：
   - 运行器：`bin/browser-run.mjs`（Node 22 原生 WebSocket + CDP，零外部依赖）。`--launch` 自动拉起或复用固定调试 profile `%TEMP%\edge-debug-profile` 的 Edge（已有淘宝登录态）；**调试 Edge 默认常驻复用**，跨多次任务不重复开关窗（不再闪退），启动时会把前台焦点还给用户原窗口；真正收尾时用 `node browser-run.mjs --stop-browser --port 9222` 显式关闭，或在单次任务加 `--close-browser`。端口默认 9222，可用 `--port`。
   - 一个 JS 任务脚本 `export default async function(ctx) {...}` 内完成：`browser.taskPage('taobao')` 复用同窗口常驻任务标签页（不要 `page.close()`）→ `page.goto` → `page.waitFor` → `page.eval` 读 DOM → 本地筛选 → `page.click`/`clickText`（CDP 真实输入）→ 本地校验，最后 `return` 紧凑结果对象。运行器只输出一行 JSON。
   - 常用通用动作：`goto/waitFor/eval/text/click/clickSel/clickText/type/screenshot`；辅助：`taskPage/newPage/listPages/findPage`、`sleep`、`ctx.args`、`ctx.log`。`browser.taskPage(key)` 把标签 id 存到 `%LOCALAPPDATA%\win-do\task-tabs.json` 跨运行复用；新建标签通过 `Target.createTarget(newWindow:false)` 开在当前 Edge 窗口内。完整示例和 API 见 `references/workflow.md`。
   - 现成流程：`workflows/taobao-cart.mjs`（淘宝搜索→价格区间→详情核对→加购/或 `mode=search` 只选品）、`workflows/taobao-cart-delete.mjs`（购物车前 N 项删除）；两者共用常驻淘宝任务页，一次搜索后按人的节奏逐件复核（页面间约 2.5–4.5 秒，不连续秒跳）。
   - 任务脚本可写到 `%LOCALAPPDATA%\win-do\workflows\` 复用；只把最终摘要/异常带回对话，**不要把中间截图读进上下文**；只有需要人工看最终画面时才 `page.screenshot(path)` 后读一张。
2. **退回 Win Do 窗口通道（仅以下情况）**：必须操作用户当前已打开的原 Edge 窗口/非网页桌面应用/纯 Canvas 或强风控页面脚本不可用时。退回后仍遵守：一次 PowerShell 批量 `actions`、本地脚本闭环、不逐图返给模型；页面文本优先剪贴板/状态读取，截图仅异常或最终确认。
3. **豆包内置浏览器 `bib`**：用户明确点名时仍走 `omni_device_use` + gcu（`tab.evaluate` 同样是本地 DOM 闭环，见 `references/builtin-browser.md` 和 `taobao-add-to-cart` 配方）。
4. **实测基线**：旧窗口视觉循环每件额外 35–45 秒模型看图回合；本地 CDP 脚本搜索+筛出 5 件 500–1000 元打印机约 4–5 秒；现在复用常驻调试 Edge 与常驻任务标签页，不再每次冷启动/关页。

## 防踩坑

- `OBSERVATION_REQUIRED`：坐标动作前没有读取 AX 或截图 → 先 `snapshot`/`screenshot`。
- **Edge 网页正文不在 UIA 树里**：`snapshot` 往往只返回浏览器外壳（标签栏/地址栏/扩展），不是页面 DOM。需要页面文本时：先点内容区空白 → `pressKey` Ctrl+A → Ctrl+C → `clipboard read`；整页蓝色选区会吞掉下一次点击，操作前先点空白取消选区并用 `screenshot` 确认。任务结束要清空/恢复剪贴板。后台点击后不要假设成功，以截图、页面文本或计数为准（淘宝购物车自定义复选框后台点击不勾选，删除请走商品右侧“删除”文字链，详见 `taobao-cart-delete` 配方）。
- `STALE_SNAPSHOT`：`snapshotId` 已过期 → 重新 `snapshot` 再操作。
- `USER_ACTIVE`：最近检测到本机真实键鼠输入（约 10s 窗口）→ DSH 自带防抢保护，等用户停手后再继续；不要用 systemInput 硬抢。
- 键盘/滚动/粘贴属系统输入，Windows 上可能短闪目标窗口到前台约 0.45s；桥在派发前用 winenum `--serve` 持久管道记住用户当时的前台窗口（~1ms），动作完成后**仅当**当前前台仍落在目标窗口（用 `GetAncestor(GA_ROOT)` 比对根窗口，兼容 Notepad Document 这类子窗）时才立即 `restore <hwnd>`；如果用户已经切到别的窗口（比如自己拉出来的页面），就不动它，避免反复把焦点抢回去。鼠标点击/悬停/拖拽默认纯后台窗口消息（不抢焦点、不移动真实鼠标）。`scroll` 传 `useSystemInput:false` 会让 helper 断开（已实测），不要这么用；需要翻页优先用 UIA `ScrollItem` 模式或一次性多滚几行，减少焦点闪动次数。
- 批量：`{"action":"actions","actions":[{"action":"click",...},{"action":"typeText",...}]}` 串行执行并返回 `{ok,count,results:[...]}`，`continueOnError:true` 可出错继续；顶层 `hwnd`/`windowId` 会下发给未显式指定的子项。后续 `snapshotId` 仍会失效，必要时在批内穿插 `snapshot`。
- **操作完成后的清理规范（每次任务收尾必做，顺序不能反）**：
  1. **先做完所有需要客户端/桥的收尾**：关闭本次任务自己打开的临时 Edge 窗口（整窗用 `pressKey {hwnd,key:"F4",modifiers:["alt"]}`，再 `windows` 确认已关；没有单独的 `close` action）；如果是在用户已有 Edge 窗口里用 `openUrl` 开的标签，只关自己开的那一个，不动用户原有标签；**淘宝专用 CDP 的常驻任务标签页（`taskPage('taobao')`）不按单次任务关闭，留作下次复用，只在 `--stop-browser` / `--close-browser` 时随调试 Edge 一起收尾**；若用过剪贴板复制页面，清空或恢复原剪贴板；删除本次 `screenshot` 产生的临时截图（`%LOCALAPPDATA%\win-do\shots\`）与临时脚本；把误最小化/移位的窗口还原到原状。
  2. **最后**执行 `& $cli --stop`（即 `wscall.exe --stop`；桥不在时返回 `already` 且不会拉起）——停桥、关 helper、动画器高光/虚拟指针、预览小窗和 `winenum --serve`。
  3. **停桥后不要再调用任何 `wscall.exe` / `call.py` 动作**：非 `--stop` 调用发现 47823 不在会自动重新拉起桥并导致命令卡住、残留进程。复查只用 PowerShell（`Get-CimInstance Win32_Process`、`Get-NetTCPConnection -LocalPort 47823`）或 `Get-Process msedge | Where MainWindowTitle`。
  4. 确认无残留：`node` server、`dsh-cua-windows`、`dsh-cua-animator`、`virtual-cursor`、`winnative`/`winenum`、`preview.ps1` 的 PowerShell 进程为空；47823 无 LISTENING；没有自己开的 Edge 窗口。
- 元素级动作（`invoke`/`setValue`/`click elementId`）无坐标不画虚拟指针；`click x,y`、`hover`、`drag` 有虚拟指针/波纹。
- UWP/WinUI 窗口的后台鼠标消息支持有限；Chromium 窗口 UIA 与坐标点击正常。最小化/不可见窗口 `windows` 会标记 `isOnScreen:false`，先 `show` 再用。
- 窗口移动/缩放后动画器自动跟随边框；边框与虚拟指针覆盖层都带 `WDA_EXCLUDEFROMCAPTURE`，不会被普通截屏拍到属正常。
