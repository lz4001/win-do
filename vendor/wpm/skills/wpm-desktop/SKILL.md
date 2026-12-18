---
name: wpm-desktop
description: Drive one Windows desktop window with the single `wpm` tool (twenty-one actions: windows, status, click, type, focus, snapshot, screenshot, preview, get, wait, launch, clipboard, window, key, scroll, hover, drag, mouse, sequence) — read the target as a numbered element table, convert screenshot pixels to screen coordinates, click/type through the cheapest door, and verify every write by reading the app's own value back. Load before any desktop-automation work.
whenToUse: The user asks you to operate a real Windows window — open an app and click through it, type into a field, screenshot what is on screen, find which window is in front, or demonstrate a calculation in Calculator.
---

# wpm-desktop

宿主已注册**一个**工具 `wpm`（二十一个 action），随插件 `dsh-windows-parallel-mcp` 分发。本 skill 是它的操作手册：**流程、坐标契约、代价、坑**。参数与返回值的权威定义在工具 description 里，这里不重复抄。

## 0. 三秒判断：该不该用我

| 你想做的 | 用什么 |
|---|---|
| 操作真实 Windows 窗口（计算器、记事本、资源管理器、任何 Win32/UIA 应用） | **本 skill + `wpm`** |
| 操作网页、需要登录态的页面 | 不是这里 → `bcdp-browser` / `ego-browser` |
| 只是算 999×7 | 直接算，不要开计算器（除非用户明确要看桌面上的过程） |

## 1. 一次循环（照做，别即兴）

```
1) wpm {action:"status"}                        # 谁在前台？paused？overlay？
2) wpm {action:"windows"}                       # 拿到 hwnd（必须自己指定，没有"前台窗口"默认值）
3) wpm {action:"snapshot", hwnd:"<hwnd>"}       # 编号元素表：label / 控件类型 / 名字 / rect / patterns
4) wpm {action:"screenshot", hwnd:"<hwnd>"}     # screenRect + imageSize + scale + shotId（坐标映射的唯一来源）
5) wpm {action:"click", hwnd, x, y, space?, ...}# 或 type / focus；label+snapId 只做一致性校验
6) wpm {action:"snapshot", hwnd}                # 读回验证：应用自己的值变了没有
```

**第 6 步不是可选的。**`click` 返回的 `effect=reported-by-pattern` 只说明“通道说调用返回了”，不说明应用状态变了。验证永远读应用自己的字段（计算器是 `[CalculatorResults]` 的 `Display is …`）。

## 2. 坐标契约（最容易错的一处，三种矩形不是一个坐标系）

| 来源 | 坐标系 | 例 |
|---|---|---|
| `windows` 的 `rect=` | **屏幕**物理像素（整个窗口含边框） | `461282 Calculator [ApplicationFrameWindow] pid=3164 rect=40,32,519,827` |
| `snapshot` 的 `rect=` | **客户区**相对像素（`frameInset` 就是客户区偏移） | `6 Text "Display is 6,993" [CalculatorResults] rect=48,149,511,266` |
| `screenshot` 的 `screenRect` | **屏幕**：客户区左上角在屏幕上的位置 | `screenRect=47,32,512,820 imageSize=465x788 scale=1 identity=true` |

两条合法路径，选一条，**不要自己乘 scale**：

- **屏幕空间**（默认）：`screenX = screenRect.left + round(imageX / scale)`；`x,y` 直接传屏幕像素。
- **图像空间**（更省心）：传 `space:"image"` + `shotId`，`x,y` 用图/客户区像素，**引擎自己换算**。

实测（本机 2026-11-30，Calculator 客户区 465×788，scale=1 identity=true）：
元素中心客户区 `(337,360)` + `screenRect.left/top=(47,32)` → 屏幕 `(384,392)`，两种传法点击落点一致。

判定细节：
- `identity=true` 才能把图当 1:1 用；它为 false 说明图被重采样过（`scale≠1`），此时**只走 image 空间**。
- `space:"image"` 缺 `shotId` 会被 `stale_ref` 拒——这是故意的，图像像素离开那次截图就没有意义。
- `frameInset`/`outsideFrame>0` 说明有元素落在客户区外（标题栏按钮），点它们要按屏幕坐标算。

## 3. `click` 的两个硬规矩

1. **`x` 和 `y` 永远必填**，即使你给了 `label`。少了直接 `no_hwnd: action=click requires 'x'`。
2. `label` + `snapId` 是**校验**不是寻址：它让引擎在“坐标指到的元素 ≠ 你报的 label”时拒掉，避免点错目标。给上，成本为零。

`snapId` 是每次 `snapshot` 的句柄；跨进程/跨快照复用会 `stale_ref`。同一个 worker 里连点多个元素，用**同一份** snapshot 的 `snapId` 即可。

## 4. 四档打扰梯度（选能达到目的的最安静一档）

0.25.0 起轴换成官方编号：**1 最吵 … 4 不打扰**。每个动作声明两件事——`level`（它通常达到的档次）和
`worstLevel`（它最坏能落到哪档）；`policy` 设的是「允许的最吵一档」，**按 worstLevel 卡**（fail-closed），
结果里回报的是**实际**用掉的 `level` 和那次走的门 `door`。

| 档 | 代价 | 动作 | 门 |
|---|---|---|---|
| **L4 不打扰** | 零焦点、零光标 | 只读（windows/status/snapshot/screenshot/preview）、消息门 click/type、后台 scroll/hover、clipboard | 窗口消息 / UIA 读 / BitBlt |
| **L3 后台还原** | 改变你看到的东西，但不抢焦点、不动光标 | window 的 minimize/restore/move/resize/topmost | ShowWindow / SetWindowPos |
| **L2 前台焦点** | 焦点闪现一次并自动还回（实测 flashMs≈420–460） | UIA pattern 路由的 click/type/focus/scroll 兜底 | UIA pattern |
| **L1 系统输入** | 真光标移动、真按键、鼠标注入 | click/drag 无消息门时、key 组合键、mouse 按下/抬起 | SetCursorPos + SendInput |

三件事要记住：

- **设置值没变**（`readonly|quiet|balanced|full`），含义变成「允许的最吵一档」= L4/L3/L2/L1。
- **0.25.0 的一处行为变化**：`window` 从旧 flash 档改判 L3，所以在 `quiet` 下**由拒变允**（L3 比 L2 安静）。
- L1 还有两道额外闸：`mouseInjectAllowed`（默认关）与一次性系统输入审批；在**子代理里 L1 一律拒**
  （`subagent_denied`），因为主代理拿到的是「对一个可见动作的同意」，不是给下级复制的授权。

takeover 仍默认关，且**不会静默降级**：没开就 `takeover_unavailable`。只有在 L4/L3/L2 都被拒
（终端类 `terminal_no_door`）才值得开。

首次调用的冷启动：插件本体 import ≈18ms，`apply()` ≈1ms；**第一次 action 会拉起 PowerShell sidecar，≈570ms**，之后同进程内 ≈3–35ms。所以"启动偏慢"是 sidecar 冷启动，不是插件加载；一个会话里先做一次 `status` 就能把它热起来。

首次调用的冷启动：插件本体 import ≈18ms，`apply()` ≈1ms；**第一次 action 会拉起 PowerShell sidecar，≈570ms**，之后同进程内 ≈3–35ms。所以“启动偏慢”是 sidecar 冷启动，不是插件加载；一个会话里先做一次 `status` 就能把它热起来。

## 5. 拒码：读码，改设置或改事实，**不要原样重试**

| 码 | 意思 / 下一步 |
|---|---|
| `restore_failed` | **动作已经执行了**，只是 OS 拒绝把前台还回去。读回验证，别重试（重试=二次点击） |
| `no_hwnd` | 缺参数或 hwnd 不存在 → 重跑 `windows` |
| `paused` | 设置 `enabled:false` → 打开总开关 |
| `policy_denied` | 该动作的 worstLevel 比 `policy` 允许的更吵 → 抬 `policy`，不是重试 |
| `takeover_unavailable` | `takeoverAllowed` 未开 |
| `user_active` | 用户刚在键盘前（`policyIdleMs` 内）且该动作需要 L1 → 等，或明确 `forceUserActive:true`（会记进审计） |
| `elevated_target` | 目标是管理员权限窗口，本进程降权驱动不了 |
| `app_launch_denied` | `appLaunchAllowed` 关 / 白名单无此程序（精确匹配，无通配符） |
| `terminal_no_door` | 终端类窗口只有注入通道 → `keyInput:"inject"` 且 `keyInjectAllowed:true`，且仅 takeover 档 |
| `invalid_argument` | 数值越界/非整数被拒（**不取整、不夹取**）→ 按提示给合法值 |
| `engine_busy` / `worker_wedged` | 前者等一下可重试；后者重启预算用尽，读日志别再试 |
| `stale_snapshot` | **0.25.0 拆码**：label 的 snapId 被新帧取代/不是本 worker 发的 → 重新 `snapshot`，别把编号套到新帧上 |
| `stale_screenshot` | **0.25.0 拆码**：shotId 被保留策略删了或从没发过（含 `space:"image"` 却没带 shotId）→ 重新 `screenshot`，别把图像像素当屏幕像素 |
| `window_changed` | 快照到动作之间目标挪了或换了标题 → 重新 `snapshot`；**别按旧坐标重试** |
| `window_obscured` | **只在 L1**：真光标要落的点被别的窗口压住（错误里点名 `coverHwnd`/`coverClass`）→ 把目标提到前面，或改用 `label` |
| `window_unavailable` | 你拿到它之后窗口没了（带上一代 snapId/shotId 才这么判）→ 重跑 `windows`；**同一个 hwnd 不会复活** |
| `hover_unavailable` | 落点下没有目标子窗口、UIA 也解析不出元素 → 换个落在内容上的点；hover 不动光标，换点零成本 |
| `subagent_denied` | **子代理里 L1 一律拒**，与设置无关 → 把 L1 那步放回主会话，或改走 L2/L3/L4 |
| `approval_denied` | 人拒绝了这次一次性系统输入审批，**且被闩住不会重问** → 人的决定，换门或由人重新授权 |
| `approval_unavailable` | 没人能同意（无审批缝 / 请求被取消 / MCP 下默认拒）→ 换门，或主人关掉 `requireSystemInputApproval`（审计记 `unapproved=true`） |
| `mouse_inject_unavailable` | `mouseInjectAllowed` / `policy:"full"` / `takeover:true` 三者缺一 → 补齐；**不会**降级成消息门点击 |
| `app_consent_denied` | `appConsentMode:"allowlist"` 下目标 exe 不在白名单也不是前台 → 加精确 exe 名，或把窗口切到前台 |

> `stale_ref` 已在 0.25.0 **退役**，拆成上面两个半边；旧提示词里还带着它的话，按那两个码处理。

完整表与每个码的实测说明：`references/refusals.md`。

## 6. 七个必踩的坑

1. **拿 `windows` 的 window rect 当点击坐标** → 偏一个边框量（本机 `frameInset=7,0,7,7`）。用 `screenshot.screenRect` 或 `space:"image"`。
2. **只看 `effect=reported-by-pattern` 就宣布成功** → 一定补一次 `snapshot` 读回。
3. **`restore_failed` 当成失败** → 动作其实成功了；重试会点两下。
4. **窗口最小化/无标题/工具窗口不在 `windows` 列表里** → 引擎只列可见、有标题、非最小化窗口；先 `window {op:"restore"}` 或让用户打开。
5. **`--` 参数名写错当无事发生** → 未知参数会被拒（`additionalProperties:false`），报错里点名。
6. **以为组合键/拖拽/鼠标注入随时能用** → `key`/`drag`/`mouse` 是 L1：`policy:"full"` + `takeover:true` + 一次系统输入审批，`mouse` 还要单独开 `mouseInjectAllowed`；**子代理里一律拒**。想省事就先试 L4/L3/L2 的门，别一上来用 L1。
7. **在中文/本地化系统里按英文名找控件** → `name` 是本地化的（本机 `"最小化 Calculator"`），**认 `automationId`**（`num9Button`/`equalButton`/`CalculatorResults`），它是跨语言的稳定键。

## 7. 配置面（插件形态）

DSH 设置 → 插件 → windows-parallel：

- `enabled` 总开关；`policy` = readonly|quiet|balanced(default)|full 天花板
- `takeoverAllowed` / `keyInjectAllowed`（默认都关）
- `appLaunchAllowed` + `appLaunchAllow`（精确白名单，空=什么都不许）
- `policyIdleMs`（默认 3000ms，用户在场则拒 takeover 类动作，不弹窗打扰）
- `overlay`（每次动作在落点画标记，不抢焦点）、`settleMs`、`snapshotMaxElements`

同一引擎的第二种形态是 MCP stdio server（`bin: wpm-mcp`），配置改从环境变量 `WPM_*` 读（`WPM_POLICY`/`WPM_TAKEOVER_ALLOWED`/`WPM_POLICY_IDLE_MS`…）。两者能力一致，工具名不同（本形态一个 `wpm`；MCP 形态 `wpm_windows`/`wpm_click`… 二十一个）。

## 8. 装不上的已知问题（会伪装成“插件异常”）

DSH ≥ 0.2.2 的 `@deepseek-ai/dsh-tools` 用封闭词表编译工具 schema，只认 `type/enum/const` + `description/title/default/examples/required`。本插件 0.13.0–0.15.4 的参数表带 `integer/minimum/maximum`，于是 `defineTool()` 抛

```
unsupported JSON schema: parameters.x.integer is not supported by the value schema DSL
```

插件不激活、`wpm` 工具消失、插件列表显示“异常”。修法（幂等脚本 `tmp-wpm/patch-plugin-schema.mjs`，本机已应用）：把 `integer:true` 映射成 `type:"integer"`，`minimum/maximum` 只从**注册用** schema 里去掉。

自查：`status` 能返回 `paused=false` 就说明工具活着。

## 9. 参考分片

- `references/recipes.md` —— 可直接抄的配方（计算器算一次、往输入框写文本、截图取证、启动白名单程序、clipboard、window 操作），每条标了本机是否实测。
- `references/refusals.md` —— 拒码全表 + 每个码该改的设置或事实。
