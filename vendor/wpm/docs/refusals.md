# 拒绝码词典

本文件是引擎拒绝语义的**对外文档形态**，也是 `src/schema/tools.json` 里 `refusals` 数组的人工可读版。
两侧由 `scripts/check-refusals.mjs` 强制对齐：代码里的字面量 ⊆ 本表，本表 ⊆ schema 数组。

## 为什么需要这本词典

R2′ 把「拒绝」当成本产品的**正常结果**（`engine.ps1` 首段注释），而不是异常路径。既然如此，
拒绝就必须携带两样东西才能用：

1. **一个封闭的码**——让调用方可以分支，而不是读一句人话去猜；
2. **一个可执行的下一步**——否则就变成 R3.2 明确禁止的「底噪式套话」：报了错，但没人知道该做什么。

所以下表每一行都写「下一步」，而不是只写「为什么失败」。

## 两层，不是一个集合

代码里实际有两个层，历史注释只描述了一层，这是本词典要显式化的第一件事：

| 层 | 出处 | 数量 | 语义 |
|---|---|---|---|
| 决定层 | `src/engine/decide.ps1` 的 `$WpmRefusals` + 宿主 `lib/index.js` 的跨层护栏 | 20 | 动作**在执行之前**被合法否决，目标本身没被碰过 |
| 运行时失败层 | `src/engine/engine.ps1` 执行/回还段；0.11.0 起增补 `lib/engine.js`（宿主 JS 半的 worker 生命周期拒绝）；0.33.0 起增补安全桌面探测（`needs_human`） | 13 | 决定说「能做」，做的过程中通道炸了、回还没成、**被所有者/宿主中断**，调用里引用的上一代产物**已经不存在了**，或 **worker 本身已被宿主放弃重启** |

两层的 20 + 13 = 33 个码是**活着的**契约。另有 1 个**已退役**的码（`retired` 层）只为读旧日志保留，
不参与决策、不会被新调用返回——它不算第三层，所以不进上表的数量。

混在一起会让人以为「这 18 个码都是设计好的分支」，实际 `action_failed` 与 `restore_failed` 是**兜底**：
它们出现就意味着引擎的判断与实际能力不一致，属于需要调查的信号，不该被当成正常分支来轮询。
`takeover_aborted` 是 R3 明确设计的中断结果（不是故障），`stale_ref` 也是设计好的分支（引用过期，
有可执行的下一步）——两者之所以归在运行时层，是因为它们只能在执行的当下被判定，而不是在执行前。

## 决定层（10 码）

| 码 | 触发条件（代码位置） | 语义 | 下一步动作 | 实测状态 |
|---|---|---|---|---|
| `no_hwnd` | `engine.ps1:180`（hwnd 不是活窗口）／`decide.ps1:85`（未给 hwnd） | 没有可用目标 | 先调 `wpm_windows` 拿 hwnd，再重试；不要用屏幕坐标猜 | **REAL** — `test/refusals-test.ps1` R1：`hwnd=1` 直接返回该码 |
| `needs_human` | `engine.ps1`（动作前探测输入桌面）／`worker.ps1`（status 回报） | 输入桌面是安全桌面：UAC 提示、Ctrl+Alt+Del 或锁屏 | 请人来处理（点掉 UAC / 解锁），然后重试；`wpm_status` 的 `desktop=` / `needsHuman=` 可判定当前是否仍在此状态 | **REAL** — 结构断言 `scripts/check-needs-human.mjs`：`needs_human` 在任何输入原语之前返回，且 status 不被该拒绝拦住 |
| `cross_layer_conflict` | `lib/index.js`（写动作前的跨层fence，读对方浏览器审计日志的最后一个 `ts`） | 另一层（浏览器插件）在护栏窗口内刚动过同一块屏幕 | 先 `wpm_snapshot`/`wpm_windows` 重新读一遍目标再动作；同一坐标重试点的可能已经是别的东西。护栏可用 `WPM_CROSS_LAYER=0` 关、`WPM_CROSS_LAYER_WINDOW_MS` 调窗口 | **REAL** — `test/cross-layer.test.mjs`（判定与日志读取 12 臂）+ `test/plugin-test.mjs`（宿主在零 worker 请求前拒绝，`effect != applied`） |
| `paused` | `decide.ps1:79`（`[WpmCtl]::Paused`） | 所有者按了暂停 | 停手。这是**服务端**拒绝，不是提示层建议；不要换目标绕过 | **REAL** — R2：真实桌面上把 paused 打开，`status` 返回该码 |
| `elevated_target` | `decide.ps1`（`facts.elevatedTarget && requiredTier≠readonly`）；`window` 不进决策表，由 `engine.ps1` 的 `Invoke-WpmDesktopAction` 自行实测；flag 由 `win.ps1` 的 `WpmWin::IsElevatedTarget` 实测置真 | 目标完整性级别更高。UIPI 只挡**写**（SendInput/PostMessage 进不了高完整性窗），**不挡读**——UI Automation 读取与 BitBlt 截图跨完整性可用。所以 0.20.0 起：`click`/`type`/`focus`/`window` 写操作 → 本码拒；`windows`/`status`/`snapshot`/`screenshot`/`preview` 只读 → 正常返回。**0.22.0/0.23.0 多了一条受控出口**：先打开设置 `elevationHelper`（默认关）、再由宿主取得一次 UAC 同意，写操作就转发给一个与目标同完整性级别的 helper 进程执行；helper 不在线或未授权 → 仍是本码，语义不变。`window` 这一档比三个门动词更隐蔽：跨完整性 ShowWindow/SetWindowPos **不报错、只被内核丢弃**，调用仍返回真，所以 0.23.0 改成先实测完整性再决定路由 | 要**写**该窗：在设置里打开 `elevationHelper`，宿主会弹一次 UAC（helper 只持有三个消息动词加 `window` 的五个 op，开不了进程、读写不了文件、动不了光标）；不想提权就换目标。要**读**该窗：直接调只读动作即可，不必提权 | **REAL** — 2026-11-20 `test/integrity-probe.ps1`：桌面上任务管理器（0x3000 high）被识别，`Get-WpmFacts` → `elevatedTarget=True`，写动作决策 `refuse/elevated_target`、只读动作放行（`test/decide-test.ps1` 两条用例锁定）；其余 19 个 medium 窗零误判 |
| `unreachable` | `decide.ps1:143`（测过：无消息门、无可用 pattern，**且树里有内容**）；运行时窄路 `engine.ps1:246,255,261,275,281,291` | 树是活的、点也认了，但那个点/那个名字上没有任何可用 pattern——「换一处或换目标」的世界 | 换目标、换坐标或换元素名；或让目标暴露可寻址子窗（原生 Win32/WinForms） | **REAL** — R3：WinForms 目标按名字取控件 → 消息门被抑制、WinForms 无 pattern → 该码 |
| `uia_tree_empty` | `decide.ps1:140`（`facts.uiaTreeEmpty`，由 `win.ps1` 的 `Test-WpmUiaTreeHasContent` 实测：树内 **0 个内容元素**） | 树里只剩壳，一个可驱动的内容元素都没有。**主成因**（2026-11-21 普查实测）：应用侧没开无障碍（uTools：raw=1/1/1、其中 0 个可交互元素，三连读全等；同日普查测得 raw=0/0/0——壳来去，内容从不出现）。**已知第二成因**（同轮挂泵靶窗实测）：泵挂死的应用对 WM_GETOBJECT 不作答，UIA 立即回 0 个元素——同一观察，成因不同 | 让应用以开启无障碍的方式重启（Chromium：`--force-renderer-accessibility`，启动期开关）；或换目标。若目标同时处于「未响应」状态，先等应用恢复。**不要重试轮询**——三次原位重查证明等不出内容 | **REAL** — 2026-11-21 对 uTools 真窗实测引擎端到端返回该码（扫描与点两条路）；对照 DSH 同桌首读即出真树（普查 514、复测 1019） |
| `ambiguous_target` | `decide.ps1`（`facts.ambiguousTarget`，即 `win.ps1` 名字扫描数到 ≥2 个同名元素） | 你给的名字**对应多个控件**：请求没有唯一指向，选哪一个不是引擎能替你做的决定。0.26.0 之前这里取树序第一个命中并回 `ok:true`——点名「OK」而窗口有两个 OK 按钮时，动的可能是另一个 | 改用该控件的 `automationId`（窗口内唯一），或改按坐标点，或把名字收窄到唯一；**不要原样重试**，重试仍会落到同一个歧义上 | **REAL** — `test/snapshot-test.mjs` 无关；见 `test/plugin-test.mjs` 的 `ambiguous_target` 臂（同名双按钮窗口 + 唯一匹配仍成功两例） |
| `uia_probe_failed` | `decide.ps1:136`（`facts.uiaProbeFailed`，即探针 `uiaErr` 非空） | 探针本身抛了异常（元素在测量中途被销毁等），**树测没测成**——对目标下任何结论都无凭据 | 读 reason 里 `[uia: …]` 段的异常原文再判断；不要把它当成「目标不可达」的证据，也不要自动重试 | **REAL** — 2026-11-21 探针异常实例：WM_CLOSE 于调用后 40ms 落进探针（`IsWindow` 已过、`FromHandle` 抛「无法识别的错误」），返回该码且 reason 带 `[uia: …]` 异常原文 |
| `terminal_no_door` | `decide.ps1`（family=terminal 且两门皆无） | 终端文字面**有 3 个子 HWND，但无一可写**：`DRAG_BAR_WINDOW_CLASS` 是标题栏拖拽条，`DesktopWindowContentBridge` 是 DirectComposition 渲染目标（不接受 `WM_CHAR`/`WM_SETTEXT`），`InputSite.WindowClass` 是 0×0 的输入接收器；也没有可用的 UIA pattern | **换目标**（浏览器地址栏／文本框／WinForms 编辑框）。**「改用键盘注入」这条路已被实测否决**：Unicode 与扫描码两臂都被 SendInput 接受、前台也对，终端就是不执行——所以本码不再把注入写成下一步 | **REAL（窗口普查 + 注入实测）** — 2026-11-23：只读枚举 CASCADIA 终端 3 子窗无一可写（findings §B）；`scripts/probe-console-inject.ps1`（242 事件、Enter 已发、文件未生成）与 `scripts/probe-console-scan.ps1`（262 事件、同样失败）见 findings §G3 |
| `needs_facts` | `decide.ps1` | 调用方没给这个目标的实测事实 | 先测量再决定。**拒绝，而不是默认走安静档** | **REAL（表级）** — 引擎内不可达：`facts` 恒被测量，本码只在表被单独使用时出现 |
| `takeover_unavailable` | `decide.ps1`（`facts.takeoverRequested && !facts.hudReady`）；宿主侧 `lib/index.js` 在 `takeoverAllowed=false` 时直接拒，零 worker 请求 | 要求接管档，但**接管面不存在**：HUD 没起来，或设置里 `takeoverAllowed` 关着 | 在设置里打开 `takeoverAllowed`；HUD 是**硬前置**，不是装饰。不想接管就**去掉 `takeover:true`** 走静默档——本码存在的意义正是「绝不静默降级」 | **REAL** — `test/plugin-test.mjs`（宿主闸：默认关 + `takeover:true` ⇒ 该码且工作进程 0 请求）；`test/takeover-test.ps1` 决策臂 |
| `keyinject_unavailable` | `decide.ps1`（注入不在接管档内／`keyInjectAllowed` 关／目标不是前台且抬不起来）；`engine.ps1`（发送瞬间前台已变） | 要求键盘注入，但注入会打到**别的窗口**或没被授权。依据是实测：`SendInput` 只写前台（`scripts/probe-sendinput-unicode.ps1` arm B：文本落在前台窗 B，而不是调用方以为的 A） | 先自己把目标切到前台（或用 `focus` 动作把它抬上来），或关掉 `keyInput` 用静默档；不允许「盲注入」 | **REAL** — `test/keyinject-test.ps1` K1（非前台拒绝，注入零次）、K5（双闸独立）；判定层两条用例 |

## 运行时失败层（10 码，含 `invalid_argument`、`worker_wedged` 与 `engine_busy` 三道宿主闸）

其中 `worker_wedged` 与 `engine_busy` 由宿主 JS 半（`lib/engine.js`）发出，其余出处见表；宿主既然替引擎
决定「不再重启」与「排队超时不发送」，这两个码的所有权就在宿主，`scripts/check-refusals.mjs` 把 `lib/engine.js`
一并纳入扫描正是为此（0.11.0 起，0.12.0 追加 `engine_busy`）。

| 码 | 触发条件 | 语义 | 下一步动作 | 实测状态 |
|---|---|---|---|---|
| `action_failed` | `engine.ps1:218`（通道调用抛异常） | 决定说能做，实际调用炸了 | 报给所有者并附异常原文；同一目标不要自动重试第二次 | **NOT-COVERED** — 需要可稳定抛错的真实目标，本轮未构造 |
| `stale_ref` | `engine.ps1`（`space:"image"` 的 `shotId` 不在本进程的截图表里；`label`+`snapId` 不是最新帧；宿主侧 `lib/index.js` 对 `space:"image"` 缺 `shotId` 做前置拒绝） | **引用过期**：这次调用指的是引擎上一代产物（一张已被保留策略删掉的截图，或一帧已被新快照取代的编号表）。编号只在印出它的那一帧里有意义 | 重新 `snapshot` / `screenshot` 拿新 id 再动作。**不要**把图像像素当屏幕像素直接用——那正是本码要挡的「看起来对」的位置错误 | **REAL** — `test/refusals-test.ps1` 执行 `click-stale-shot`：未发过的 `shotId` ⇒ 该码且不进探测 |
| `restore_failed` | `engine.ps1`（表判 restore、OS 拒绝 SetForegroundWindow） | 所有者被留在了一个不是他选的窗口里 | 立刻上报；不要静默重试，也不要启动看门狗抢第三次 | **NOT-COVERED** — 需提权窗配合，属 task_52 |
| `takeover_aborted` | `engine.ps1`（HUD 按钮／中断键／宿主取消，三路汇聚后置位） | 接管被**人**或**宿主**中止了。这不是故障，是 R3 承诺的能力：结果里仍带 `cursorRestored` 与 `injectedChars`，让读者知道做到哪一步 | 读 `injectedChars` 判断已写入多少；要接着做就**重新发起**一次动作（不会从断点续写）。不要把它当成失败来重试 | **REAL** — `test/takeover-test.ps1` 三臂（volatile 标志／latch 文件／长文本中途中断），每臂都断言光标回位 |
| `app_launch_denied` | `lib/index.js`（前 worker 闸）、`decide.ps1`（引擎侧二道） | `launch` 未被授权：`appLaunchAllowed` 关着，或程序名不在 `appLaunchAllow` 精确白名单里（空名单 = 即使开关开着也什么都不能启动） | 这是**所有者的决定**，不是可重试的临时失败：由所有者把精确名称或绝对 exe 路径加入白名单。不存在通配符与前缀匹配；宿主侧拒绝时**零 worker 请求**，因此没有任何进程被启动 | **REAL** — `launch-gate-off`（闸门关）与 `launch-not-whitelisted`（`calc` 不在 `[write-only-probe, notepad]` 里）两臂均跑引擎且断言无 pid |
| `policy_denied` | `lib/index.js`（前 worker 闸）、`decide.ps1`（引擎侧二道） | 这个动作声明的最低档（`tools.json#requiresTier`）高于 `policy` 设置允许的天花板。二十一个动作对一个旋钮：新增能力不需要新增开关 | 唯一正确的下一步是**改设置**（readonly &lt; quiet &lt; balanced &lt; full），而不是重试同一个调用；结果里已写出需要哪一档、当前允许到哪一档。拒绝时零 worker 请求、不弹 HUD | **REAL** — `policy-ceiling-readonly`（readonly 天花板 + quiet 需求）与 `policy-ceiling-takeover`（两个 launch 开关都满足、仍因天花板不足被拒 ⇒ 证明两条轴真的正交）|
| `user_active` | `decide.ps1`（仅对需要 takeover 档的动作） | 主人**正在用电脑**：`GetLastInputInfo` 测到的间隔小于 `policyIdleMs`（默认 3000ms）。与上游 Windows-MCP 的有意差异：上游即使你在用也会弹一个 10 秒倒计时对话框；我们不弹——弹框本身就是第二次打扰，而不是同意 | 等空闲后重试（或先 `action=status` 看 `lastHumanInputAgeMs`）；确实需要在有人时用，就显式传 `forceUserActive:true`，它会进审计日志并标 `forced` | **REAL** — `test/refusals-test.ps1` 的 `user-active-takeover`（决策表：age=100 / idle=3000）；引擎侧实测见 `test/takeover-test.ps1`（长文本中途中断臂） |
| `invalid_argument` | `lib/index.js`（`refuseOutOfRange`，前 worker）、`engine.ps1`（`Invoke-WpmAction` / `Invoke-WpmDesktopAction` 边界块，与宿主平行二道） | 0.9.0 参数契约：数字参数越出本表声明的区间（或该取整处来了小数）。0.9.0 之前是**静默改写**——`maxElements:0` 变 1、`maxWidth:-5` 变「不限」、`label:2.7` 变 3，调用方拿着被改过的值行动却毫不知情 | 按声明区间重发（`snapshot.maxElements∈[1,5000]`、`screenshot.maxWidth∈[0,7680]`、`launch.waitMs∈[0,30000]`、`takeoverMaxMs∈[500,60000]`、`label` 为 ≥1 整数）；不要原样重试 | **REAL** — `test/refusals-test.ps1` 的 `snapshot-max-elements-out-of-range` / `screenshot-max-width-negative` / `launch-wait-ms-over-max` 三例；宿主侧断言见 `test/plugin-test.mjs`（refuseOutOfRange 臂） |
| `worker_wedged` | `lib/engine.js`（`start()` 的 `maxRestarts` 闸，0.11.0 G3）——**最早由宿主 JS 半发出的码**，引擎半不可能报它（引擎正是那个已经不在了的东西） | worker 已死到重启预算（默认 3 次）的上限，宿主拒绝再 spawn 新进程；本次调用**什么都没执行**。0.11.0 之前计数器存在但无人读：卡死的 worker 无限重生，每次调用都重新付满超时，调用方看不出这是第几次 | **停止重试，去读日志**：插件日志里的 worker stderr tail（`stderrTail` 末尾几行）会指出反复杀死 worker 的原因——通常是某个让 UIA 挂死的靶窗或破损的安装。`action=status` 的 `restarts=N/max` 字段可在未彻底卡死前就看到预算消耗 | **REAL** — `test/worker-smoke.mjs` §7 用故意自杀的 worker 真实驱动到上限（第 4 次拒绝 `worker_wedged`）；`test/plugin-test.mjs` 钉住工具层映射；`test/refusals-test.ps1` 钉住该码**不在**决策表里（宿主所有权） |
| `engine_busy` | `lib/engine.js`（请求 FIFO 的 `queueTimeoutMs` 闸，默认 5000ms，0.12.0 G4）——同为宿主 JS 半发出的码：请求在客户端排队时就超时了，**根本没到引擎** | 串行 worker 正被一个在飞动作占着，本次调用排队超过队列期限后被拒——什么都没执行，worker 也**没有被杀**。0.12.0 之前每个请求的计时器从自己写入 stdin 那一刻就开始跑：一个 19 秒的合法慢动作会让排在后面的调用到点开 `child.kill()`，把正在正常执行的在飞调用一起带走（G4/F5）| **等一会儿重试**（引擎是健康的，这和 `worker_wedged` 相反）；先 `action=status` 读 `workerBusy` / `queueDepth` / `lastActionAgeMs` 看谁占着串行循环；长期拥挤就调大 `queueTimeoutMs` | **REAL** — `test/worker-smoke.mjs` §10（2.5s 慢 worker + 600ms 队列期限：排队者被拒、在飞者跑完、零重启）；`test/plugin-test.mjs` 钉住工具层映射；`test/refusals-test.ps1` 钉住该码**不在**决策表里 |


## 0.25.0 新增 11 码（四档打扰梯度 + CUA 对标）

0.25.0 把「档」换成官方编号的四档打扰级别（L1 最吵 … L4 不打扰），并按级别接入六个新原语。
这一批新增 11 个码，分两类：**运行时**（引擎在真正动手前/后发现的事实）与**决定层**（宿主在 worker
之前就否决，零 worker 请求）。旧的合并码 `stale_ref` **已退役**，拆成 `stale_snapshot` 与
`stale_screenshot` 两个半边——旧名字留在 `tools.json` 里只为让还带着它的提示词能找到去向，不再发出。

| 码 | 触发条件 | 语义 | 下一步动作 | 实测状态 |
|---|---|---|---|---|
| `stale_snapshot` | `engine.ps1` 的 label 解析（`Resolve-WpmSnapshotLabel`）：`snapId` 被新帧取代／不是本 worker 发的／label 不在该帧里／元素已无可用 pattern | **帧代际过期**：这个 label 只属于印出它的那一帧。0.25.0 从 `stale_ref` 拆出的快照半边 | 重新 `snapshot`，用新帧的 label+snapId 再动作。**不要**把编号套到新一帧上——编号只在一帧内有效 | **REAL（拆分后语义不变）** — `test/decide-test.ps1` 的解析臂 + `test/plugin-test.mjs`；引擎级需要两代帧，`refusals-test.ps1` 单进程造不出来，已在 `tools.json` 记 `uncoveredReason` |
| `stale_screenshot` | `engine.ps1` 的 `space:"image"` 转换（`Convert-WpmImagePoint` 判 stale）、`clipboard write format=image`；宿主侧 `lib/index.js` 对 `space:"image"` 缺 `shotId` 的前置拒绝 | **截图引用过期**：`shotId` 已被保留策略删掉或从未发过。0.25.0 从 `stale_ref` 拆出的截图半边 | 重新 `screenshot` 拿新 `shotId`；若只是忘了带 `shotId`，补上再发。**不要**把图像像素当屏幕像素直接用——那正是本码要挡的「看起来对」的位置错误 | **REAL** — `test/refusals-test.ps1` 的 `click-stale-shot`（未发过的 `shotId` ⇒ 该码且不进探测） |
| `window_changed` | `engine.ps1` 的 label 动作在解析成功后比对快照指纹（`win.ps1` 的 `Get-WpmFrameChanged`：rect / title） | 快照到动作之间，目标**挪了或换了标题**：调用方读的那套布局已经不存在，同一个点现在可能落在别的控件上 | 重新 `snapshot` 用新 label。**不要**按旧坐标重试——引擎拒绝「替你猜哪个控件挪到哪了」 | **REAL** — `test/decide-test.ps1` + `test/plugin-test.mjs`；引擎级需要移动中的真窗，已记 `uncoveredReason` |
| `window_obscured` | `engine.ps1` 的 L1 路径（`Test-WpmPointObscured`：`WindowFromPoint` 落点解析到**别的**顶层窗口） | **只有 L1 有这一码**：真光标要点到那个像素，压在上面的窗口会拿走这次点击。消息门与 UIA 元素路由**不经过屏幕点**，不做此判断（那会把绝大多数半遮挡窗误判成不可用） | 把目标提到前面，或改用 `label`（走 UIA，不需要屏幕点）。**不要原样重试同一个点**——错误里点名了遮挡者的 hwnd 与窗口类 | **REAL（L1 臂）** — `test/takeover-test.ps1` 的重叠 fixture；消息门/UIA 不产生此码由 `test/plugin-test.mjs` 断言 |
| `hover_unavailable` | `engine.ps1` 的 `hover` 分支：落点下没有目标子窗口，且 UIA 也解析不出元素 | 那个点上**没有任何可报告的东西**——不是「什么都没有」，是「两条门都答不了」 | 换一个落在目标内容里的点，或改用 `snapshot` 读 label。hover 本身是 L4（不移动光标、不按键），换点没有任何代价 | **REAL** — `test/scroll-test.ps1` 同款 fixture（0.25.0 新增） |
| `window_unavailable` | `engine.ps1` 顶部存活闸：`IsWindow` 为假，且本次调用带了上一代的 `snapId`/`shotId` | 目标窗口**在你拿到它之后消失了**。与 `no_hwnd` 的区别是下一步不同：`no_hwnd` 是「你给的不是窗口」，本码是「窗口没了」 | 重新 `wpm_windows` 再取目标；**同一个 hwnd 不可能复活**。不带代际标识的调用仍报 `no_hwnd`（引擎不编造它没观测到的历史） | **REAL** — `test/plugin-test.mjs` 的死句柄臂 |
| `subagent_denied` | `lib/index.js` 前 worker 闸：`exec.agent.delegationDepth > 0` 且本次调用要 L1 | **子代理围栏**：主代理拿到的是「对一个可见动作的同意」，不是给它的下级随便复制的授权。L1 在任何子代理里一律拒绝，与设置无关 | 把 L1 那一步放回主会话做，或改走 L2/L3/L4 的门。**重试没有意义**——围栏不看设置 | **REAL** — `test/plugin-test.mjs`（stub `exec.agent`）；结果与审计都带 `agentScope=subagent` |
| `approval_denied` | `lib/approval.js` 的闩锁：本次会话该 agent 已被拒绝过 L1，或本次请求被 `rejected` | 所有者**拒绝了**一次性系统输入审批。拒绝被**闩住**：不会下一轮再问一遍——对着已经说不的人再问一次，本身就是第二次打扰 | 这是人的决定，不是可重试的失败。换 L2/L3/L4 的门，或由所有者重新授权 | **REAL** — `test/plugin-test.mjs` 的审批 stub 三态；闩锁用 `_resetApprovalLatch()` 复位 |
| `approval_unavailable` | `lib/approval.js`：宿主没有 approval 缝且 `requireSystemInputApproval`（默认开）为真；或请求结算为 `cancelled`/`unavailable`；或 MCP 投影下 `mcpSystemInput` 非 `allow` | **没人能同意**，所以不放行。关闭该设置可以无人值守运行，但审计记 `unapproved=true`——沉默不是同意 | 用 L2/L3/L4 完成这一步；或所有者关闭 `requireSystemInputApproval` 并接受「这次是无人批准的」；MCP 形态可设 `WPM_MCP_SYSTEM_INPUT=allow` | **REAL** — `test/plugin-test.mjs`（无缝臂 + cancelled 臂不落闩锁） |
| `mouse_inject_unavailable` | `lib/index.js` 前 worker 闸：`mouseInjectAllowed`／`policy==='full'`／`takeover:true` 三者缺一 | 鼠标注入（`mouse` 的 down/up）是 L1 里最吵的原语，三个条件**互不隐含** | 补齐缺的那个条件（设置里开 `mouseInjectAllowed`、`policy` 提到 `full`、显式传 `takeover:true`）。**不会**降级成消息门点击——那等于回答了另一个问题 | **REAL** — `test/plugin-test.mjs`；`MOUSEEVENTF_*` 只允许出现在 `src/engine/mouse-inject.ps1`，由 `check-no-cursor-control` 强制 |
| `app_consent_denied` | `lib/index.js` 前 worker 闸：`appConsentMode==='allowlist'` 下写面动作的目标 exe 既不在 `appConsentAllow`（精确、大小写折叠）也不是当前前台窗口；或目标识别不出来 | **逐应用同意**（默认 `off`，保持既有行为）。只读不受限——把读也拦下来会把白名单变成读的嘴套 | 由所有者把精确 exe 名加进 `appConsentAllow`，或把该窗切到前台。**识别不到 exe 一律拒绝**：「查不了」不得读成「允许」 | **REAL** — `test/plugin-test.mjs` |

## 已退役

| 码 | 状态 | 说明 |
|---|---|---|
| `stale_ref` | **0.25.0 退役，不再发出** | 拆成 `stale_snapshot`（帧代际）与 `stale_screenshot`（截图保留/缺 shotId）。保留这一行只为让还带着旧码的提示词能找到去向；两个后继各自带可执行用例 |

## 三个诚实的缺口（写在文档里，而不是留白）

1. **`elevated_target` 已接线（2026-11-20，task_52 的识别半边）。** 检测是只读的 token 比较
   （`OpenProcess(QUERY_LIMITED)` → `TokenIntegrityLevel` → 最后一个子授权 RID），读不到一律按
   未知→不拒绝——猜「已提权」会把每个句柄读取失败的窗口都拒掉，那是反向的错检测。
   接线过程中被实测抓出三个「静默恒 false」缺陷：size-probe 的返回值语义（文档规定该调用**必然
   返回 FALSE**）、`GetLengthSid` 在本机返回 TRUE+len=0、SID 头未校验就索引。三者都让检查「看起来
   在工作」而实际全部 unknown——这正是「错的检测比没有更糟」的具体形态。
   **仍缺的**：`restore_failed` 兜底路径（提权窗 + 抬前台被 OS 拒绝的端到端）需要提权窗口在跑
   battery 时在场；本轮 Task Manager 在场时测到了识别与拒绝，恢复兜底未触发。
2. **`action_failed` / `restore_failed` 没有实测样例。** 表中标 NOT-COVERED，不写「已支持」。
3. **`terminal_no_door` 的措辞已在 2026-11-23 依据实测修正**：不再是「不暴露子 HWND」，而是
   「有 3 个子 HWND 但无一可写」（findings §B 只读枚举）。该码保留的价值是**诊断 + 指出下一步**
   （`takeover:true` + `keyInput:'inject'`），不是死路；终端的**可写不可读**限制写在
   `docs/takeover.md`。
4. **`uia_probe_failed` 的可执行用例只有判定层一条**（schema 里 `click-uia-probe-failed`，decision 模式）。
   引擎级用例需要「探针必然抛异常」的稳定构造，本轮拿到了**真样本**但没固化成可复跑用例：构造是
   「引擎调用开始后 N ms，由一个原生 OS 线程向靶窗投递 WM_CLOSE」（销毁落在 `IsWindow` 与
   `FromHandle` 之间的窗口里）；2026-11-21 扫描 40ms 一档即命中（reason 带 `[uia: …FromHandle…
   无法识别的错误…]`）。它是竞态：延迟档位选错就落到 `no_hwnd`（先销毁）或 `unreachable`
   （后销毁），而「只销毁控件不销毁窗体」和「泵挂死」两个变体都会被逐元素的内部 catch 吞掉、
   读成 `uia_tree_empty` 而不是抛错——所以做成 schema 可执行用例需要一个能精确中断跨进程 COM
   的靶窗，留给后续轮次。

## 与工具 schema 的关系

- `src/schema/tools.json` 的 `refusals` 数组是机器可读形态；每个动作型工具（`wpm_click` / `wpm_type` /
  `wpm_focus`）列出它可能返回的码，并带**可执行**的拒绝路径用例。
- R3 新增三码（`takeover_unavailable` / `keyinject_unavailable` / `takeover_aborted`）**同批**写进代码、
  schema 与本表，由 `scripts/check-refusals.mjs` 三方对齐检查；`takeover_aborted` 是运行时结果，
  其 schema 用例声明为 uncovered 并附理由（`tools.json` 的 `uncoveredReason`）。
- `wpm_windows` / `wpm_status` 是只读查询，**不产生拒绝码**。与其编造一条假分支，不如在 schema 里写
  `noRefusalReason` 并让门禁检查它非空。
- `test/schema-test.mjs` 校验：码集合三方一致、用例参数能通过该工具的 inputSchema、每个动作型工具至少一条用例。
