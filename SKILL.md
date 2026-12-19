---
name: win-do
description: 仅当用户明确要求“操作我的电脑帮我做…”“你来直接帮我干…”“帮我打开/点击/输入/截图/操控本机窗口或桌面”时使用。Windows 本机桌面操控：窗口级 UIA/截图、后台消息输入、不抢鼠标、实时预览、隔离桌面。普通搜索/查询/问答等有专用 API 或工具可完成的任务不要用本技能；不用于豆包内置浏览器或云端浏览器任务。
---

# Win Do（本机 Windows 桌面控制）

## 触发范围（严格，优先级最高）
- **只在用户明确要求对本机界面动手时使用**：如“操作我的电脑帮我做…”“你来直接帮我干…”“帮我打开/点击/输入/截图/操控某个本机窗口、软件或桌面”。
- **不要在下列情况使用**：普通搜索、查询、问答、写作、数据处理等已有专用 API/连接器/内置工具能完成的任务（如知乎搜索/热榜、GitHub、地图、金融数据等），即使提到网站或应用也优先走对应接口；更不要因此开浏览器或拉预览窗。
- **默认路线**：本机 Windows 桌面/窗口/浏览器操控优先且默认用本技能（win-do）：浏览器默认操作用户本机 Edge 的**正常窗口模式**；不要改用 `gcu`/`omni_device_use`、豆包内置浏览器或浏览器远程调试端口替代；任务收尾按「收尾纪律」`--stop` 清理。
- **互斥范围**：本技能只服务**本机 Windows 应用窗口与用户本机 Edge**。豆包内置浏览器（`bib`）、云端/内置浏览器自动化、`computer-use`/`omni_device_use` 等其他技能的任务**不归本技能**，命中时直接改用对应技能。
- **浏览器边界**：仅当用户明确指定“用我的 Edge 打开/操作”或任务本身要求操作本机 Edge 窗口（如淘宝配方）时才操作 Edge；纯查询类任务交给专用 API/连接器，不用本技能。

## 组件（轻量说明）
- `dsh/cua-windows/`：DSH 原生窗口执行器（UIA/截图/后台消息输入，独立拷贝，不读写 DSH 安装目录）。
- `dsh/animator/`：DSH D3D12 钴蓝高光边框（按需启动，60s 淡出）。
- `bin/virtual-cursor.exe`：自研虚拟指针（点击穿透、不抢焦点、不移动真实鼠标；win-do 接管窗口后指针立即出现在窗口中心并立刻可见，随窗口移动/缩放按相对位置跟随且始终限制在窗口范围内；`click`/`drag`/`hover`/`mouseMove`/`scroll` 等所有鼠标操作都会带移动/点击特效，点击前先完成移动动画；模型思考/后端等待期间停在最后位置不消失；目标窗口关闭或最小化时自动隐藏。外观按 Codex 桌面操控组件逆向复刻：Direct2D 同款 13 点矢量箭头（深黑填充 + 白色 80% 描边、线宽 2/18 盒）+ fog 光晕（#339cff alpha0.5 高斯模糊）1:1 原始 18px 尺寸，固定朝向 + 0.53s 彗星光圈拖尾）。
- `bin/preview-host.exe`（源码 `src/preview-host.cs`）：统一预览宿主，一个 exe 两种模式：`--mode foreground`（单窗口 DWM 缩略预览，长边 360px，吸附/自由缩放/悬浮菜单）和 `--mode sandbox`（隔离桌面实时画面）。不再使用 PowerShell + Add-Type 现场编译。
- `server.mjs`（技能根目录）：常驻桥（127.0.0.1:47823，空闲 600s 自退），转给原生执行器并接动画器、虚拟光标与预览宿主；支持 `sequence` 串行批量、策略门 `policy.json`、审计 `%LOCALAPPDATA%\win-do\audit.jsonl`。
- `bin/winnative.exe`、`bin/winenum.exe`、`bin/sandboxd.exe`（源码在 `src/`）：原生窗口/截图/剪贴板/PrintWindow 辅助与隔离桌面助手。
- 完整 action 参数表见 `references/actions.md`；淘宝 CDP 工作流见 `references/workflow.md`。

## 隔离桌面模式（Win Do Sandbox）
用户要求“开隔离桌面 / 后台跑别占我屏幕 / 别动我当前桌面”时使用；豆包“云电脑”属于客户端产品能力，本技能不能代为开通，仅能提示用户切换。

```powershell
$skills = "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills"
$sd  = "$skills\win-do\bin\sandboxd.exe"
$cli = "$skills\win-do\bin\wscall.exe"
& $sd bridge 47824          # 起隔离桌面桥（WinSta0\WinDoSandbox），等待就绪并弹出实时预览窗
& $sd run "C:\Windows\System32\notepad.exe"
& $cli --port 47824 '{"action":"windows"}'
```

- **bridge 复用**：47824 已有桥时 `bridge` 只补开预览窗，不会清掉当前隔离桌面（返回 `reused:true`）；`bridge` 输出 `ready:true` 表示端口已可连，不用再固定 sleep 2–3 秒。
- **隔离桌面启动应用**：`& $sd run '"<exe 完整路径>" [参数...]'`，整条命令行作为一个字符串参数；Edge 必须用独立用户目录 `$env:LOCALAPPDATA\win-do\sandbox-edge-profile`。单实例应用（已在本机运行的微信/QQ/豆包等）不适合隔离桌面。
- **操作**：`& $cli --port 47824 '{"action":"windows"}'` → `snapshot`/`screenshot`/`click`/`setValue`/`typeText`… 流程同普通模式。隔离桌面不是活动桌面，截图自动回退原生 `printshot`，请统一用窗口 `screenshot {hwnd}`；不要用 `fullScreen:true`。隔离桌面内部的预览窗、高光、指针都只在隔离桌面内运行，不抢焦点。
- **实时预览窗**：`sandboxd bridge` 会在用户本机桌面自动弹出 `preview-host.exe --mode sandbox --port 47824`（与前台预览同一宿主和交互：圆角、置顶、最小化、吸附↔自由缩放、位置记忆在 `%LOCALAPPDATA%\win-do\sandbox_preview_state.txt`）。画面由后台线程约每 0.36s 请求一次 `liveframe`，最小化时暂停拉帧；隔离桌面暂无窗口时显示等待提示。用户手动关掉后需要重开：**运行 `& $sd preview 47824`**（或直接启动 `bin\preview-host.exe --mode sandbox --port 47824`）；**不要重跑 `sandboxd bridge`**（那会新建会话并清空现场）。
- **收尾（必做）**：
  - `& $sd finish ok 47824`：任务已完成 → 关闭实时/静态预览、停桥、结束隔离桌面全部进程并等待桌面销毁（必须 `cleanup.desktopClosed:true`），清理本次截图、`sandbox_last.json`、`sandbox_shots.txt`、`sandbox-pids.txt`、`sandbox_live.png`、预览 PID/停止标记、临时 Edge profile；不再打开任何预览窗。预览位置偏好文件保留。
  - `& $sd finish incomplete 47824`：任务未完成 → 关闭实时预览、停桥/清桌面/清 profile 后，自动在本机桌面弹出静态预览窗 `sandbox-preview.ps1` 显示最后一张截图（拖动可移，点 ✕ 或 Esc 关闭，关闭时删除该截图与状态；隔离期间至少截一张图留底）；旧的静态预览会在下次 `bridge`/`destroy`/`finish ok` 时自动关闭。
  - 按实际结果选 `ok` 或 `incomplete`；完成后 `& $sd status` 应为 `{"desktopExists":false,"windows":0}`；如本机桥开过再 `& $cli --stop`；最后复查 47823/47824 无监听，无 `node`/`dsh-cua`/`animator`/`virtual-cursor`/`preview-host`/`sandbox-preview.ps1` 残留。

## 浏览器与淘宝配方
- 普通明确指定本机 Edge 的窗口操作：`windows {app:"msedge"}` 取 hwnd → `openUrl {hwnd,url}` → `snapshot`/`screenshot`/`click`。禁止用 `Start-Process msedge <url>` 开网页；没有 Edge 窗口时 `launch {"selector":"<msedge.exe 绝对路径>"}` 再取 hwnd。
- **打开本机 Edge 一律用正常模式，不用调试模式**：严禁为普通任务加 `--remote-debugging-port` 或用 `browser-run.mjs --launch`（CDP 调试 profile `%TEMP%\edge-debug-profile`）打开网页/操作 Edge；调试 Edge + 本地 CDP **仅限**下方淘宝/天猫专用流程，任务收尾只关闭自己开的窗口、不清 profile。
- **标签纪律（最多留 1 个）**：看多条结果时尽量在**同一个标签内跳转/返回**（点进去读完按 Alt+← 返回或直接改地址），不要每点一条就新开标签。任务收尾时只留 **1 个**标签作为给用户的入口，其余自己开的标签全部关掉（`pressKey` Ctrl+W，或点标签页关闭按钮）；绝不把一堆翻过的搜索页/帖子页留给用户手动清理。
- **读网页要翻完或明确停在哪**：`pageText` 一次返回的文本可能只是首屏加载出的内容。先看 `truncated` 和文本里有没有页脚/列表结束：页面短、内容不多就继续 `scroll` 往下翻到页脚再停；Reddit/X/小红书这类信息流是懒加载的，**至少向下滚 1–3 屏**触发加载后再读；遇到超长页面可选择性读前几屏 + 高赞/前几条评论，但要说明只读了前一部分（如“`more replies` 未展开”），不能默认整页已读完。
- **`scroll` 不闪前台**：滚动走 `winnative bgscroll` 后台 PostMessage，不切前台、不动真实鼠标；普通 `scroll {hwnd,x,y,deltaLinesY}` 即可（正数向下），不需要也不允许为了滚动去激活窗口或改用会抢前台的系统鼠标输入。
- **必须先确认拿到的是真浏览器窗口**：`windows {app:"msedge"}` 现在返回 `kind`（`browser`/`pwa`/`webview`/`app`），并把 Edge/Chrome **应用模式网页应用（PWA，如装在任务栏的 DeepSeek、飞书、Notion）** 与 WebView2 组件窗口放进 `skipped[]` 不计入结果；返回 `count:0` + `hint` 时说明本机没有浏览器窗口，去 `launch` 新建，**不要**去操作 `skipped` 里的窗口。取窗口时优先 `windows {app:"msedge",kind:"browser"}`。
- **淘宝/天猫专用流程**只用调试 Edge + 本地 CDP：`bin/browser-run.mjs --launch --port 9222`（固定 profile `%TEMP%\edge-debug-profile`，常驻复用；仅任务收尾才 `--stop-browser`/`--close-browser`）。流程细节见 `references/workflow.md`，配方在技能目录 `recipes/`。
- **配方索引（按需读正文，未命中不读文件）**：
  - `taobao-edge-cart` — 淘宝按关键词/价格区间 CDP 批量搜索筛选加购；正文 `recipes/taobao-edge-cart.md`
  - `taobao-cart-delete` — 淘宝购物车前 N 项按关键词删除；正文 `recipes/taobao-cart-delete.md`
- 配方目录为技能内 `recipes/`（`recipes.py` 默认读取 `WIN_DO_RECIPES` 或技能目录 `recipes/`）；不要把一次性流程塞回 SKILL.md。

## 调用方式
```powershell
$cli = "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\win-do\bin\wscall.exe"
& $cli '{"action":"windows"}'
& $cli '{"action":"snapshot","hwnd":"10487172","maxElements":400}'
& $cli '{"action":"screenshot","hwnd":"10487172"}'
& $cli '{"action":"click","hwnd":"10487172","snapshotId":"…","elementId":"42/…"}'
& $cli --stop     # 停桥 + helper + 动画器 + 预览窗
```
- 只用 `bin\wscall.exe`（唯一命令行入口）；返回单行 JSON：成功含 `ok:true` 及 `level/door`，失败 `ok:false,error,code`。首次调用自动拉起桥（冷启动约 3–5s；暖态单步 0.2–0.6s）。
- 批量串行统一用 `sequence` + `steps`（或 `actions` 别名的 `actions` 数组；文档只推荐 `sequence`），`continueOnError:true` 可出错继续；顶层 `hwnd` 会下发给子项；子步骤逐项过策略门，`sequence` 不能绕过 `readonly`。
- 任务结束**最后**执行 `& $cli --stop`；停桥后不要再调用任何 `wscall.exe` 动作，否则会自动重拉桥。

## 核心流程
1. `windows` 拿 hwnd；`snapshot {hwnd}` 取 UIA 树和 `snapshotId`，用 `elementId`+`snapshotId` 调 `click`/`invoke`/`setValue`；`STALE_SNAPSHOT` 就重新 snapshot。
2. 坐标操作：先 `screenshot`/`snapshot` 观察，再 `click {hwnd,x,y}`（窗口物理像素，窗口左上 0,0；`relative:true` 为 0–999 千分比；`space:"image"`+`shotId` 用图像坐标）。虚拟指针：win-do 接管窗口后立刻在窗口中心出现（限制在窗口可视范围内），所有鼠标操作（`click`/`drag`/`hover`/`mouseMove`/`scroll`）都会先完成带彗星拖尾的移动动画再执行动作（点击落点与真实点击位置一致）；模型思考/后端等待期间保持上次位置不消失；窗口移动/缩放时按相对位置平滑跟随，窗口关闭或最小化时自动隐藏。`invoke`/`setValue` 等无坐标 UIA 动作不动指针。
3. 接管即亮高光+预览：任何接触目标窗口的动作（含 `pageText`/`focus`/`screenshot` 及 `show`/`activate`/`window`/`highlight`/`preview`）都会立刻给目标窗口亮钴蓝高光边框并打开预览窗（不论浏览器、控制面板还是其它软件），接管期间每 8 秒心跳续亮，模型思考期间不会熄灭；隔离桌面模式下由预览窗画蓝色高亮边框（`liveframe` 的 `active`）。同一时刻只高亮一个窗口，切换 hwnd 先清旧再亮新；`highlight {off:true}`/`preview {off:true}`/用户关预览窗/桥退出时释放。
4. 预览窗：默认一个目标只保留一个预览窗，切换窗口原地切源；菜单含最小化/置顶/吸附↔自由缩放/关闭；接管态下不自动清理，非接管态 20s 软空闲兜底清高光并关吸附态预览窗（自由态 120s），桥 600s 退出。`WIN_DO_NO_IDLE=1` 可关闭自动清理（测试用）。
5. 策略门（`%LOCALAPPDATA%\win-do\policy.json` 改完即生效）：`policy: readonly|quiet|balanced(默认)|full`；L1 系统输入/`mouse` 需 `full` + 对应 `*Allowed` + 显式 `takeover:true`；`appLaunchAllowed/appLaunchAllow` 限制启动；审计只记长度不记文本。

## 常用 action 速查（完整参数见 `references/actions.md`）
- 观察：`windows`、`monitors`、`snapshot`、`screenshot`、`get`、`wait`、`status`、`pageText`（页面正文文字）
- 操作：`click`、`hover`/`mouseMove`、`drag`、`scroll`、`type`/`typeText`、`key`/`pressKey`、`paste`、`invoke`、`setValue`、`focus`、`window`、`show`/`activate`、`openUrl`、`launch`、`clipboard`、`mouse`、`handoff`
- 桥/预览：`preview`（`hwnd/on/off`）、`highlight`（`hwnd` 或 `off:true`）、`sequence`、`actions`
- 动态浮层/自定义控件：常态走后台点击不减速；同一招最多一次，失败按 Esc 恢复，兜底 `Tab/方向键/Enter` → 短闪前台输入（`typeText`/`pressKey`，`scroll` 除外）→ 立即确认页面状态；成功可复用流程写成配方。

## 防踩坑
- `OBSERVATION_REQUIRED`：坐标动作前先 `snapshot`/`screenshot`。
- 读页面文字用 `pageText`（UI Automation TextPattern 只读，不发键、不碰剪贴板、无选区）；**禁止用 Ctrl+A 全选复制来读页面**——按 `HOME` 取消不了浏览器选区，会把整页留在全选状态。`pageText` 读不到就改 `screenshot`；后台点击后以截图/文本/计数确认结果（淘宝购物车删除走商品右侧“删除”文字链）。
- **提速**：验证标题/价格/列表/计数等文字信息优先 `pageText`，不要每步都 `screenshot` 再靠视觉识别；必须看图时才截图，`maxWidth` 用 1000 左右（或 `region` 只截要看的区域）。同批动作尽量用 `sequence` 一次发完，少来回。
- **前台归还**：所有动作结束都会把前台还给「操作前用户正在用的窗口」，并有 4.2 秒延迟守卫兜晚到的抢前台；细节见 `references/actions.md` 的「前台归还」。
- `USER_ACTIVE`：检测到用户真实键鼠输入约 10s 内不要用 systemInput 硬抢，等用户停手。
- 键盘/粘贴可能短闪目标窗口约 0.45s 后恢复原前台；鼠标点击默认纯后台消息；`scroll` 走 `winnative bgscroll` 后台 PostMessage，**任何时候都不闪前台、不动真实鼠标**（除非前台本来就是目标窗口，也照走后台消息）。
- **总原则：不抢占用户鼠标和前台**。需要独立桌面干活时用隔离桌面模式；虚拟指针是点击穿透覆盖层，不移动系统鼠标；除用户明确要求或前台本就是目标窗口外，不激活窗口、不切前台。
- 虚拟指针在接管窗口时即出现，`click`/`drag`/`hover`/`mouseMove`/`scroll` 都会带动画移动（点击/滚动附带光圈反馈，点击在移动动画完成后执行）；`invoke`/`setValue`/`typeText` 等非坐标动作保持指针位置不动。窗口移动/缩放后指针按窗口内相对位置跟随并限制在窗口范围内；目标窗口关闭或最小化时自动隐藏。指针/高光/预览语义详见 `references/actions.md` 的「虚拟指针与接管高光」。
- UWP/WinUI 后台鼠标支持有限；最小化窗口 `isOnScreen:false`，先 `show` 再用。全屏视频/独占全屏会盖住边框与指针，属系统行为，不要抢前台。
- **收尾纪律**：先关自己开的临时 Edge 窗口/标签、恢复剪贴板、删临时截图与脚本、还原窗口；**最后** `& $cli --stop`；之后不要再调 `wscall.exe` 动作，复查只用 PowerShell（`Get-NetTCPConnection -LocalPort 47823`、`Get-CimInstance Win32_Process`）；确认无 `node`/`dsh-cua-windows`/`dsh-cua-animator`/`virtual-cursor`/`winnative`/`winenum`/`preview-host` 残留、47823 无 LISTENING。
- 详细扩展说明：`references/actions.md`（全部 action）、`references/workflow.md`（淘宝 CDP）、`recipes/`（按需配方）。