# 配方：淘宝搜索 → 价格筛选 → 批量加购（淘宝专用 CDP 工作流）

- id: `taobao-edge-cart`
- 适用范围：**仅淘宝/天猫**。其他网站或其他桌面软件不要套用本配方；其他场景走通用执行层，以后若其他站点也出现类似反机器交互再单独做该站点的适配器。
- 原则：整件事一次本地 CDP 脚本跑完，不读截图、不让模型逐步决策。**账号安全优先**：单次搜索、不连续换词/翻页、操作有节奏；遇到登录页、滑块、验证码或“访问过于频繁”立即停止，不硬闯。

## 直接运行

```powershell
$root = "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\win-do"
node "$root\bin\browser-run.mjs" "$root\workflows\taobao-cart.mjs" --launch --port 9222 `
  --arg keyword 水晶摆件 --arg min 50 --arg max 100 --arg count 5 --arg mode search
```

- 先 `mode=search` 只选品核对；要真正加购改成 `--arg mode add`；加 `--arg dry 1` 可干跑详情选规格/价格复核但不点加购。
- 关键词含空格要整体加引号：`--arg keyword '水晶摆件 桌面'`。
- **调试 Edge 默认常驻复用，不要加 `--close-browser`**（否则每次任务结束窗口关闭，看起来像浏览器闪退）。`--launch` 固定用桌面「逆向网页-Edge调试模式」快捷方式的真实 profile `D:\edge-debug`（登录态、书签都在；`WIN_DO_EDGE_PROFILE` 可覆盖），不要用 `%TEMP%\edge-debug-profile`；任务结束也不要擅自 `--stop-browser` 关掉用户正在用的调试窗口。淘宝工作流共用同一个窗口里的常驻任务标签页（`browser.taskPage('taobao')`），不按任务/商品反复开页关页。
- 输出 `{ok, result:{candidates/results, elapsedMs, timing}}`；`stopped` 非空表示安全停机原因。

## 安全与稳定策略

- 只加载 **1 次**淘宝搜索页，本地按区间过滤；不再循环关键词/翻页。候选不足时，从首个详情页的推荐区自动补充（一次滚动），不再刷搜索接口。
- 详情页识别：（1）文字“加入购物车”按钮；（2）新版纯图标加购按钮 `.icon-taobaojiarugouwuche-xianxing`；多规格（颜色+尺码）按规格分组，**每组点选首个可用项**（`[class*="valueItem--"]` 且非 disabled），再复核价格。
- 价格解析：先压缩空白，再用 `[¥￥]([\d,]+(?:\.\d{1,2})?)`，避免 `71.12` 与后面人数粘成 `71.12100`。
- 页面加载/等待用 `waitFor` 事件检测；详情页稳定约 0.7–1.1 秒，SKU 选择后约 0.65–1 秒；**每件商品之间停约 2.5–4.2 秒**，不连续秒跳，整套任务按人的节奏跑（宁可慢几秒）。
- 任务结束**不关任务标签页**；不反复 `newPage` / `closeCreated`，避免页面开关和高光重复刷新；确需新标签时只开在当前 Edge 窗口内。
- 任何页面出现 `login|sec|captcha` 域名或“安全验证/滑块/人机验证/验证码/访问过于频繁”字样立即停止并返回原因，不重试、不新开标签页探测、不绕过。

## 实测

- 2026-12-17 淘宝 10 件 50–100 元桌面摆件加购成功；旧版流程因反复搜索/翻页触发人机识别，新版改为单次搜索 + 推荐流补候选 + 放慢逐件加购。
- 旧窗口视觉循环：每件多 35–45s 模型看图回合，10 件曾接近 15 分钟；CDP 本地脚本热路径不读截图。