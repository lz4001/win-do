# Win Do action 参考

按需读取；SKILL.md 只留速查。

| action | 参数 | 说明 |
|---|---|---|
| `windows` | `visibleOnly? app? title? kind? includeFakeBrowser?` | 列窗口：hwnd/windowId/app/title/pid/exe/kind/bounds/isOnScreen/minimized/foreground。`kind`：`browser`（真浏览器）/`pwa`（Edge·Chrome 应用模式网页应用）/`webview`（WebView2 宿主）/`app`（其它）。`app` 命中 edge/chrome/browser 时**默认剔除 pwa+webview**，被剔除的放在 `skipped[]`；一个都不剩还带 `hint`。`kind:"browser"` 可直接筛；`includeFakeBrowser:true` 才把组件窗口一起返回 |
| `monitors` | — | 显示器 bounds/workingArea/primary/deviceName |
| `snapshot` | `hwnd maxElements? maxDepth? interactableOnly? find? root? depth? sinceSnapId?` | 窗口 UIA 树；返回 `snapId`/`snapshotId`/`tree`/`elements[{label,elementId,controlType,name,automationId}]`/`count`；`sinceSnapId` 返回 diff；`find` 正则过滤；`root` 子树；`interactableOnly:true` 只留带 patterns 节点 |
| `screenshot` | `hwnd` 或 `fullScreen:true`；`region? [x,y,w,h] maxWidth? maxEdge?` | 存 `%LOCALAPPDATA%\win-do\shots\`；返回 `shotId/path/width/height/imageSize/scale/screenRect/bounds/regionApplied`；`scale`≈图像像素÷窗口物理像素；`space:"image"`+`shotId` 自动换算 |
| `click` | `hwnd elementId+snapshotId` 或 `hwnd x+y`；`space? "image"/"screen"` `shotId?` `label?` `clickCount? mouseButton? modifiers? holdMs?` | 后台点击；默认 x/y 为窗口物理像素；`space:"image"` 配 `shotId` 按 scale/裁剪换算；`space:"screen"` 用屏幕绝对坐标 |
| `hover` / `mouseMove` | `hwnd x+y` 或 `elementId+snapshotId` | 后台移动（会把虚拟指针带动画移过去，不改真实鼠标） |
| `drag` | `hwnd fromX/fromY/toX/toY`（或 `relative`） | 后台拖拽并播拖拽动画 |
| `scroll` | `hwnd x+y deltaLinesX? deltaLinesY?` | 后台滚动：指针先滑到落点播滚动光圈，再经 `winnative bgscroll` 向目标窗口 PostMessage `WM_MOUSEWHEEL`/`WM_MOUSEHWHEEL`（`deltaLinesY` 正数=向下滚）。**不切前台、不动真实鼠标**，前台不是目标窗口也不会闪；返回 `result.scroll:"background"`。
| `type` / `typeText` | `hwnd text` | 文本输入（系统输入，短闪后还原） |
| `key` / `pressKey` | `hwnd key modifiers?` | 按键（后台键盘消息，部分控件需先聚焦） |
| `paste` | `hwnd text format?` | 粘贴（系统输入） |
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
| `show` / `activate` | `hwnd` | 还原窗口 / 显式切前台（确认必要且用户允许时用）；动作结束后自动把前台归还给调用前的前台窗口（见「前台归还」） |
| `openUrl` | `hwnd url newTab?` | 在指定浏览器窗口内打开 URL（Ctrl+L→输入→回车，只作用该 hwnd）；当前标签是空白"新标签页"时直接复用该标签，否则 Ctrl+T 新开；`newTab:false` 强制在当前标签打开；失败时自动 Ctrl+W 回滚刚开的空标签并归还前台；禁止 `Start-Process msedge <url>` |
| `preview` | `hwnd? on? off?` | 单窗 AI 预览：`{"hwnd":"…"}` 切目标，`{"on":true}` 重开当前，`{"off":true}` 全关 |
| `highlight` | `hwnd` 或 `off:true` | 非 wscall 执行器（本地 CDP 脚本）用的焦点高光入口；同步唯一高亮与预览；`--no-highlight` 可关 |
| `status` | — | 桥、helper、动画器、预览窗、focus/queue/lease/policy/gates 状态 |
| `sequence` | `steps:[...]`、`continueOnError?` | 批量串行，返回 `completed[{index,action}]` 与 `refusedAt`（首个失败步骤）；推荐写法 |
| `actions` | `actions:[...]`、`continueOnError?` | 同批量的兼容别名，返回 `results` 数组 |
| `launch` | `selector` 或 `app` | 启动已知应用；受 `appLaunchAllowed/appLaunchAllow` 约束 |

## 动态浮层 / 自定义控件策略

1. 常态不减速：普通点击走后台路径，不强制每步截图；只有动态浮层或结果未出现时才轻量确认一次。
2. 同一坐标/同一后台点击最多 1 次；浮层被关或没变化立即换策略。
3. 兜底最多两步：① 键盘（Tab/方向键/Enter 或直接改 URL/搜关键词）→ ② 短闪前台的系统输入（`typeText`/`pressKey`）并自动还原；选完立刻确认。`scroll` 走后台消息，不需要也不允许闪前台。
4. 失败先 Esc/返回恢复页面；成功且可复用的多步流程写成配方，失败只提炼根因不写配方。
5. 选品/表单优先用可验证字段直接缩小范围，不要在不生效的筛选项上反复点击；确认筛选未生效就换关键词/排序/手选。

## 虚拟指针与接管高光（presentTarget）

- **接管即亮**：任何会接触目标窗口的动作（`click`/`drag`/`hover`/`scroll`/`invoke`/`setValue`/`pageText`/`focus`/`screenshot`/`snapshot` 等走窗口的调用，以及 `show`/`activate`/`window`/`highlight`/`preview`）都会进入「接管态」：立刻给目标窗口亮钴蓝高光边框并弹出预览窗（隔离桌面模式下由 `preview-host --mode sandbox` 的预览窗画蓝色高亮边框，因为隔离桌面里的动画器用户看不见）。`liveframe` 返回 `active:true/false` 告诉预览宿主当前是否处于接管态。`highlight {"off":true}` / `preview {"off":true}` / 用户手动关闭正在接管的预览窗 / 桥空闲退出 时释放接管态（清高光、关预览、隐藏指针）。
- **心跳续亮**：接管态期间桥每 8 秒对当前目标重发一次高光/预览心跳，不会因为模型思考间隔把高光淡掉；空闲自动清理在接管态下不生效（只有非接管态才按软空闲兜底）。
- **指针立即出现**：窗口刚被接管（或切换到新窗口目标）时，虚拟指针**立刻可见**地出现在该窗口**中心**作为基点（`place`，无滑动动画），并限制在窗口可视范围内；后端运算/模型等待期间一直停在最后位置，不会消失。
- **所有鼠标操作都有动画**：`click`/`drag`/`hover`/`mouseMove`/`scroll` 都会驱动虚拟指针沿轨迹滑到目标点并播放对应效果（移动有 0.53s 彗星光圈拖尾；点击按下时箭头快速缩到 0.91、fog 光晕放大 12% 再回弹，并有一圈 #339cff 落点涟漪从 5px 扩散到 26px、260ms 淡出；滚动/拖拽也有相同光圈反馈）；点击/拖动/滚动在移动动画完成后才执行真实操作，两个点击点之间自动连线移动。元素级 `click elementId` 尽量按元素中心移动；`invoke`/`setValue`/`typeText` 等无坐标动作保持指针位置不动。
- **窗口跟随与关闭清理**：指针在目标窗口内按相对位置绑定——窗口移动或缩放时按原相对位置映射并继续限制在窗口范围内（顶部不会跳到最底部）；目标窗口关闭或最小化时指针自动隐藏，新窗口接管时重新在中心出现。
- **Codex 同款光标**：从 `codex-computer-use.exe` 逆向出的原生绘制逻辑复刻——Direct2D 矢量 13 点多边形（归一化坐标，18 逻辑px 盒，画布 126），填充 RGB(0.03,0.03,0.03) 不透明、描边白色 alpha 0.8、线宽 2/18 盒；4× 超采样光栅化，按 Codex 原始 18px 1:1 尺寸显示，热点对准设计盒原点（画布 58.5,58.5）。fog 光晕＝剪影高斯模糊 #339cff、alpha 0.5、σ16 逻辑px（逆向常量）；拖尾只留 fog 光圈残影（箭头不残影），点击另有缩放 + 涟漪反馈。`--capture` 允许被截图（调试用），默认 `WDA_EXCLUDEFROMCAPTURE`。

## 前台归还（foreground return）

标准：**谁抢走的不重要，动作结束必须把前台还给「操作前用户正在用的那个窗口」**（`prevFg`）。

- 每个系统输入类动作（`typeText`/`paste`/`pressKey`/`click`/`drag`/`invoke`/`setValue`、`openUrl`、`show`/`activate`、`launch`）开始前记下当时的前台窗口 `prevFg`。`scroll` 已走后台 `bgscroll` 消息，不触碰前台，无需记录与归还。
- 动作结束后 `returnFocus`：当前前台还是 `prevFg` → 完事；当前前台属于「我们的」——目标窗口树、同 pid 的兄弟窗口、或预览窗 → `SetForegroundWindow(prevFg)` 重试最多 5 次（每次 70ms）并逐次确认；当前前台跟目标完全不沾边 → 认为用户自己切走了，不动。
- **延迟守卫**：动作返回后 4.2 秒内每 130ms 看一眼；新标签页开始加载、刷新、浏览器自己 Activate 这类「晚几百毫秒才抢前台」的情况也会再还一次（守卫只看目标窗口树/预览窗，不碰同 pid 的其它窗口）。动作正在执行时（`guiBusy`）守卫不插手。
- 用户自己切到别的窗口（前台不是目标窗口）永远不动，不会把用户的选择抢回来。

## 事件等待与失败码

- 拒绝码：`invalid_argument` `policy_denied` `takeover_unavailable` `mouse_inject_unavailable` `app_launch_denied` `stale_snapshot` `stale_screenshot` `ambiguous_target` `unreachable` `window_unavailable` `timeout` `no_text`。
- 批量 `sequence` 每步都过策略门，`readonly` 下嵌套写动作会被逐项拒绝（不能借 `sequence` 绕过）。
- 桥配置：`%LOCALAPPDATA%\win-do\policy.json` 改完下一次请求即生效；`audit.jsonl` 每次调用追加一行（文本只记长度不记内容）。环境变量 `WIN_DO_IDLE_MS`（默认 600000）、`WIN_DO_SOFT_IDLE_MS`（默认 20000，仅非接管态兜底）、`WIN_DO_NO_IDLE=1` 可用于测试。