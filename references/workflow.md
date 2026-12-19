# 本地 CDP 工作流（browser-run.mjs）— 仅淘宝/天猫专用

> 使用边界：本调试 Edge + CDP 工作流**只用于淘宝/天猫专用任务**（如 `taobao-cart`、`taobao-cart-delete`）。其他网页查询/打开网页一律使用用户原本的 Edge（窗口通道 `windows` + `openUrl` 等，不启动调试 profile）；其他网站以后如有需要另做独立站点适配器。

目标：一个脚本在本地把淘宝任务跑完，模型只读最终 JSON，不在每一步读截图；账号安全优先，遇登录/滑块/验证码立即停止。

## 运行

```powershell
$root = "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\win-do"
node "$root\bin\browser-run.mjs" "$root\workflows\taobao-cart.mjs" --launch --port 9222 `
  --arg keyword 打印机 --arg min 500 --arg max 1000 --arg count 5 --arg mode search
```

- `--launch`：9222 端口没有调试 Edge 时，自动用用户真实调试 profile `D:\edge-debug`（桌面「逆向网页-Edge调试模式」快捷方式；`WIN_DO_EDGE_PROFILE` 可覆盖；该目录不存在才退回 `%TEMP%\edge-debug-profile`）启动并**常驻复用**，不抢前台；后续任务直接复用同一个调试 Edge 窗口，不反复开关导致“浏览器闪退”。启动时记录用户原前台窗口并在就绪后恢复焦点。任务结束只停脚本/高光、**不要擅自关掉用户正在用的调试 Edge 窗口**（用户要求关闭时才运行 `node browser-run.mjs --stop-browser --port 9222`）。
- **常驻任务标签页**：任务用 `await browser.taskPage('taobao')` 复用同一个窗口里的任务标签页（id 存在 `%LOCALAPPDATA%\win-do\task-tabs.json`）；**不要任务结束 `page.close()`**，不要每次 `newPage()` 新开页；只有 `taskPage` 找不到旧标签时才创建一次，必要时的新标签通过 `Target.createTarget({newWindow:false})` 开在当前 Edge 窗口内，不另开窗口。
- **焦点高光**：高光绑定 Edge 顶层窗口而不是标签页。任务页 attach 时解析所在 hwnd，只有 hwnd 变化才调用 `wscall.exe {"action":"highlight","hwnd":...}` 切换边框/预览；同一窗口内复用或切换标签不重复调用，不会引起预览闪烁。任务期间每 6s 心跳保持高光/预览（超过桥 20s 空闲也不会灭）；任务结束/异常清除本次高光并停掉自己拉起的桥；调试 Edge 常驻但高光只在操作期间亮。需要安静运行可加 `--no-highlight`。
- 端口已有调试 Edge 时直接连接，不新开 profile；`newPage()` 创建的临时页由 `closeCreated()` 收尾，`taskPage()` 的常驻任务页不在 `closeCreated()` 中、不随单次任务关闭。
- 调试 profile 已验证保留淘宝登录态；不要删除或新建其它 profile。
- 标准输出最后一行是单行 JSON：`{"ok":true,"result":{...},"logs":[...]}`；进度日志走 stderr 并收集到 `logs`。

## 任务模块写法

```js
// my-task.mjs
export default async function(ctx) {
  const { browser, sleep, args, log } = ctx;
  // 复用同窗口常驻任务页；不要 page.close()
  const page = await browser.taskPage('taobao');
  await page.goto('https://s.taobao.com/search?q=' + encodeURIComponent(args.keyword), 25000);
  await page.waitFor(() => document.querySelectorAll('a[href*="item.taobao.com"]').length > 0, 8000);
  const items = await page.eval(() => Array.from(document.querySelectorAll('a[href*="item.taobao.com"]')).slice(0, 20)
    .map(a => ({ title: (a.innerText || '').trim().slice(0, 80), href: a.href })));
  return { count: items.length, items };
}
```

## Page API

| 方法 | 说明 |
|---|---|
| `goto(url, timeoutMs=20000)` | 导航并等 load + readyState complete |
| `waitFor(fnOrExpr, timeoutMs=10000, interval=100)` | 轮询 JS 条件，真值返回，超时返回 null |
| `eval(fnOrExpr, ...args)` | `Runtime.evaluate`，函数会被序列化后在页面执行，支持 await Promise |
| `text(selector='body')` | 返回元素 innerText |
| `rect(expr)` | 把元素滚到视口中心并返回中心坐标；`expr` 是返回 DOM 元素的 JS 表达式 |
| `click(expr)` | 按 `expr` 找到元素并用 CDP `Input.dispatchMouseEvent` 做真实鼠标点击（不移动系统鼠标） |
| `clickSel(selector)` | CSS 选择器点击 |
| `clickText(text, selector='button,a,span,div')` | 精确匹配可见/存在文本后点击；找不到返回 false |
| `type(selector, text, enter=false)` | 聚焦输入框、替换值并用 `Input.insertText` 输入；可选回车 |
| `screenshot(path)` | 仅最终确认/异常兜底时用；不要每步调用、不要每次读图；落盘的临时截图在识别/确认完成后立即删除 |
| `close()` | 仅临时页用；**常驻任务页不要调用 `close()`** |

`ctx.browser` 还有 `taskPage(key)`（常驻任务页，跨运行复用）、`listPages()`、`findPage(urlPart)`、`newPage(url)`（同窗口新标签，临时页由 `closeCreated()` 清理）、`newWindow(url)`（仅多窗口测试，任务页不要用）；`ctx.args` 接收 `--arg key value`；`ctx.sleep(ms)`。

## 约束

- **淘宝任务固定复用同一窗口的常驻任务标签页**：不在任务/商品之间反复 `newPage` / `page.close`；不得调用 `newWindow` 另开窗口，也不关用户原有标签。
- **节奏像人**：搜索后和每件商品之间保留自然停顿（约 2.5–4.5 秒），页面加载完不要立刻连点；命中登录跳转/验证码立刻停，不新开页重试。
- **不要在循环里读截图/让模型决策**：价格、标题、按钮状态都用 DOM/页面文本在脚本里判断。
- 脚本一次只返回摘要（数量、标题、价格、成功/失败、耗时），中间结果不要打印大段 HTML。
- 页面强风控/验证码/必须用户操作时：脚本返回 `needUser` 并保留页面，模型再向用户请求接管；不要偷偷切回截图循环硬点。
- 只有非网页桌面应用、必须操作用户原 Edge 窗口、或纯 Canvas/强风控页面脚本不可用时，才退回 `wscall.exe` 窗口通道。