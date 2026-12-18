# 拒码 → 下一步（agent 视角）

**拒绝是本产品的正常返回，不是异常。** 读码，改设置或改事实；**原样重试几乎总是错的**。
权威词典（含代码位置、实测状态、逐码长解释）在包内 `docs/refusals.md`；本页只给「看到这个码该干什么」。

## 一行速查

| 码 | 一句话 | 下一步 | 重试有用吗 |
|---|---|---|---|
| `restore_failed` | **动作已执行**，只是 OS 拒绝把前台还回去 | 读回验证；上报“焦点没还回去” | ❌ 重试=二次动作 |
| `no_hwnd` | 缺 hwnd / hwnd 不是活窗口 | `windows` 取 hwnd | 换参数后 |
| `stale_ref` | snapId/shotId 过期，或 `space:"image"` 缺 shotId | 重新 `snapshot`/`screenshot` | ❌ 先刷新引用 |
| `paused` | 所有者按了总开关 | 停手；让所有者打开 `enabled` | ❌ |
| `policy_denied` | 该 action 的最低档高于 `policy` 天花板 | **改设置**：readonly < quiet < balanced < full | ❌ |
| `takeover_unavailable` | 要接管但 `takeoverAllowed` 关 / HUD 没起 | 开 `takeoverAllowed`，或去掉 `takeover:true` 走静默档 | ❌ |
| `user_active` | 主人正在用电脑（`policyIdleMs` 内） | 等空闲；或 `status` 看 `lastHumanInputAgeMs`；必要时 `forceUserActive:true` | ✅ 等完再发 |
| `app_launch_denied` | `launch` 未授权 | 所有者把**精确**名字/路径加入 `appLaunchAllow`（无通配符） | ❌ |
| `elevated_target` | 目标完整性级别更高（管理员窗） | 让所有者用非提权方式重开 | ❌ 不要提权重试 |
| `unreachable` | 树活着，但那个点/名字上没有可用 pattern | 换坐标、换元素名、换目标 | 换目标后 |
| `uia_tree_empty` | 目标树里一个内容元素都没有（应用没开无障碍） | 换目标；Chromium 需 `--force-renderer-accessibility` 重启 | ❌ 等不出来 |
| `ambiguous_target` | 给的名字对应**多个**控件（同名双按钮等） | 换 `automationId`、改坐标、或收窄名字 | 换标识后 |
| `uia_probe_failed` | 探针本身抛异常（元素中途销毁等） | 读 reason 里 `[uia: …]` 原文再判断 | ❌ |
| `terminal_no_door` | 终端文字面三子窗无一可写（实测注入也不生效） | **换目标**（浏览器地址栏/编辑框） | ❌ |
| `invalid_argument` | 数值越界或该整数处给了小数（**不取整不夹取**） | 按声明区间重发 | 改值后 |
| `needs_facts` | 调用方没给该目标的实测事实 | 先测量（引擎自身恒测，正常不会出现） | ❌ |
| `keyinject_unavailable` | 键盘注入会打到别的窗口 / 未授权 | 先把目标切前台，或用 `focus`，或去掉 `keyInput` | 换前置条件后 |
| `takeover_aborted` | **人**或宿主中止了接管（不是故障） | 读 `injectedChars` 判断写到哪；要续做就重新发起（不会断点续写） | ✅ 重新发起 |
| `action_failed` | 决定说能做、通道调用炸了（兜底码） | 上报异常原文；同一目标别自动重试第二次 | ❌ |
| `worker_wedged` | worker 重启预算耗尽 | 停手，读日志 | ❌ |
| `engine_busy` | 串行 worker 忙，排队超时（什么都没执行） | 等一下再发 | ✅ |

## 本机实测到的三个“看着像失败、其实是成功”的情况

1. `restore_failed`（click / focus / type）：动作已经落到应用上，只有焦点回还没成。用 `snapshot` 读应用自己的值确认。
2. `launch` 返回 `action_failed: … 找不到属性"FileName"`：进程其实已起，`windows` 能看到新窗口。别重复 launch。
3. `preview` 对计算器恒拒 `unreachable`：同一坐标 `click` 成功——是 preview 的落点归属判定在本机不过关，不是坐标错。

## 判定“我到底改了应用没有”

| 证据 | 强弱 | 怎么拿 |
|---|---|---|
| `effect=readback-verified` | 强（字段值被读回并与预测比对） | `type`、`window*`、`clipboard write` |
| `effect=reported-by-pattern` / `reported-by-send` | 弱（通道说调用返回了） | `click`、`type` 的消息门 |
| **应用自己的字段**（如 `[CalculatorResults]` 的 `Display is …`） | 最强 | 动作后补一次 `snapshot` |

只有第 3 行能支撑「它真的算出来了」。永远补那一次读回。
