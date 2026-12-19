# 配方：淘宝购物车删除前 N 项（本机 Edge 调试 profile，本地 CDP 闭环）

- id: `taobao-cart-delete`
- 适用：默认删除淘宝购物车最前面 N 项商品（按下单列表顺序，不下单、不碰第 N 项之后）。
- 2026-12-17 实测：删除前 10 项（打印机 + 项链 + 洗牙器），9 项批量约 12.2s，购物车计数 43→33；高光/预览自动显示并清理。（该数据来自旧节奏；现改为共用常驻任务标签页，删除间隔约 0.8–1.4 秒，不再连续秒点。）

## 直接运行

```powershell
$root = "$env:LOCALAPPDATA\Doubao\User Data\Default\.doubao\agent_mode\workspace\.user_skills\win-do"
node "$root\bin\browser-run.mjs" "$root\workflows\taobao-cart-delete.mjs" --launch --port 9222 --arg count 10
```

- 复用用户真实调试 profile `D:\edge-debug`（桌面「逆向网页-Edge调试模式」快捷方式，登录态/书签都在；`WIN_DO_EDGE_PROFILE` 可覆盖）；调试 Edge 任务间常驻复用，不要擅自 `--stop-browser` 关掉用户正在用的调试窗口。
- 与加购工作流共用同一个常驻任务标签页（`browser.taskPage('taobao')`），不按任务/商品反复开页关页；任务结束不 `page.close()`，避免页面开关和高光重复刷新。
- `--arg count N` 控制删除当前列表前 N 项；脚本每轮重新读取当前第一项，所以删完一项后面自动补位。
- 返回 `{deletedCount, deleted[], remainingRendered, cartBadge, nextFirst, elapsedMs}`。

## 页面结构 / 注意

- 商品行：`.trade-cart-item-info`；行内操作项 `[class*="cartOperationItem--"]` 中取文本严格等于 `删除` 的那个（另一个是 `移入收藏`）。
- 点击删除后弹出 Ant Modal `.ant-modal`（文案 `删除宝贝 确认要删除宝贝吗？`），里面 `button` 文本 `取消` / `删除`，点主按钮 `删除`。
- **模态框有缩放动画**：`waitFor` 看到弹窗后要等约 450ms 再点确认按钮，否则坐标还在移动，点击会落空（首次实测卡在这里）。
- 删除成功后 `.trade-cart-item-info` 数量减 1；等计数下降后再下一个。
- 头部 `购物车 N` 计数可能延迟更新；脚本末尾重新加载页面再读 `cartBadge` 与剩余第一项确认。
- 如果中途失败：脚本会报 `partial X/N` 与已删标题，按剩余数量重跑即可，不要重复传原始 N。