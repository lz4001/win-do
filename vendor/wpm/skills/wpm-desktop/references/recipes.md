# 配方（可直接抄）

每条都标注了本机验证状态：**✅ = 2026-11-30 在真机桌面跑通**，**○ = 文档说法，本机未实测**。

---

## R1 ✅ 在计算器里算一次 999 × 7（整条链路：screenshot → snapshot → image 空间点击 → 读回）

本机实测结果：`Display is 6,993`，7 次点击全部 `channel=uia tier=quiet`，`latencyMs≈455–780`。

```text
1. wpm {action:"windows"}                      → 找 "Calculator" 那一行，拿 hwnd（本机 461282）
2. wpm {action:"screenshot", hwnd, maxWidth:900}
      → screenRect=47,32,512,820  imageSize=465x788  scale=1  identity=true  shotId=shot-...
3. wpm {action:"snapshot", hwnd, maxElements:120}
      → element 表；按 automationId 找：clearButton / num9Button / multiplyButton /
        num7Button / equalButton / CalculatorResults
4. 对每个要点的按钮取中心（客户区像素，= 图像像素，因为 identity=true）：
      x = round((rect.left + rect.right)/2), y = round((rect.top + rect.bottom)/2)
5. 逐个点击：
      wpm {action:"click", hwnd, x, y, space:"image", shotId, label:<该元素 label>, snapId}
      顺序：C → 9 → 9 → 9 → × → 7 → =
6. wpm {action:"snapshot", hwnd}
      → 找 [CalculatorResults]，它的 name 就是 "Display is 6,993"
```

注意：
- `space:"image"` 时 `x,y` 是**图像/客户区**像素；不传 `space` 则是屏幕像素（要自己加 `screenRect.left/top`）。两种都实测可用。
- `label` + `snapId` 只是校验；漏了它们点也照落，但点错就没人拦。
- 计算器是本地化界面（`"最小化 Calculator"`），**认 automationId，不要认 name**。

---

## R2 ✅ 只要“点在哪儿”的评审，不做点击

`preview` 的语义是「画个标记并把落点下的元素报成文本」，用得对能省一次误点。

- 本机实测：对 Calculator **恒拒 `unreachable`**（同一个坐标 `click` 却成功）。
- 所以在本机 **不要用 preview 当前置检查**：改用 `snapshot` 的 rect 算中心点，或直接 `click` + 读回。
- 换成原生 Win32 目标时可以再试一次 preview（那是它文档里的正常场景）。

---

## R3 ✅ 窗口移动/改尺寸/置顶（`window`，全部 `effect=readback-verified`）

```text
wpm {action:"window", hwnd, op:"move",    x:600, y:300}       → rect=600,300,2136,1101 verified=true
wpm {action:"window", hwnd, op:"resize",  width:700, height:500} → size=700x500 verified=true（可能被 clamp）
wpm {action:"window", hwnd, op:"topmost"}                     → topmost=true exStyle=0x118 activated=no
wpm {action:"window", hwnd, op:"minimize"|"restore"}          → IsIconic 读回
```

`verified` 是**窗口自报**（IsIconic / rect / WS_EX_TOPMOST），不是 syscall 返回值——这是本工具里最强的一档证据。
`activated=no` 说明置顶不等于抢前台；要把窗口切到前台请用 `focus` 或在系统里点一下。

---

## R4 ✅ 剪贴板：只报长度，永不出内容

```text
wpm {action:"clipboard", op:"read"}   → "clipboard ok: text chars=50788  effect=readback-verified"
wpm {action:"clipboard", op:"write", text:"…"}  → 报写入了多少字符，不回显内容
```

要拿到内容就写到你能读的地方（`op:"write"` 到文件 / 或让应用自己显示）。审计日志只记 op/format/长度。

---

## R5 ✅ 往输入框写字（`type`）——两扇门，都要看 readback

```text
wpm {action:"type", hwnd, text:"…", elementName:"<控件的 UIA Name>"}   # 消息门 / UIA Value
wpm {action:"type", hwnd, text:"…", label:<snapshot 编号>, snapId}     # 标签门
wpm {action:"type", hwnd, text:"…", replace:true}                      # 整段替换而非插入
```

- 本机 Notepad 实测：`label` 门走 `channel=uia detail=uia=value`，`elementName` 门走 `channel=message detail=msg=char|11`，两条都 `ok`。
- **验证读的是结果里的 `readback=` 字段**（引擎把控件现值读回来跟预测文本比），不是重新 snapshot——记事本这类控件的正文不在 UIA `name` 里，snapshot 看不到。
- `elementName` 要的是控件 **UIA Name**（本机是中文「文本编辑器」），**不是** snapshot 的编号；编号用 `label`。
- 文本控件的正文若只能通过消息门写、而该控件从未获得焦点，`WM_CHAR` 会静默无效——这就是 0.6.0 加 `readback` 的原因，别绕过它。

---

## R6 ○ 启动白名单程序（`launch`）

```text
前置：设置里 appLaunchAllowed = true，appLaunchAllow 里放**精确**名字或绝对路径
      （"notepad.exe" 或 "C:/Windows/System32/notepad.exe"；无通配符、无前缀匹配、空名单=什么都不许）
      policy 必须是 "full"（launch 声明 requiresTier=takeover）——否则 policy_denied
wpm {action:"launch", target:"notepad.exe", waitMs:3000}
```

⚠ 本机实测（2026-11-30）：两个闸都正确放行后，引擎返回
`action_failed: start failed: 在此对象上找不到属性"FileName"`，而进程**其实已经起来了**（随后 `windows` 能看到记事本窗）。
这是 PowerShell 5.1 侧启动分支的已知缺陷，不是你的参数错。判断标准：先 `windows` 看进程在不在，别重复 `launch`。

---

## R7 ○ 给控件焦点（`focus`）

```text
wpm {action:"focus", hwnd, label:<编号>, snapId}     # 或 elementName:"<UIA Name>"
```

本机实测：对 Calculator 的元素返回 `restore_failed`——**焦点移动发生了**，只是 OS 拒绝把前台还回去。
读后续 `status` 的 `focusedControl` 判断落点，不要当失败重试。

---

## R8 ✅ 取证：把窗口拍成 PNG

```text
wpm {action:"screenshot", hwnd, maxWidth:900}   → file=C:\Users\<你>\AppData\Local\wpm\shots\shot-*.png
                                                  shotId / screenRect / imageSize / scale / captureBackend=bitblt
wpm {action:"screenshot", hwnd, fullScreen:true} → 整屏
```

- `shotsKeep`（默认 10）会删旧图；被删的 `shotId` 再用会 `stale_ref`，不要长期保存 id。
- `scale=1 identity=true` 表示没重采样；`maxWidth` 触发缩放时 `scale≠1`，此时图像像素 ≠ 屏幕像素，**只走 `space:"image"`**。
- 想要 1:1 像素就传 `maxWidth:0`（默认不缩放）。

---

## R9 ✅ 判断“能不能动这个窗口”

```text
wpm {action:"status"}    → foreground / foregroundPid / focusedControl / lastHumanInputAgeMs /
                            paused / overlay / restarts=0/3 / workerBusy / queueDepth
```

- `lastHumanInputAgeMs` 小于 `policyIdleMs`（默认 3000）时，**需要 takeover 档的动作会 `user_active`** 被拒——这是设计，不是 bug；等空闲，或显式 `forceUserActive:true`（会进审计）。
- `restarts=n/3` 到 3 就是 `worker_wedged`：别再重试，读日志。
