# Win Do action 参考

按需读取；SKILL.md 只留速查。

| action | 参数 | 说明 |
|---|---|---|
| `windows` | `visibleOnly? app? title? kind? includeFakeBrowser?` | 列窗口：hwnd/windowId/app/title/pid/exe/kind/bounds/isOnScreen/minimized/foreground。`kind`：`browser`（真浏览器）/`pwa`（Edge·Chrome 应用模式网页应用）/`webview`（WebView2 宿主）/`app`（其它）。`app` 命中 edge/chrome/browser 时**默认剔除 pwa+webview**，被剔除的放在 `skipped[]`；一个都不剩还带 `hint`。`kind:"browser"` 可直接筛；`includeFakeBrowser:true` 才把组件窗口一起返回 |
| `monitors` | — | 显示器 bounds/workingArea/primary/deviceName |
| `snapshot` | `hwnd maxElements? maxDepth? interactableOnly? find? root? depth? sinceSnapId?` | 窗口 UIA 树；返回 `snapId`/`snapshotId`/`tree`/`elements[{label,elementId,controlType,name,automationId}]`/`count`；`sinceSnapId` 返回 diff；`find` 正则过滤；`root` 子树；`interactableOnly:true` 只留带 patterns 节点 |
| `screenshot` | `hwnd` 或 `fullScreen:true`；`region? [x,y,w,h] maxWidth? maxEdge?` | 存 `%LOCALAPPDATA%\win-do\shots\`；返回 `shotId/path/width/height/imageSize/scale/screenRect/bounds/regionApplied`；`scale`≈图像像素÷源区域物理像素；`space:"image"`+`shotId` 自动换算。`region` 坐标与 `bounds` 同一坐标系（窗口截图=窗口物理像素；`fullScreen:true`=虚拟屏幕绝对坐标），支持与 `fullScreen:true` 同时使用（先裁 region 再按 `maxWidth/maxEdge` 缩放）；`region` 非法或完全在范围外返回 `invalid_argument`，不再静默忽略 |
| `click` | `hwnd elementId+snapshotId` 或 `hwnd x+y`；`space? "image"/"screen"` `shotId?` `relative?` `label?` `clickCount?`（1|2）`mouseButton?` `modifiers?` `holdMs?` | 后台点击；默认 x/y 为窗口物理像素，`relative:true` 按窗口宽高 0–999 千分比换算；`space:"image"` 配 `shotId` 按 scale/裁剪换算；`space:"screen"` 用屏幕绝对坐标。真实接管加 `takeover:true`/`useSystemInput:true`（服务端按 helper click schema 严格组装，不把 `relative/takeover` 等字段传给 helper）。**注意：FL Studio 等自绘 UI 不认后台消息，`ok:true` 不代表生效，需先用 `takeover:true` 真实点击并截图确认；真实点击后若前后台都不是目标窗口且 helper 返回 `foregroundChanged:null`，会返回 `ok:false, code:"input_ineffective"`** |
| `hover` / `mouseMove` | `hwnd x+y` 或 `elementId+snapshotId`；`relative?`；真实接管 `takeover:true`/`useSystemInput:true` | 默认后台移动（会把虚拟指针带动画移过去，不改真实鼠标）；`relative:true` 按 0–999 换算；真实接管时 helper 用系统鼠标移动真实光标，不播虚拟指针动画 |
| `drag` | `hwnd fromX/fromY/toX/toY`；可选 `durationMs`（默认 360，范围 1–5000）、`steps`（默认 24，范围 1–240）、`relative`（坐标按窗口宽高 0–999 千分比）、`mouseButton`、`modifiers`、`snapshotId`；真实接管用 `useSystemInput:true`/`takeover:true` | 后台拖拽并播拖拽动画；服务端按 helper 的 drag schema 组装请求（固定带 `durationMs`+`steps`，不透传多余字段；`modifiers` 自动转小写并校验枚举） |
| `scroll` | `hwnd x+y deltaLinesX? deltaLinesY?`；`relative?`；真实接管 `takeover:true`/`useSystemInput:true` | 默认后台滚动：指针先滑到落点播滚动光圈，再经 `winnative bgscroll` 向目标窗口 PostMessage `WM_MOUSEWHEEL`/`WM_MOUSEHWHEEL`（`deltaLinesY` 正数=向下滚）。**不切前台、不动真实鼠标**，返回 `result.scroll:"background"`。**`ok:true` 只表示消息已投递，不保证界面真的滚动**：FL Studio 等自绘控件通常不响应 `WM_MOUSEWHEEL`，后台 scroll 往往无效；对这类 UI 改用 `takeover:true` 走 `winnative realwheel`（真实光标移动+系统滚轮），并截图前后对比验证。`realwheel` 返回 `result.scroll:"system"` |
| `type` / `typeText` | `hwnd text` | 文本输入（系统输入，短闪后还原） |
| `key` / `pressKey` | `hwnd key modifiers?` | 按键（后台键盘消息，部分控件需先聚焦）；真实接管带 `takeover:true` 时自动转 `useSystemInput:true` |
| `paste` | `hwnd text format?`（text|html）；可选 `maxClipboardBytes? pasteReadTimeoutMs? maxElements? maxDepth?` | 粘贴（系统输入）。helper 的 paste schema 把 `maxClipboardBytes/pasteReadTimeoutMs/maxElements/maxDepth` 列为必填，服务端自动补默认值（1MB / 3000ms / 2000 / 25）再发，不再因缺字段被 helper 断开 |
| `invoke` | `hwnd snapshotId elementId` | UIA Invoke |
| `setValue` | `hwnd snapshotId elementId value` | UIA 赋值 |
| `get` | `hwnd elementName` 或 `label+snapId`；`property?` | 读单个 UIA 属性，闭集：`value|bounds|name|enabled|patterns|automationId|offscreen|controlType|toggle|selected`；无 ValuePattern 时 value=null 并附 note |
| `focus` | `hwnd elementName` 或 `label+snapId` | UIA SetFocus；重名 `ambiguous_target`，找不到 `unreachable` |
| `wait` | `condition: element|window|idle`；`elementName? state? titleContains? idleMs? timeoutMs?` | 100ms 轮询，timeoutMs 默认 3000 上限 30000；失败返回 `{ok:false,code:"timeout",...}`（结果不是异常） |
| `clipboard` | `op: read|write|clear`；`format? text|image`；`text?` `shotId?` | 静默读写剪贴板；文本上限 64KB；图片写需 `shotId`；审计只记长度 |
| `pageText` | `hwnd maxLength?` | 当前页面正文文本（UI Automation TextPattern 直接读，`winnative doctext`）：不发按键、不碰剪贴板、不产生选区、不动前台；走文字不走截图，快且省 token；读不到返回 `no_text`（改用 screenshot），绝不退回 Ctrl+A；`maxLength` 默认 16000 |
| `window` | `op: min|rest|max|move|resize|topmost|get`；`x? y? width? height? topmost?` | Win32 窗口后台控制（不激活）；返回 bounds/visible/minimized/maximized/topmost |
| `mouse` | `direction: down|up` `mouseButton: left|right|middle` `takeover:true` | 仅 L1：需 `policy=full` + `takeoverAllowed` + `mouseInjectAllowed` + 显式 `takeover:true` |
| `handoff` | `op: hold|release|status`；`ttlMs? owner?` | 会话租约（1000–3600000ms，默认 600000）；`status` 返回剩余时长 |
| `show` / `activate` | `hwnd`；真实接管可加 `takeover:true` | 还原窗口 / 显式切前台（确认必要且用户允许时用）；普通模式动作结束后自动把前台归还给调用前的前台窗口（见「前台归还」）；`takeover:true` 时保持目标前台不归还。`activate` 被 Windows 前台锁拒绝时返回 `code:"FOREGROUND_DENIED"` 的中文说明（提示先手动点一下目标窗口/任务栏，或授权真键鼠后用真实点击带焦点），不再只有英文原始错误 |
| `openUrl` | `hwnd` **或** `app? title? kind?` 选择器；`url`；`newTab?` | 在指定浏览器窗口内打开 URL（Ctrl+L→输入→回车，只作用该 hwnd）；当前标签是空白"新标签页"时直接复用该标签，否则 Ctrl+T 新开；`newTab:false` 强制在当前标签打开；失败时自动 Ctrl+W 回滚刚开的空标签并归还前台；禁止 `Start-Process msedge <url>`。**免 hwnd 选择器**：不传 hwnd 而传 `app`/`title`/`kind`（如 `{"action":"openUrl","app":"msedge","kind":"browser","url":"…"}`）时直接按 `windows` 同一套规则匹配窗口，多个匹配取 前台→可见→首个；一个都没匹配到返回 `ok:false, code:"window_unavailable"` 并附 `windows[]` 可见窗口列表（从里面选 hwnd 重试）。返回含 `windowId/title/url/newTab/reusedTab` |
| `preview` | `hwnd? on? off?` | 单窗 AI 预览：`{"hwnd":"…"}` 切目标，`{"on":true}` 重开当前，`{"off":true}` 全关 |
| `highlight` | `hwnd` 或 `off:true` | 非 wscall 执行器（本地 CDP 脚本）用的焦点高光入口；同步唯一高亮与预览；`--no-highlight` 可关 |
| `status` | — | 桥、helper、动画器、预览窗、focus/queue/lease/policy/gates 状态 |
| `sequence` | `steps:[...]`、`continueOnError?` | 批量串行，返回 `completed[{index,action}]` 与 `refusedAt`（首个失败步骤）；推荐写法 |
| `actions` | `actions:[...]`、`continueOnError?` | 同批量的兼容别名，返回 `results` 数组 |
| `launch` | `selector` 或 `app` | 启动已知应用；受 `appLaunchAllowed/appLaunchAllow` 约束 |

## 动态浮层 / 自定义控件策略

1. 常态不减速：普通点击走后台路径，不强制每步截图；只有动态浮层或结果未出现时才轻量确认一次。
2. 同一坐标/同一后台点击最多 1 次；浮层被关或没变化立即换策略。
3. 兜底最多两步：① 键盘（Tab/方向键/Enter 或直接改 URL/搜关键词）→ ② 短闪前台的系统输入（`typeText`/`pressKey`）并自动还原；选完立刻确认。`scroll` 普通模式走后台消息，不需要闪前台；若确认目标为自绘 UI（FL Studio 等）后台滚轮无效且用户已授权真键鼠，改带 `takeover:true` 走真实系统滚轮并截图验证。
4. 失败先 Esc/返回恢复页面；成功且可复用的多步流程写成配方，失败只提炼根因不写配方。
5. 选品/表单优先用可验证字段直接缩小范围，不要在不生效的筛选项上反复点击；确认筛选未生效就换关键词/排序/手选。
6. **自绘 UI（FL Studio / 游戏 / 部分音视频软件）**：后台 `click`/`scroll` 只发窗口消息，返回 `ok:true` 也可能完全不生效；后台点击同一位置最多试一次，没变化就改 `takeover:true` 真实点击/真实滚轮，并用截图验证。FL Studio 的“添加”菜单、插件选择器“插件列表”、右键菜单等常是**独立顶层窗口**，有各自的 hwnd：主窗口截图里看不到或点了没反应时，先执行 `windows` 列出新出现的窗口，再用弹窗自己的 hwnd `screenshot`/`click`/操作；关闭弹窗后用 `windows` 确认。

## 虚拟指针与接管高光（presentTarget）

- **接管即亮**：任何会接触目标窗口的动作（`click`/`drag`/`hover`/`scroll`/`invoke`/`setValue`/`pageText`/`focus`/`screenshot`/`snapshot` 等走窗口的调用，以及 `show`/`activate`/`window`/`highlight`/`preview`）都会进入「接管态」：立刻给目标窗口亮钴蓝高光边框并弹出预览窗（隔离桌面模式下由 `preview-host --mode sandbox` 的预览窗画蓝色高亮边框，因为隔离桌面里的动画器用户看不见）。`liveframe` 返回 `active:true/false` 告诉预览宿主当前是否处于接管态。`highlight {"off":true}` / `preview {"off":true}` / 用户手动关闭正在接管的预览窗 / 桥空闲退出 时释放接管态（清高光、关预览、隐藏指针）。
- **心跳续亮**：接管态期间桥每 8 秒对当前目标重发一次高光/预览心跳，不会因为模型思考间隔把高光淡掉；空闲自动清理在接管态下不生效（只有非接管态才按软空闲兜底）。
- **指针立即出现**：窗口刚被接管（或切换到新窗口目标）时，虚拟指针**立刻可见**地出现在该窗口**中心**作为基点（`place`，无滑动动画），并限制在窗口可视范围内；后端运算/模型等待期间一直停在最后位置，不会消失。
- **所有鼠标操作都有动画**：`click`/`drag`/`hover`/`mouseMove`/`scroll` 都会驱动虚拟指针沿轨迹滑到目标点并播放对应效果（移动有 0.53s 彗星光圈拖尾；点击按下时箭头快速缩到 0.91、fog 光晕放大 12% 再回弹，并有一圈 #339cff 落点涟漪从 5px 扩散到 26px、260ms 淡出；滚动/拖拽也有相同光圈反馈）；点击/拖动/滚动在移动动画完成后才执行真实操作，两个点击点之间自动连线移动。元素级 `click elementId` 尽量按元素中心移动；`invoke`/`setValue`/`typeText` 等无坐标动作保持指针位置不动。
- **窗口跟随与关闭清理**：指针在目标窗口内按相对位置绑定——窗口移动或缩放时按原相对位置映射并继续限制在窗口范围内（顶部不会跳到最底部）；目标窗口关闭或最小化时指针自动隐藏，新窗口接管时重新在中心出现。
- **同层遮挡**：指针覆盖层不是置顶窗口，而是始终插在目标窗口正上方（同一 z 序层）；别的软件盖住目标窗口时指针也被一起盖住，不会浮在最上层造成“点在别的软件上”的错觉；目标回到最前/遮挡消失后自动恢复可见，目标隐藏或切到其他虚拟桌面（DWM cloaked）时隐藏。
- **真实接管不播虚拟指针**：用户授权真键鼠/完全仿人类时，鼠标动作不再走虚拟指针动画（`presentTarget` 隐藏指针、`windowCall` 不传 `prepare`），避免与真实系统光标同时出现两个指针；钴蓝高光与预览窗仍保持与目标窗口一致。
- **Codex 同款光标**：从 `codex-computer-use.exe` 逆向出的原生绘制逻辑复刻——Direct2D 矢量 13 点多边形（归一化坐标，18 逻辑px 盒，画布 126），填充 RGB(0.03,0.03,0.03) 不透明、描边白色 alpha 0.8、线宽 2/18 盒；4× 超采样光栅化，按 Codex 原始 18px 1:1 尺寸显示，热点对准设计盒原点（画布 58.5,58.5）。fog 光晕＝剪影高斯模糊 #339cff、alpha 0.5、σ16 逻辑px（逆向常量）；拖尾只留 fog 光圈残影（箭头不残影），点击另有缩放 + 涟漪反馈。`--capture` 允许被截图（调试用），默认 `WDA_EXCLUDEFROMCAPTURE`。

## 真实接管与完全仿人类

- **两级授权**：
  1. 用户明确说“用我的键盘操作 / 接管我的键鼠 / 直接用真键鼠”等：本任务授权 L1 真实输入，不再受“后台优先”限制。交互动作带 `takeover:true`（服务端自动映射为 helper 的 `useSystemInput:true`；`scroll` 映射为 `realwheel`；`mouse down/up` 仍走 `mouse` 动作并需 `takeover:true`）。`sequence` 顶层与 `openUrl` 会把 `takeover:true`/`useSystemInput` 下发给每个子步骤，不允许某一步悄悄降级。
  2. 用户在此基础上再明确说“完全仿人类 / 强制真实点击模拟 / 最优先真实输入 / 不要后台消息或虚拟指针”等：进入强制的“完全仿人类”模式。所有交互动作只走真实系统鼠标/键盘/滚轮：`click`/`hover`/`drag` 走 helper 系统输入，`scroll` 走 `winnative realwheel`，`typeText`/`paste` 保持系统输入，`pressKey`/`sendKeyEvent` 带 `useSystemInput:true`；凡坐标可点的场景不用 `invoke`/`setValue` 替代真实点击/键入。
- **不播虚拟指针**：`windowCall` 检测到 `takeover:true` 或 `useSystemInput:true` 时跳过 `prepare`+虚拟指针动画并隐藏虚拟指针，真实光标由系统输入接管；高亮边框与预览窗仍随焦点/目标窗口保持一致。
- **接管期间不归还前台**：真实接管/完全仿人类模式下，`click`/`drag`/`hover`/`pressKey`/`sendKeyEvent`/`typeText`/`paste` 等系统输入动作结束后**不再把前台还给原窗口**，`openUrl`/`activate`/`show`/`launch` 带 `takeover:true` 时同样保持目标窗口在前台。这样连续多步真实操作焦点不会第一步后被还原、下一步又打进旧窗口；普通（非接管）模式仍按下节「前台归还」执行。
- **真实点击有效性校验**：`click`/`drag` 带 `takeover:true` 时会在动作前后检查目标窗口/同进程弹窗是否处于前台，返回 `result.verification`。若动作前后都不是目标 app 且 helper 返回 `foregroundChanged:null`，直接返回 `ok:false, code:"input_ineffective"`（不再假报成功）；其他“前后台都不对”但缺该字段的情况附 `warning` 提示。遇到 `input_ineffective` 或 `FOREGROUND_DENIED`：先请用户手动点一下目标窗口，再把目标切前台后重试；不要反复盲点。
- **策略门与失败语义**：L1 需要 `%LOCALAPPDATA%\win-do\policy.json` 为 `policy:"full"` + `takeoverAllowed:true`，`mouse` 另需 `mouseInjectAllowed:true`（键盘注入相关如启用 `keyInjectAllowed` 同样要开），且请求显式带 `takeover:true`。门禁未放行时停下说明并请用户确认，不得绕过策略门，也不得静默降级回后台消息或虚拟指针。
- **隔离桌面不适用**：隔离桌面模式仍只用后台消息/虚拟指针/窗口级截图，不启用真实键鼠或“完全仿人类”；用户要求完全仿人类时不要开隔离桌面，直接在当前真实桌面操作。

## 前台归还（foreground return）

标准：**谁抢走的不重要，动作结束必须把前台还给「操作前用户正在用的那个窗口」**（`prevFg`）。**例外：真实接管/完全仿人类（请求带 `takeover:true`/`useSystemInput:true`）不归还前台，保持目标窗口焦点用于连续操作；`openUrl`/`activate`/`show`/`launch` 也需带 `takeover:true` 才保持前台。**

- 普通（非接管）模式下，每个系统输入类动作（`typeText`/`paste`/`pressKey`/`click`/`drag`/`invoke`/`setValue`、`openUrl`、`show`/`activate`、`launch`）开始前记下当时的前台窗口 `prevFg`。`scroll` 后台 `bgscroll` 不触碰前台，无需记录与归还；`takeover:true` 的真实接管动作不归还（见上节）。
- 动作结束后 `returnFocus`：当前前台还是 `prevFg` → 完事；当前前台属于「我们的」——目标窗口树、同 pid 的兄弟窗口、或预览窗 → `SetForegroundWindow(prevFg)` 重试最多 5 次（每次 70ms）并逐次确认；当前前台跟目标完全不沾边 → 认为用户自己切走了，不动。
- **延迟守卫**：动作返回后 4.2 秒内每 130ms 看一眼；新标签页开始加载、刷新、浏览器自己 Activate 这类「晚几百毫秒才抢前台」的情况也会再还一次（守卫只看目标窗口树/预览窗，不碰同 pid 的其它窗口）。动作正在执行时（`guiBusy`）守卫不插手。
- 用户自己切到别的窗口（前台不是目标窗口）永远不动，不会把用户的选择抢回来。

## 事件等待与失败码

- 拒绝码：`invalid_argument` `policy_denied` `takeover_unavailable` `mouse_inject_unavailable` `app_launch_denied` `stale_snapshot` `stale_screenshot` `ambiguous_target` `unreachable` `window_unavailable` `timeout` `no_text` `FOREGROUND_DENIED` `input_ineffective`。
- 批量 `sequence` 每步都过策略门，`readonly` 下嵌套写动作会被逐项拒绝（不能借 `sequence` 绕过）。
- 桥配置：`%LOCALAPPDATA%\win-do\policy.json` 改完下一次请求即生效；`audit.jsonl` 每次调用追加一行（文本只记长度不记内容）。环境变量 `WIN_DO_IDLE_MS`（默认 600000）、`WIN_DO_SOFT_IDLE_MS`（默认 20000，仅非接管态兜底）、`WIN_DO_NO_IDLE=1` 可用于测试。

## 命令行入口与预热（wscall.exe）

- `wscall.exe '<json>'`：发一条动作给桥；桥不在时自动拉起（默认端口 47823，冷启动约 3–5s；暖态单步 0.2–0.6s）。
- `wscall.exe --warm`：只预热不执行动作——桥不在就拉起并等就绪，再发一次 `_ping` 确认能应答；返回 `{"ok":true,"warm":true,"already":false}`（已起则 `already:true`，秒回）。无副作用、不动窗口/预览，可与读 SKILL.md 并行发出，用来把桥冷启动藏进读文件的等待里。仅默认端口 47823 自动拉起；`--port N` 时只探测不拉起。
- `wscall.exe --stop`：停桥 + helper + 动画器 + 虚拟指针 + 预览窗；**会等所有子进程退出后才返回 `stopped:true`**，返回后无需再等几秒；停后不要再调任何 `wscall` 动作（会重新拉桥）。
- `wscall.exe --help`：用法速览。

## 组件地图（轻量说明）

- `dsh/cua-windows/`：DSH 原生窗口执行器（UIA/截图/后台消息输入，独立拷贝，不读写 DSH 安装目录）。
- `dsh/animator/`：DSH D3D12 钴蓝高光边框（按需启动，60s 淡出）。
- `bin/virtual-cursor.exe`：自研虚拟指针（点击穿透、不抢焦点、不移动真实鼠标；外观复刻 Codex 箭头：深黑 13 点矢量 + 白色 80% 描边 + #339cff fog 光晕，18px 原始尺寸，沿运动方向带倾斜转向与 0.53s 彗星光圈拖尾；动画细节见下文「虚拟指针与接管高光」）。
- `bin/preview-host.exe`（源码 `src/preview-host.cs`）：统一预览宿主，一个 exe 两种模式：`--mode foreground`（单窗口 DWM 缩略预览，长边 360px，吸附/自由缩放/悬浮菜单）和 `--mode sandbox`（隔离桌面实时画面）。不再使用 PowerShell + Add-Type 现场编译。
- `server.mjs`（技能根目录）：常驻桥（127.0.0.1:47823，空闲 600s 自退），转给原生执行器并接动画器、虚拟光标与预览宿主；支持 `sequence` 串行批量、策略门 `policy.json`、审计 `%LOCALAPPDATA%\win-do\audit.jsonl`。
- `bin/winnative.exe`、`bin/winenum.exe`、`bin/sandboxd.exe`（源码在 `src/`）：原生窗口/截图/剪贴板/PrintWindow 辅助与隔离桌面助手；`lib/pure.mjs`/`lib/policy.mjs` 为纯函数与策略单测模块。

## 隔离桌面模式（Win Do Sandbox）

用户要求“开隔离桌面 / 用虚拟桌面去做 / 自己去开个桌面 / 后台跑别占我屏幕 / 别动我当前桌面”时使用；豆包“云电脑”属于客户端产品能力，本技能不能代为开通，仅能提示用户切换。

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