---
name: win-do
description: 用户说“用我电脑…”“用浏览器打开/查…”“使用浏览器做…”或明确要求“帮我打开/点击/输入/截图/操控某个本机窗口、软件或桌面”时使用。Windows 本机桌面操控：窗口级 UIA/截图、后台消息输入、不抢鼠标与前台、实时预览、隔离桌面。这是本机桌面/本机 Edge 操控的唯一入口：禁止改用 omni_device_use/gcu、computer_use_tool、computer-use-automation、browser-use-automation、aha_browser_use 或豆包内置预览。普通搜索/查询/问答/写作/数据处理等有专用 API/连接器/内置工具能完成的任务不要用本技能；不用于豆包内置浏览器（bib）或纯云端浏览器任务。直接用第一个动作即可（冷启动 <1s），不要单独跑 --warm。
---

# Win Do（本机 Windows 桌面控制）

## 30 秒开工卡（先看这里，够用就走）
```powershell
$cli = "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\win-do\bin\wscall.exe"
& $cli '{"action":"openUrl","app":"msedge","kind":"browser","url":"https://x.com/…"}'   # 直接发第一个动作（自拉桥，冷启动 <1s；不要单独 --warm）
& $cli '{"action":"windows","app":"msedge","kind":"browser"}'                    # 列窗口拿 hwnd
& $cli '{"action":"pageText","hwnd":"<hwnd>"}'                                   # 读正文文字（优先于截图）
& $cli '{"action":"scroll","hwnd":"<hwnd>","x":600,"y":500,"deltaLinesY":6}'     # 后台滚动，不闪前台
& $cli '{"action":"screenshot","hwnd":"<hwnd>"}'
& $cli '{"action":"click","hwnd":"<hwnd>","snapshotId":"<snap>","elementId":"<eid>"}'
& $cli '{"action":"sequence","steps":[{"action":"click","hwnd":"<hwnd>","x":1,"y":2},{"action":"pageText","hwnd":"<hwnd>"}]}'
& $cli --stop                                                                    # 收尾最后一步
```
**硬规则（每次都要守）**
- 唯一命令入口 `bin\wscall.exe`，返回单行 JSON（`ok`/`code`/`error`）；首个动作自拉桥（冷启动约 0.6s，暖态 0.1–0.3s），直接发动作、不单独预热；`--stop` 后不要再调任何 `wscall` 动作。
- **本机 Edge 一律正常窗口模式**；严禁 `--remote-debugging-port` / `browser-run.mjs --launch`（仅淘宝/天猫 CDP 流程例外，见下）。
- **默认不抢真实鼠标和前台**：点击走后台消息、`scroll` 走后台 `bgscroll`（任何时候都不闪前台）；仅在用户明确授权真键鼠/完全仿人类时按下方规则走 L1 真实输入。需要独立桌面用隔离桌面模式。**注意：FL Studio 等自绘 UI 对后台 click/scroll 往往返回 `ok:true` 但完全无效**（见防踩坑）。
- **标签纪律**：最多留 1 个自己开的标签作为用户入口，其余自己开的全关（`pressKey` Ctrl+W）；用户原有标签不动。
- **读网页**：`pageText` 看 `truncated` 与页脚，页面短就翻到底；信息流懒加载至少滚 1–3 屏；只读了一部分必须说明。
- **收尾纪律**：先关自己开的标签/窗口、清临时文件——**每次操作中为识别/观察产生的临时截图文件（`screenshot` 落盘、CDP 截图、探针/截图脚本生成的 png 等）用完即删**，操作完成（或该截图已识别完毕）后立即 `Remove-Item`，不留在 `%TEMP%` 或技能目录；**最后** `& $cli --stop`，之后不再调 `wscall`，只用 PowerShell 复查 47823 无 LISTENING、无本技能路径下 `node`/`dsh-cua-windows`/`dsh-cua-animator`/`virtual-cursor`/`winnative`/`winenum`/`preview-host` 残留（按可执行文件路径判断，别误伤用户自己的 DSH 同名进程）。

## 触发范围（严格，优先级最高）
- **只在用户明确要求对本机界面动手时使用**：如“操作我的电脑帮我做…”“用我电脑查…”“用浏览器打开/查…”“使用浏览器做…”“帮我打开/点击/输入/截图/操控某个本机窗口、软件或桌面”。
- **不要在下列情况使用**：普通搜索、查询、问答、写作、数据处理等已有专用 API/连接器/内置工具能完成的任务（如知乎搜索/热榜、GitHub、地图、金融数据等），即使提到网站或应用也优先走对应接口；更不要因此开浏览器或拉预览窗。
- **唯一路线**：本机 Windows 桌面/窗口操控**一律且只用本技能（win-do）**，浏览器用本机 Edge 的**正常窗口模式**；即使内置电脑操控类技能（`computer-use-automation`、`browser-use-automation`、`omni_device_use`/gcu 等）的描述命中，也**不切换、不调用** `gcu`/`omni_device_use`、`computer_use_tool`、`aha_browser_use`、豆包内置浏览器、豆包原生 PiP 预览或浏览器远程调试端口。
- **边界**：只服务本机 Windows 应用窗口与本机 Edge（用户明确指定“用我的 Edge / 用浏览器打开或查”或任务要求操作本机 Edge 窗口，如淘宝配方）；豆包内置浏览器（bib）和纯云端浏览器任务不归本技能；纯查询类任务交给专用 API/连接器。
- **终极兜底（用户明确授权真键鼠）**：只有当用户明确说“用我的键盘操作”“接管我的键鼠”“直接用真键鼠”等类似的话时，才视为授权真实接管电脑：本任务改用 L1 系统输入/系统鼠标（动作带 `takeover:true`，服务端自动映射成 helper 的 `useSystemInput:true`；`mouse down/up` 需 `takeover:true`；`openUrl`/`sequence` 会把 takeover 下发到每一步），不再受“后台优先”限制；这是最后兜底，用户没明确说时默认不走。**接管模式下动作后不归还前台**（保持目标窗口焦点用于连续操作；`openUrl`/`activate`/`show`/`launch` 也带 `takeover:true`）。真实 `click`/`drag` 会在动作前后校验目标是否处于前台，若前后都不是目标 app 且 `foregroundChanged:null`，返回 `input_ineffective`；`activate` 报 `FOREGROUND_DENIED` 时先请用户手动点一下目标窗口再重试，不要反复盲点。若当前 `policy.json` 仍是 `balanced` 被门禁拒绝，向用户说明需放开 `policy=full` + `takeoverAllowed`（及 `mouseInjectAllowed`/`keyInjectAllowed`）并确认后再试，不要绕过策略门。
- **额外强制“完全仿人类”**：当用户在已授权接管键鼠的基础上，还明确说“完全仿人类”“强制真实点击模拟”“最优先真实输入”“不要后台消息或虚拟指针”等类似的话时，本任务所有交互动作必须最优先且只走真实系统输入：`click`/`hover`/`drag`/`pressKey`/`sendKeyEvent`/`scroll`/`typeText`/`paste` 都用真实鼠标/键盘/滚轮（`scroll` 带 `takeover:true` 时走真实光标移动+系统滚轮，不再走 `bgscroll`）；能用真实点击/键入就不要用 `invoke`/`setValue` 替代；不驱动虚拟指针动画（高亮和预览仍随焦点一致）。此模式下任何失败都不得降级回后台消息或虚拟指针，策略门未放行就停下说明并请用户确认放开 `policy=full` + `takeoverAllowed`（及 `mouseInjectAllowed`/`keyInjectAllowed`），绝不绕过或静默回退。
- **“前台操作”≠真接管**：用户只说“在前台操作/把窗口放前面操作”时，仅把目标窗口 `show`/`activate` 到前台，仍用后台消息 + 虚拟指针点击/滚动/读页面，不设 `takeover`/`useSystemInput`，不碰真实键鼠。
- **焦点一致（含真实接管）**：焦点在哪个窗口，高光就必须覆盖哪个窗口、预览窗就展示同一窗口；焦点或目标切换时高光/预览同步迁移，失焦/动作结束按规则清理，不能高光或预览停留在旧窗口。真实接管期间保持目标窗口前台，所以高光/预览也应指向该目标（弹窗成为前台时按独立 hwnd 切换目标）。
- **隔离/虚拟桌面**：用户说“自己去开个桌面”“你用虚拟桌面去做”“开隔离桌面”“后台跑别占我屏幕”“别动我当前桌面”等，直接走隔离桌面模式（`sandboxd.exe bridge 47824` 起 `WinSta0\WinDoSandbox` 桌面 + 实时预览窗，在 47824 端口操作，收尾必做 `finish ok|incomplete`）；完整步骤见 `references/actions.md`「隔离桌面模式」。隔离桌面里只用后台消息/虚拟指针/窗口级截图，不用真实键鼠接管，不闪用户前台。

## 浏览器要点
- 普通 Edge 窗口操作：`openUrl {app:"msedge",kind:"browser",url}` 直达；或 `windows {app:"msedge",kind:"browser"}` 取 hwnd → `openUrl {hwnd,url}` → `pageText`/`scroll`/`screenshot`。禁止 `Start-Process msedge <url>` 开网页；没有 Edge 窗口时 `launch {"selector":"<msedge.exe 绝对路径>"}` 再取 hwnd。
- `openUrl` 选择器（`app`/`title`/`kind`）：多个匹配时取前台→可见→首个；一个都没匹配到返回 `window_unavailable` + 可见窗口列表，改用 hwnd 重试。`newTab:false` 强制在当前标签打开（同一标签内换搜索词/跳转时用，配合“最多留 1 个标签”）。
- **先确认真浏览器窗口**：`windows` 返回 `kind`（`browser`/`pwa`/`webview`/`app`），Edge/Chrome 的 PWA（装在任务栏的 DeepSeek、飞书、Notion 等）与 WebView2 窗口放进 `skipped[]` 不计入结果；`count:0` + `hint` 时去 `launch`，**不要**操作 `skipped` 里的窗口。
- **淘宝/天猫专用流程**只用调试 Edge + 本地 CDP：`bin/browser-run.mjs --launch --port 9222`（profile 固定用桌面「逆向网页-Edge调试模式」快捷方式的 `D:\edge-debug`，不要用别的 profile；可用环境变量 `WIN_DO_EDGE_PROFILE` 覆盖；已开着 9222 就直接复用，常驻不关；不要擅自 `--stop-browser`/`--close-browser` 关掉用户正在用的调试窗口）。细节见 `references/workflow.md`。
- **配方索引（按需读正文，未命中不读文件）**：`taobao-edge-cart`（`recipes/taobao-edge-cart.md`）、`taobao-cart-delete`（`recipes/taobao-cart-delete.md`）；`recipes.py` 默认读 `WIN_DO_RECIPES` 或技能目录 `recipes/`。

## 核心流程
1. `windows` 拿 hwnd；`snapshot {hwnd}` 取 UIA 树和 `snapshotId`，用 `elementId`+`snapshotId` 调 `click`/`invoke`/`setValue`；`STALE_SNAPSHOT` 就重新 snapshot。
2. 坐标操作：先 `screenshot`/`snapshot` 观察，再 `click {hwnd,x,y}`（窗口物理像素，窗口左上 0,0；`relative:true` 为 0–999 千分比，`click`/`hover`/`drag`/`scroll` 通用；`space:"image"`+`shotId` 用图像坐标）。虚拟指针随接管目标出现并带动画；点击落点与真实点击位置一致，移动动画完成后才执行；真实接管（`takeover:true`）时改用真实系统鼠标，不播虚拟指针动画。
3. 接管即亮高光+预览（浏览器、控制面板、其它软件都一样）：接触目标窗口的动作立刻亮钴蓝边框并打开预览窗，接管期间每 8 秒续亮；切换 hwnd 先清旧再亮新；非接管态 20s 软空闲兜底清高光并关吸附态预览窗（自由态 120s），桥 600s 退出。`WIN_DO_NO_IDLE=1` 可关闭自动清理（测试用）。
4. 策略门（`%LOCALAPPDATA%\win-do\policy.json` 改完即生效）：`policy: readonly|quiet|balanced(默认)|full`；L1 系统输入/`mouse` 需 `full` + 对应 `*Allowed` + 显式 `takeover:true`（服务端自动把 takeover 映射成 helper 的 `useSystemInput`，不会把 `takeover`/`relative` 等多余字段透传给 helper）；`appLaunchAllowed/appLaunchAllow` 限制启动；审计只记长度不记文本。
5. 批量：`sequence` + `steps`（`continueOnError:true` 可出错继续；顶层 `hwnd` 下发给子项；子步骤逐项过策略门，不能绕过 `readonly`）。

## 防踩坑（细节统一见 `references/actions.md`）
- `OBSERVATION_REQUIRED`：坐标动作前先 `snapshot`/`screenshot`。
- 读页面文字只用 `pageText`（UIA TextPattern，不碰剪贴板、不产生选区）；**禁止 Ctrl+A 全选复制**。读不到返回 `no_text` 就改 `screenshot`，绝不退回 Ctrl+A。
- **提速**：文字类验证（标题/价格/列表/计数）优先 `pageText`；必须看图才 `screenshot`，`maxWidth` 用 1000 左右或 `region` 只截要点；同批动作尽量 `sequence` 一次发完。
- 动态浮层/自定义控件：常态走后台点击；同一招最多一次，失败按 Esc 恢复，兜底 `Tab/方向键/Enter` → 短闪前台输入（`typeText`/`pressKey`，`scroll` 除外）→ 立即确认页面状态；成功可复用流程写成配方。用户已要求“完全仿人类”时始终真实输入，不适用降级兜底。
- **FL Studio 等自绘 UI**：后台 `click`/`scroll` 返回 `ok:true` 只表示消息已投递，不代表界面变化；同一位置最多试一次，确认没变就改 `takeover:true` 真实点击/真实滚轮并截图前后对比。FL 的“添加”菜单、插件选择器“插件列表”、右键菜单是**独立顶层弹窗**，有自己的 hwnd：先 `windows` 找新窗口，再用弹窗自己的 hwnd 截图/点击，不要只看主窗口。
- **截图 region**：`screenshot` 的 `region:[x,y,w,h]` 与 `fullScreen:true` 可同时使用（先裁剪再缩放），窗口坐标以窗口左上为原点、全屏坐标以虚拟屏幕为准；`region` 非法或超出范围会返回 `invalid_argument`，不要传了又忽略。
- `USER_ACTIVE`：检测到用户真实键鼠输入约 10s 内不要用 systemInput 硬抢，等用户停手。
- UWP/WinUI 后台鼠标支持有限；最小化窗口 `isOnScreen:false`，先 `show` 再用；全屏视频/独占全屏会盖住边框与指针，属系统行为，不要抢前台。
- 别的全部细节：`references/actions.md`（全部 action 参数、虚拟指针/点击动画、前台归还、隔离桌面模式）；淘宝 CDP：`references/workflow.md`。