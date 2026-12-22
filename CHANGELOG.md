# Changelog

## 1.4.2 - 2026-12-22

### helper schema 全量对齐与真实输入接管
- `lib/pure.mjs` 按 `CuaProtocol.dll` 内嵌 schema 为全部 helper 动作增加独立参数构造器，禁止多余字段；修复 `paste` 缺必填字段、`click`/`hover` 的 `relative:true` 直接透传导致 helper 断连的问题；`relative` 统一按 0–999 千分比换算。
- 新增“真实接管 / 完全仿人类”两级规则：`takeover:true` / `useSystemInput:true` 映射 helper 系统输入、隐藏虚拟指针并跳过其动画；`scroll` 真实接管走 `winnative realwheel`；`sequence` / `openUrl` 继承 takeover；`tests/unit.mjs` 增至 12 条（含从 `CuaProtocol.dll` 提取 schema 校验全部构造器）。

### 运行时加固与稳定性
- `activate` 失败返回中文 `FOREGROUND_DENIED` 说明，提示先手动点目标窗口或任务栏。
- 真实接管 `click` / `drag` 增加动作前后前台校验：前后目标都不在前台且 helper 返回 `foregroundChanged:null` 时返回 `input_ineffective`，不再假报成功；其他情况附 `warning` / `verification`。
- 真实接管 / 完全仿人类模式下动作后不再归还前台（含带 `takeover:true` 的 `openUrl` / `activate` / `show` / `launch`），避免连续操作焦点被打断；普通模式保持原设计。
- 修复 `--stop` 残留：`CuaAnimator.close()` 不再因提前置空 `this.proc` 触发 `ensure()` 重拉新进程；`CuaHelper` 跟踪全部子进程，socket 断开/重启时清理旧 helper，旧进程退出不影响新连接；`--stop` 等待 helper / animator / 虚拟指针 / 预览窗 / 原生管道全部退出后再返回 `stopped:true`。
- `screenshot` 支持 `fullScreen:true` 与 `region` 同时使用（先裁剪再缩放），非法/越界 `region` 返回 `invalid_argument` 并清理临时文件。
- 文档补充 FL Studio 等自绘 UI 后台 `click` / `scroll` 不可靠的说明、独立顶层弹窗 hwnd 处理流程及 `realwheel` 用法。

## 1.4.1 - 2026-12-22

### 拖拽修复与 helper 错误透出
- 修复 `drag` 请求与 `dsh-cua-windows` 的 schema 不匹配：`lib/pure.mjs` 新增 `buildDragParams`，只发送 `appHandle/windowId/fromX/fromY/toX/toY/durationMs/steps` 及允许的可选项（`mouseButton/modifiers/snapshotId/useSystemInput`），不再透传 `relative/takeover/x/y` 等多余字段导致 helper 断开；`relative` 坐标按窗口宽高 0–999 千分比换算，`durationMs` 限制 1–5000、`steps` 限制 1–240，坐标必须为非负。
- helper 断开时读取 `dsh-cua-windows.log` 尾部最近 5 秒的异常首行并附到错误信息里，不再只报“连接已断开”。
- `references/actions.md` 补全 `drag` 参数说明；`tests/unit.mjs` 增加 `buildDragParams` 与 `findHelperFailureInLog` 用例。

## 1.4.0 - 2026-12-21

### 触发规则与操作边界
- `SKILL.md` 明确 win-do 是本机 Windows 桌面/本机 Edge 操控的唯一入口：即使命中 `computer-use-automation`/`browser-use-automation`/`omni_device_use`/gcu 等描述也不切换、不调用内置操控或原生 PiP 预览。
- 收尾纪律：识别/观察产生的临时截图（`screenshot` 落盘、CDP 截图、探针图等）用完即删；标签纪律保持最多留 1 个自己开的标签。
- 边界规则：只有用户明确说“用我的键盘操作/接管我的键鼠/直接用真键鼠”才走 L1 系统输入兜底（需 `policy=full` + 对应 `*Allowed` + 显式 `takeover:true`）；用户只说“在前台操作”仅指把目标窗口置前后继续后台消息 + 虚拟指针，不碰真实键鼠；焦点/高光/预览必须始终指向同一目标窗口。
- 隔离/虚拟桌面：用户说“自己去开个桌面/用虚拟桌面去做/开隔离桌面/后台跑别占我屏幕/别动我当前桌面”时直接走 `sandboxd.exe` 隔离桌面模式（`WinSta0\WinDoSandbox`），不再只藏在 `references/actions.md` 里。

### 虚拟指针层级修复
- `virtual-cursor.exe` 不再创建 `WS_EX_TOPMOST` 指针层：改为把指针插在目标窗口正上方（同一 z 序层），盖住目标窗口的其它软件也会盖住指针，不再出现指针浮在最上层像在点别的软件的错位观感；目标切回前台/遮挡消失后自动跟回，隐藏或 DWM cloaked（其它虚拟桌面）时隐藏。

### 启动提速与触发消歧
- `SKILL.md` 重排为「30 秒开工卡 → 触发范围 → 浏览器要点 → 核心流程 → 防踩坑」；组件说明、隔离桌面模式等长尾内容原样移入 `references/actions.md`。文件数不变，技能条目仍只有 win-do 一个。
- frontmatter `description` 补上“用我电脑…”“用浏览器打开/查…”“使用浏览器做…”等触发说法。去掉单独的 `--warm` 预热回合，直接发第一个动作（冷启动约 0.6s，暖态 0.1–0.3s）。
- `openUrl` 支持免 hwnd 选择器（`app`/`title`/`kind`，与 `windows` 共用同一套过滤规则）：多个匹配取 前台→可见→首个；无匹配返回 `window_unavailable` + 可见窗口列表；返回新增 `title`。
- 窗口过滤逻辑抽到 `lib/pure.mjs` 的 `filterWindowRows`，`windows` 与 `openUrl` 共用；`tests/unit.mjs` 增补用例，`tests/smoke.ps1` 增 `--warm` 帮助检查。
- 修复：`browser-run.mjs --launch` 的调试 profile 改为优先用用户真实调试 profile `D:\edge-debug`（桌面「逆向网页-Edge调试模式」快捷方式，`WIN_DO_EDGE_PROFILE` 可覆盖），目录不存在才退回 `%TEMP%\edge-debug-profile`；同步修正 SKILL/workflow/配方的 profile 说明，并明确不要擅自 `--stop-browser` 关掉用户正在用的调试窗口。

## 1.3.0 - 2026-12-19

### 结构与资源收尾
- `server.mjs` 拆出纯函数 `lib/pure.mjs`（快照解析/diff/hwnd 规范化）与策略单一真源 `lib/policy.mjs`（`ACTION_POLICY`/`classifyAction`/`readonlyAllowed`），行为不变。
- 新增 `tests/unit.mjs`（6 组纯函数/策略单测）并接入 `tests/smoke.ps1`。
- 日志改为 8KB/200ms 缓冲批量落盘，按 1MB 轮转 `.prev`，启动时保留上一轮为 `win-do.log.prev`，shutdown/exit 强制 flush。
- 预览窗空闲清理仅在静默超过 5s 时才同步读状态文件，活跃期零读取。
- 新增 `build.ps1`：一条命令用系统自带 csc 重编译全部 6 个原生 exe。

### 工程化优化（对外协议/参数/返回字段与触发规则不变）
- 策略判定收口为单一 `ACTION_POLICY` 表（`classifyAction` / `readonlyAllowed` 共用），删除 clipboard 冗余三元分支（readonly 行为保持：仅放行 read/get）；校验类错误统一走 `fail(code, msg)`，补齐 invalid_argument / window_unavailable / unreachable 错误码。
- 坐标空间换算 `resolvePointerSpace` 统一接入 `click`/`scroll`/`hover`/`mouseMove`/`drag`，不支持的 `space` 明确报 `invalid_argument`，不再静默按窗口坐标处理。
- 预览窗空闲关闭统一为 `cleanupIdle` 单状态机（非接管 20s / 自由态 120s / `WIN_DO_NO_IDLE` 语义不变），删除 `resetIdle` 里的第二套定时器与失效的 `PREVIEW_IDLE_MS`。
- `winnative.exe` 新增 `--serve` 常驻行协议（base64/TAB 分帧），`server.mjs` 维持单一长驻子进程替代每次冷启动（`WIN_DO_NATIVE_SERVE=0` 可禁用，管道异常自动退回一次性进程）；超时自动杀管重拉，避免队列错位。
- 韧性：winenum 管道补 `stdin error` 监听、超时清队重启；`CuaHelper.rpc` 加内部串行链防单槽 pending 被并发覆盖；`virtual-cursor.exe` 加命名互斥单实例；`preview-host.exe` 状态文件改原子写；关闭 helper/动画器/指针改为等退出事件替代固定 sleep。
- 清理死代码与冗余：删除 `CuaAnimator.point`、scroll 迁移后的 `isSystemTouch`/`onPrepare`/`fallbackPointer` 残留分支、liveframe 重复的 `getAppForRow`、`startServer` 相同分支、截图尺寸手工读 PNG 头（改复用 `img` 返回值）；`status.queue` 改为真实待处理队列深度；更新过时的文件头注释。
- 文档：修正虚拟指针“固定朝向”为实际沿运动方向倾斜转向；`SKILL.md` 收敛重复的指针说明、收尾检查改为按进程路径判定避免误伤用户自己的 DSH 进程；`actions.md` 前台归还清单去掉已后台化的 `scroll`、错误码补 `no_text`。
- `tests/smoke.ps1` 增补 winnative/winenum/virtual-cursor 存在性检查与 `browser-run.mjs`/`workflows/taobao-cart.mjs` 语法检查。

### 虚拟指针：点击反馈可视化 + 后台滚动不抢前台
- 修复 `ripples` 只创建/清理却从未绘制的问题：新增 `DrawRipples`，点击/滚动/拖拽在落点画单圈 `#339cff` 细环（半径 5→26px、260ms 淡出、低透明度）。
- 按压缩放改为清晰可辨的轻量反馈：`1.0→0.91`（response 0.18 / damping 0.72），按住 120ms 后带轻微回弹归位；按压缩放不再作用于普通 `move/hover`。
- 按下时 fog 光晕半径最多放大 12%（`FOG_PRESS_GROW`），与箭头缩小同步；真实点击仍在落点帧执行，动画延续到点击之后。
- 新增 `winnative bgscroll <hwnd> <sx> <sy> <dy> <dx>`：从目标顶层窗口向下找光标点处最深子窗口，`PostMessage` `WM_MOUSEWHEEL`/`WM_MOUSEHWHEEL`，不调用 `SetForegroundWindow`、不移动真实鼠标、不发系统输入。
- `server.mjs` 的 `scroll` 动作改走后台滚动：先让虚拟指针滑到落点播滚动光圈，再调用 `bgscroll`；`deltaLinesY` 正数=向下；实测 Edge 页面正常滚动且前台窗口保持不变（前台不是 Edge 时也不闪）。
- `SKILL.md` / `references/actions.md` 补三条规则：标签最多留 1 个、其余自己关；读网页按页脚/懒加载判断翻屏，不默认整页已读；`scroll` 不闪前台。

## 1.2.0 - 2026-12-19

### 虚拟指针视觉与交互大更新
- 完成 Codex 指针逆向落地：官方 13 节点变换树、弹簧运动/朝向、按压比例、显隐淡入淡出与锚点修正。
- 新增 0.53s 彗星式光圈拖尾：仅 `fog` 光圈进入历史队列，约 12ms 采样并沿轨迹插值，按年龄以 `scale=(1-u)^2.4` 收窄成尖尾、透明度淡出；箭头始终只画当前一份，预缓存 16 档缩放光圈并用单次 `DrawImage` 合成。
- 帧率优化：1ms 系统定时器精度、活跃循环等待 8ms→4ms、单帧残影绘制上限 40 个、复用 `ImageAttributes`；60fps 屏幕录制验证顺滑。
- 指针生命周期重做：接管窗口立即在窗口中心出现且限制在窗口内；`click`/`drag`/`hover`/`mouseMove`/`scroll` 全部驱动带拖尾/快门光圈反馈的移动动画，点击前先完成移动；后端等待时停留在最后位置；窗口移动/缩放按相对位置跟随；窗口关闭/最小化自动隐藏。
- 同步更新 `SKILL.md` 与 `references/actions.md` 的虚拟指针/窗口接管说明。

### 虚拟指针视觉层：按 Swift CursorVisual 反编译修正旋转枢轴 + 曲线移动补方向性形变/模糊拖尾
- 重新逐行核对 `sub_14014DB10`（pose 写入 CursorVisual 13 节点）：
  - artwork 支路实际为 G(scale p9) → H(rotation=p3) → I(rotation=p2)，两级旋转枢轴不同：H 绕 (58.60782,61.35552)、I 绕 (65.8,66.6)；此前 C# 把 tilt 和 baseRotation 都绕 (65.8,66.6) 旋转，已改为两级各自枢轴、正确嵌套顺序（外层 I=baseRotation，内层 H=tilt）。
  - fog/fogBlur 两个精灵在 F 下各自绕 (54,55) 做 p9 缩放、位于 artwork 支路之外，不随 tilt/baseRotation 旋转；绘制层级自底向上 blurredFog→fog→artwork 支路（blurredArt→art）。
- 对照 `sub_140281DE0`：官方曲线分支确实只写 baseRotation 与速度压扁 scaleY，不调用 `sub_140288170`（Scoot），因此长距离曲线移动没有沿运动轴的拉伸；为满足视觉拖尾，在曲线分支复用同一套 `CalcScoot` 形变（axis/tilt 走原有子弹簧、scaleX/pivot 直写、scaleY 取官方速度压扁与沿轴压扁的更小值），并把形变包络 `poseBlur` 引入模糊层权重（运动时模糊层最多 60% 交叉淡入，停后 180ms 衰减），使 blurArt/blurFog 参与运动拖尾。
- 已重编译 `bin/virtual-cursor.exe` 并用 --capture 实录验证。

### 虚拟指针：运动系统整套按 Swift helper 反编译逐项重写（路径/进度弹簧/姿态子弹簧/朝向；仍在核对）
- 按 `codex-computer-use-swift.exe` 真实函数逐项搬完运动层，删除旧 Rust 版 60Hz 关键帧采样表与 `TiltAt` 近似：
  - 状态机 `sub_1402813D0`：`distance<=196` 走直线（`motion=1, response=0.24, direction=归一化位移，<0.001 回退 (sin,cos)(clickAngle)`），否则曲线（`motion=0, 调用 sub_140286B70`）；坐标按官方内部 y-up 计算，落点再翻转回屏幕 y-down。
  - 曲线生成 `sub_140286280`：20 条候选（2 条单段全/0.65 控制柄 + 3×3×2 条两段 side/flow 曲线），`startHandle=0.41960295031576633`、`endpointHandle=0.15`、`arcSize=0.2765523188064277`、`arcFlow=0.5783555327868779`、`clickAngle=-44°`、控制柄 clamp 48..640、侧向 50..520、流向 38..440 全部按立即数/公式复刻。
  - 路径测量与选优 `sub_140285530 / sub_140286B70 / sub_140285A30 / sub_140285D50`：每段 24 次采样统计 length/angleEnergy/maxAngleChange/totalTurn/staysInBounds；屏幕虚拟边界内缩 `boundsMargin=20` 过滤（空则回退全候选）；score=`length+140*angleEnergy+180*maxAngleChange+18*totalTurn+320*excess+90*clamp((-0.08-dot(f,unit))/0.92)+45(hasArc)` 取最小（已修正：此前误写为取最大，导致选中最绕路径、速度顶满压扁）；response 按 length/energy/turn/excess 质量公式与 `springResponseScaler=0.9`（hasArc 分支额外 ×0.9）计算并 clamp 0.12..2.2。
  - 直线步进 `sub_140282140 / sub_140288170 / sub_140288070`：progress 由弹簧驱动线性插值再投影回算；scoot 形变 e=`min(1,t/0.22)*pow(1-t,0.62)`，axis/scoot pivot、tilt=`clamp(0.75dx+0.62dy,-1,1)*76*e`、scaleX=`1+0.38e`、scaleY=`1-0.18e`；scaleX/pivot 直写，axis/scaleY/tilt 走子弹簧。
  - 曲线步进 `sub_1402848A0 / sub_140281DE0 / sub_140287D50 / sub_140287C90`：三次 Bezier 采样点与切线；velocity=tangent×segmentCount×progressVelocity；最后 1% 用 `(1-clamp((p-0.99)/0.01))^3` 将切线混合回固定方向 f；baseRotation=`atan2(-ty,tx)*180/π+90-clickAngle`；scaleY 速度压扁=`1/(1+1.5*clamp(|(vx+vy)/2|/3000,0,1))`。
  - VelocityVerlet 进度弹簧：dt=1/240，直线 response=0.24/ζ=0.84，曲线 response=path.response/ζ=0.9；结束判定 `progress>=0.995 && remainingDistance<=3.157`，末帧按 `sub_140282520` 对齐（直线全归零/1，曲线落点并计算末端切线 baseRot）。
  - 四个姿态子弹簧 `sub_1400B7960` 配对：baseRotation 0.09/0.86、axis 0.07/0.82、scaleY 0.095/0.72、tilt 0.055/0.76；`dt=1/240` 积分。
- `src/virtual-cursor.cs` 已编译通过并用协议实测：短移/长曲线/点击均正常返回 `{ok:true,ms}`（短移约 200ms、长曲线约 0.7s），无异常输出。

### 虚拟指针：按 Swift helper 真代码 1:1 重写（CursorVisual 13 层 + 盒式模糊 + 方向性 scoot 拉伸）
- 完成 `codex-computer-use-swift.exe` 逆向闭环：`CursorVisual` 13 个 IVisual 的 transform 树、12 参 pose 映射、`sub_140288170` 运动形变公式、`sub_140140190` fog 径向光晕、`sub_140140630` 盒式模糊、`sub_1400BFD20/BF710/BC5A0` 可见性淡入淡出均已逐条反汇编确认。
- `src/virtual-cursor.cs` 删除自造的多帧 `TrailDot` 历史残影池、0.9s 淡出、自定高斯 σ 与固定 0.5 对称枢轴；改为官方模型：
  - 图层：126×126 逻辑画布预生成 `artwork / blurredArtwork / fog / blurredFog` 四张；模糊层=半径 7 的可分离盒式模糊（Swift `sub_140140630`，画布外透明、除数 2r+1）；fog=`sub_140140190` 公式（center 64.5/65.5、innerRadius 21、σ12、#339cff×0.5）。
  - 变换：`placement → displayScale → stretchRotation(axis) → stretchScale(scaleX,scaleY) → stretchCounterRotation(-axis) → composite → {fog/fogBlur; artworkScale→artworkTilt→artworkRotation→artwork/artworkBlur}`；stretch 枢轴 `pivotPx=58.5+18*clamp01(pivotX)`、`anchorY=67.5`，artwork 旋转绕 (65.8,66.6)。
  - 运动形变：按 `sub_140288170` 闭式公式 `e=pow(1-t,0.62)*min(1,t/0.22)`；轴角按 `sub_140288070` 归一到 (-90,90]；`scaleX=1+0.38e`、`scaleY=1-0.18e`、`tilt=clamp(0.75dx+0.62dy,-1,1)*76*e`；`pivotX` 随运动方向在 1/0 与 0.5 间按 e 混合（右侧/向下运动枢轴移到尾端/根部，拉伸方向与移动相反，形成拉长拖尾）。
  - 朝向：`baseRotation` 以官方 `scootBaseRotationResponse=0.09 / damping=0.86` 弹簧平滑追移动方向、停下回正；按压脉冲保留。
  - 可见性：显示时按官方 0.44s 做 `compositeOpacity 0→1`、`blurOpacity 1→0` 的模糊层→锐利层交叉淡入。
- 已用 `--capture` 实拍验证：出现渐显、水平/垂直移动均按移动轴拉长且拖尾朝运动反方向，箭头始终朝运动方向。

### 虚拟指针：移动残影/残光（Swift helper 分层 + scoot 变形）
- 调查确认桌面端实际走 Swift helper `codex-computer-use-swift.exe`（`WindowsCursorRenderer`/`CursorVisual`/`CursorRasterResources`/`CursorScootDeformation`）：除箭头与 fog 外还有独立 `blurredArtwork`/`blurredFog` 图层和 `blurOpacity`；移动时按 `scootAxis/scaleX/scaleY/blurRadius` 沿运动轴拉伸、垂直轴压扁产生方向性残影（Rust 版只有静态 fog+arrow，没有动态残影）。
- `src/virtual-cursor.cs`：`EnsureSprites` 保留预模糊的 `sprCursorBlur`（高斯 σ2.2）与 `sprFogBlur`（σ3.2）；残影不再铺历史轨迹长拖尾，改为按 Swift `CursorMotionConfiguration` 默认值（0x140284660 构造）实现 `CursorScootDeformation`：`scootStretchXAmount=0.38`、`scootSquashYAmount=0.18`、`scootStretchPivotX=0.5`、`scootStretchResponse=0.095`、`scootStretchDampingFraction=0.72`，blur 图层只在当前位置围绕 0.5 枢轴沿运动轴拉伸 +38%、垂直轴压扁 -18%，由弹簧驱动；残影可见度在停下后按 `SCOOT_TRAIL_MS=900ms` 线性淡出并保持最后的运动轴向，箭头移动对向平滑时间 48→32ms、停下回正时间 150→45ms。
- 箭头朝向修正：移动中不再用长曲线切线 TiltDeg（会上下左右乱指），改为按本次移动总体方向对齐：静止 tip 朝左上 225°，旋转量 = 方向角 +135°（右→指右、左→指左、下→指下、上→指上），停下平滑回正；拖尾方向由实际路径自然落在身后（与运动方向相反）。

### 虚拟指针：Codex fog 残光完全复刻（修正为模糊圆盘）
- 彻底反汇编 `codex-computer-use.exe` 0x140054000–0x140054d59 的 Direct2D 绘制管线：fog 并非箭头剪影模糊，而是先在 126×126（逻辑px，96dpi；盒原点在 59,59）透明位图上用 `#339cff`、alpha 0.5 的纯色画刷 `FillEllipse` 填充一个圆（圆心=盒原点+(6,7)，半径=28），再喂给 `CLSID_D2D1GaussianBlur`（`SetInput(0, fogBitmap)`，`STANDARD_DEVIATION=16`，默认 SOFT 边界），把 `GetOutput()` 以 LINEAR/SOURCE_OVER `DrawImage` 到光标表面，最后在同一表面 FillGeometry/DrawGeometry 画箭头（fill 0.03/0.03/0.03、stroke 白 α0.8 宽 2px）。
- `src/virtual-cursor.cs`：删除旧的「剪影 alpha 高斯模糊」`BuildGlow`，改为 `BuildFog` 1:1 实现：126×126 圆盘覆盖率（16×16 子采样）→ 可分离高斯卷积 σ=16（画布外透明）→ α×0.5；按 `anchorL + sprHotX - 59` 对齐箭头盒原点，绘制在箭头下层并随同一 motion 变换（旋转/挤压/按压）一起动。

### 虚拟指针：Codex 动态运动 1:1 移植（motion.rs）
- 从 `codex-computer-use.exe` 0x14004f4c1..0x14005264f 逆向出完整动态：短距离(<=196px)直 cubic + 长距离(>196px) 以固定对角 d=(-0.694658,0.71934) 为两端切线的三次贝塞尔（L=clamp(0.419603*d,48,640), M=clamp(0.15*d,48,640)）。
- 进度改用原版弹簧 ODE：ω=2π/T（短 T=0.24/ζ=0.84/ε=12；长 T=clamp(0.12,2.2,0.9*(0.04+0.28*x0+0.42*t1+0.38*t2+0.20*t3))、ζ=0.9/ε=0.01），60Hz 采样成 Progress/Rotation/Scale 关键帧后按时间线性插值；含 0.5px snap。
- 旋转倾斜：短路径 amp=clamp(0.75*dx+0.62*dy,-1,1)*76、包络 min(t/0.22,1)*pow(1-t,0.62)；长路径按切线方向 TiltDeg 并在最后 1% 用 w³ 渐回对角；角度 unwrap 到 [-180,180)。
- 挤压：s=1/(1+1.5*min(1,|(vx+vy)*0.5|/3000))，作为 Vector3(1,s,1) 的 Y 轴缩放，围绕 18px 设计盒中心先缩放后旋转。
- 点击触发 pressed 状态脉冲（按下缩到 0.86，~0.36s 弹回）；CSS 旧的自定义贝塞尔滑行/领结运动已替换。

### 虚拟指针：按 Codex 原生矢量/绘制参数复刻（1:1）
- 逆向 `codex-computer-use.exe` 拿到真正的光标绘制逻辑：Direct2D 矢量 13 点闭合多边形（归一化坐标），18 逻辑px 盒、画布 126 逻辑px、盒原点偏移 58.5、按 dpi/96 缩放；FillGeometry 填充 RGB(0.03,0.03,0.03) 不透明，DrawGeometry 描边白色 alpha 0.8、线宽 2×scale；fog 画笔颜色是二进制里唯一硬编码主题色 #339cff、alpha 0.5，高斯模糊半径 16 逻辑px（create cursor fog bitmap/blur effect/blur radius/get fog blur output/draw cursor fog）。
- `virtual-cursor.cs` 去掉内嵌 PNG 与自加的 CSS 双层光晕/三层拖尾/点击波纹：13 点矢量 4× 超采样光栅化（深黑填充 + 白80%描边），18px 原始尺寸 1:1 显示，热点对准设计盒原点；fog＝剪影高斯模糊 #339cff α0.5 σ16。
### 虚拟指针：放大 + 固定朝向 + Codex 同款残光
- 箭头素材放大 1.4 倍（23×24 → 32×33）；去掉移动旋转/压扁、停下轻晃，固定朝一个方向（用户要求不要转来转去）。
- 加回蓝色残光拖尾：沿运动轨迹画三层光带（宽雾光 #339cff / 中层 / 亮芯），由粗到细、透明度按 age^1.9 衰减，头部亮点，停下约 0.5 秒消散；保留双层 accent 光晕与点击波纹。
- 补充调查：Codex 桌面操控光标真正实现在 `cua_node\bin\node_modules\@oai\sky\bin\windows\codex-computer-use.exe`（Rust，src\overlay\cursor\motion.rs）：Direct2D 矢量箭头（fill+stroke）+ cursor fog blur 光晕 + Windows.UI.Composition 运动路径动画；`webview.asar` 里的 browser-agent-cursor 是应用内浏览器光标。二进制无素材可提取，故仍用提取到的箭头 PNG + 高斯光晕近似。

### 虚拟指针改回 Codex 同款光标素材 + 光晕

### 虚拟指针改回 Codex 同款光标素材 + 光晕
- 从本机安装的 Codex 包（`WindowsApps\OpenAI.Codex_*\app\resources\webview.asar` 的 `browser-agent-cursor` 组件）里提取了它实际引用的 46×48 箭头 PNG（黑底白描边），按 Codex 的 23×24 尺寸原样内嵌到 `src/virtual-cursor.cs`，热点对齐箭头尖端；同时照搬 Codex 的 CSS `drop-shadow(0 0 6px accent 90%) + drop-shadow(0 0 15px accent 48%)` 双层 accent（#339cff）光晕（高斯模糊烘焙）——Codex 的「残光」就是这圈光晕，并没有长拖尾。
- 照 Codex 组件移植了运动姿态：移动时朝速度方向旋转、按速度沿运动方向压扁（最多约 0.8），停下回正后 1.41 秒内 ±12.5° 衰减轻晃（think 抖动）；点击/拖拽波纹保留。
- 起因：用户要求读取 Codex 光标文件按它的风格做，替代上一版自绘的长拖尾。

### 虚拟指针行为重做 + 接管即亮高光/预览 + 残光拖尾
- `src/virtual-cursor.cs`：新增 `place` 操作（窗口接管时指针直接落在窗口中心作基点，无滑动）；删除 30 秒空闲自动隐藏（`wantVisible = hasPos && !forceHidden`），指针只由 `hide`/退出隐藏。新增蓝色残光拖尾：外层柔光带 + 内层亮芯 + 头部亮点，沿轨迹由粗到细、停下后约 0.55s 消散，色系同 Codex 电脑操控光标（#339cff）；覆盖层放大到 192×192（热点 80,80）容纳拖尾。
- `server.mjs`：新增接管态 `presentTarget`/`releaseTarget` + 8 秒心跳（`ACTIVE_BEAT_MS`）。凡接触目标窗口的调用（`windowCall` 全系动作、`pageText`、`focus`、`show`/`activate`/`window`、`highlight`、`preview`）立即亮高光并弹预览，不再只有坐标/写动作才亮；接管期间心跳续亮，模型思考 20 秒不再熄灭；软空闲清理仅在非接管态兜底。`liveframe` 返回 `active`；用户手动关闭正在接管的预览窗即释放接管态。
- 指针移动收窄：`windowCall` 的 `onPrepare` 只在 `click`/`drag` 时移动指针（缺 gesture 时补 click）；`hover`/`mouseMove`/`scroll`/`invoke`/`setValue` 的 `pointerMethod` 改 false，不再把指针拉来拉去。
- `src/preview-host.cs`：沙箱预览宿主 `WinDoSbxPreview` 读取 `liveframe.active`，接管态时在预览窗绘制钴蓝高光描边（隔离桌面内用户看不到动画器边框，由预览窗承担“正在操作哪项工作”的提示）。
- 起因：用户反馈指针时而乱跑、时而消失，高光亮灭时机违背直觉（打开页面时应当马上亮，并且不管操作的是浏览器、控制面板还是别的软件都要亮）。

### 前台归还重做（按「还回用户操作前的窗口」标准） + 提速
- `server.mjs`：`restoreOnlyIfOurs` → `returnFocus` + 4.2 秒延迟守卫 `armForegroundGuard`。判定「是不是我们抢的前台」从「必须是目标窗口树」放宽为「目标窗口树 / 同 pid 的兄弟窗口 / 预览窗」；归还尝试 5 次×70ms；新标签加载、刷新、浏览器自己 Activate 这类晚几百毫秒才发生的抢前台，由守卫每 130ms 盯一眼再还（守卫只认目标窗口树/预览窗）；动作执行中（`guiBusy`）守卫不插手；用户自己切走的（前台不沾边）永远不动。
- `src/winenum.cs`：`--serve` 管道新增 `idle`（`GetLastInputInfo`）与 `pid <hwnd>` 两条快命令，供归还逻辑 1ms 级查询。
- `server.mjs`：`launch` 拉起应用后若新窗口抢了前台，也还回原窗口。
- 新 action `pageText`：经 `winnative doctext`（UI Automation TextPattern）只读返回页面正文文字；验证标题/价格/列表这类文字信息不必截图走视觉识别，快且省 token。**不用键盘、不碰剪贴板、不产生选区、不动前台**（初版曾用 Ctrl+A→Ctrl+C→HOME 取消选区，发现在 Edge 里 HOME 不会取消整页选区、且按键存在落到别的窗口的风险，已整条移除）。
- 起因：一次京东加购过程中前台被抢 6~7 次（新建标签页、点购物车、刷新等时刻）没有还回来；且全程截图+视觉识别太慢。

### 预览窗位置记忆 / 焦点归还 / 多余标签页
- `src/preview-host.cs`：吸附模式与自由模式**各自记忆自己的位置**（`preview_state.txt` 扩展为 9 字段 `x y attached freeW freeH ax ay fx fy`，兼容旧 5 字段）。切回吸附不再被 `DockToTarget` 重置回目标窗口角落；自由模式拖动/缩放后的位置也会被记住；OnMove/拖动/缩放/关闭统一走 `RememberPosition()`。
- `server.mjs`：`show`/`activate` 调用前记录前台窗口，结束后调用 `restoreOnlyIfOurs` 归还前台；`restoreOnlyIfOurs` 改为验证恢复结果并对 `SetForegroundWindow` 失败重试最多 3 次（仍只在当前前台还属于目标窗口时恢复，用户自己切走的不抢回来）。
- `server.mjs` `openUrl`：当前标签是空白「新标签页」时直接复用（不再无脑 Ctrl+T）；`typeText` 失败自动 Ctrl+W 回滚刚开的空标签；finally 里再兜底归还一次前台；返回值带 `reusedTab`。
- 起因：一次京东任务里多留了两个空白“新标签页”，吸附↔自由切换后预览窗位置被重置，且操作中前台被抢走没还。

### 窗口身份判定（修 PWA 冒充浏览器）
- `src/winenum.cs`：每个窗口新增 `kind` 字段（`browser` / `pwa` / `webview` / `app`），按进程命令行判定——`--app-id=`、`--app=`、`--kiosk`、`--embedded-browser`、`--source-shortcut=` 出现即判为 `pwa`，`msedgewebview2.exe` 判为 `webview`；命令行读不到（进程正在退出/权限受限）时退回标题判据，并先归一化零宽字符。命令行按 pid 缓存，避免重复 WMI 查询。
- `server.mjs` 的 `windows`：返回值带上 `kind`；`app` 命中 edge/chrome/browser 时默认剔除 `pwa`/`webview`，被剔除的放 `skipped[]`，全部被剔除时附 `hint` 提示改用 `launch`；新增 `kind` 过滤与 `includeFakeBrowser` 开关。
- 新增配方 `recipes/edge-window-select.md`（选对真 Edge 窗口的三条判据与流程）。
- 起因：把任务栏 DeepSeek 的 PWA 窗口当成 Edge 操作（同为 `msedge.exe` 进程）。

## 1.1.0 - 2026-12-18

### 轻量化与去重
- 删除旧 `vendor/` wpm 引擎、`hud.ps1`、`call.py`、旧 `references/builtin-browser.md` 及日志/PDB 等非运行文件，技能包从约 15.7MB 降到约 8.5MB。
- 合并 `preview.ps1` 与 `sandbox-live-preview.ps1` 为单一 `src/preview-host.cs`，预编译为 `bin/preview-host.exe`，取消启动时 PowerShell + Add-Type 现场编译。
- 配方迁入技能内 `recipes/`，删除重复的淘宝配方入口；`references/actions.md` 集中存放完整 action 表。
- 重写 `SKILL.md` 与 `README.md`：收窄触发条件，明确只服务本机 Windows 应用与用户本机 Edge，专用 API 优先，不与内置浏览器/云端电脑技能重叠。

### 运行与隔离桌面
- `server.mjs`：空闲超时支持环境变量；`liveframe` 改走直接截图并丢弃并发重复帧，不再刷新空闲计时；PID 文件在监听成功后写入。
- `sandboxd.exe`：桥接复用；预览窗 PID/停止标记管理与统一清理；`finish ok` 不再打开预览，`finish incomplete` 才打开静态预览；所有预览子进程改用 ShellExecute 启动，避免父进程管道被子进程继承导致命令挂起。
- `sandbox-preview.ps1`：支持停止标记并清理自身临时文件。

### 预览窗口修复
- 自由模式支持四角等比例拖拽缩放与四边独立缩放，扩大圆角处的可命中区域，使用自绘拖拽循环避免原生非客户区尺寸限制。
- 窗口缩放、移动后悬浮菜单宽度/位置实时跟随，按钮布局同步重排，修复按钮点不到的问题。
- 修复菜单按钮鼠标捕获与响应，按下/松开状态稳定。
- 菜单显示/隐藏增加下滑淡入与上滑淡出动画；自由模式靠近窗口边缘时暂不弹出菜单，避免遮挡缩放拖拽。

### 工程
- 新增 Apache-2.0 `LICENSE`、`VERSION`、`CHANGELOG.md` 与 `tests/smoke.ps1` 冒烟脚本。