/**
 * dsh-windows-parallel-mcp 浏览器半（ModuleLoader 工厂，id 必须等于 npm 包名）。
 *
 * 设置卡内容：能力说明 + enabled 只读回显。
 * 本插件是纯 host-side 工具（提供 MCP 并行注入能力），浏览器面仅做状态展示，
 * 不读写任何配置表单。双席位：settings.section（顶层导航）+ plugins.bundle.config（详情页）。
 */
window.__ModuleLoader__.load({
  id: 'dsh-windows-parallel-mcp',
  factory: function (require) {
    var React = require('react');
    var h = React.createElement;

/* __STAR_INLINE_BEGIN__ — 手写内联 star 面板（v1→v2→v3→v4 阶梯，_tools/star-row 计划）。
 * 本仓浏览器半边是手写 JS/无 TS 构建，插不进 star-row-copy.ts，故内联等价实现
 * （沿用 dsh-preset-doctor 先例）。STAR_GEN / STAR_VERSION 由 _tools/star-row/ladder.mjs
 * 每次发版改写：v1 = 话术+★CTA+×隐藏；v2 = 一行页脚点过即收；v3 = 两行页脚「我已支持」才收
 * （冻结版见 gens/inline.star-panel.v3.js）；v4 = 三动作描边胶囊 + v4.supported 键。
 * 契约由本仓 tests/star-panel.test.* 锁定（★/💬 跳转语义、写键、旧键不迁值、10 语）。 */
;(function () {
  var REPO_URL = "https://github.com/drscrewdriver/dsh-windows-parallel-mcp";
  var STAR_NS = "win-parallel";
  var STAR_GEN = "v4"; /* ladder:gen */
  var STAR_VERSION = "0.36.0"; /* ladder:ver */
  var LANGS = ["zh", "en", "ja", "ko", "fr", "de", "it", "ru", "es", "pt"];

  // 三代共享：GitHub 单色 mark（octicon 轮廓，fill 随 currentColor）。
  var MARK = "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577" +
    " 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7" +
    " 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07" +
    " 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332" +
    " -5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0" +
    " 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552" +
    " 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0" +
    " 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015" +
    " 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12";

  var ASK = {
    zh: "觉得省事了？一颗 Star 让工具被更多人看见", en: "Finding it handy? A star helps more people discover this tool",
    ja: "便利でしたら⭐で、このツールがもっと届きます", ko: "유용했다면 ⭐ 하나로 더 많은 사용자에게 닿습니다",
    fr: "Utile ? Une étoile aide cet outil à être découvert", de: "Nützlich? Ein Stern hilft dem Tool, gesehen zu werden",
    it: "Ti è utile? Una stella aiuta questo tool a farsi scoprire", ru: "Пригодилось? Звезда поможет большему числу людей узнать о tool",
    es: "¿Te resulta útil? Una estrella ayuda a que más gente lo descubra", pt: "Achou útil? Uma estrela ajuda mais pessoas a descobrir a ferramenta",
  };
  var CTA = { zh: "留颗 Star", en: "Star", ja: "スター", ko: "스타", fr: "Star", de: "Stern", it: "Stella", ru: "Звезда", es: "Estrella", pt: "Estrela" };
  var HIDE = { zh: "不再提示", en: "Dismiss", ja: "今後表示しない", ko: "다시 보지 않기", fr: "Masquer", de: "Ausblenden", it: "Nascondi", ru: "Скрыть", es: "Ocultar", pt: "Ocultar" };
  // v2/v3 页脚问句 + 两个动作 + v3 确认。
  var FASK = { zh: "觉得好用？", en: "Finding it useful?", ja: "お役に立っていますか？", ko: "유용한가요?", fr: "Utile ?", de: "Hilfreich?", it: "Ti è utile?", ru: "Полезно?", es: "¿Te resulta útil?", pt: "Achou útil?" };
  var STAR_TXT = { zh: "去 GitHub 点个 Star", en: "Star on GitHub", ja: "GitHub でスター", ko: "GitHub 에서 스타", fr: "Une étoile sur GitHub", de: "Stern auf GitHub", it: "Stella su GitHub", ru: "Звезда на GitHub", es: "Danos una estrella", pt: "Dê uma estrela no GitHub" };
  var ISSUE_TXT = { zh: "反馈建议 / 提 issue", en: "Feedback / open an issue", ja: "ご意見・不具合報告", ko: "피드백 / 이슈 열기", fr: "Retour / ouvrir un ticket", de: "Feedback / Issue öffnen", it: "Feedback / apri una issue", ru: "Отзыв / открыть issue", es: "Sugerencias / abrir issue", pt: "Feedback / abrir uma issue" };
  var SUPPORT_TXT = { zh: "我已支持", en: "Supported, thanks", ja: "サポートしました", ko: "지원했습니다", fr: "Déjà soutenu", de: "Unterstützt, danke", it: "Ho già supportato", ru: "Уже поддержал", es: "Ya lo apoyé", pt: "Já apoiei" };

  function lang() {
    var tag = (typeof document !== "undefined" && document.documentElement.lang) || "";
    var low = tag.toLowerCase();
    for (var i = 0; i < LANGS.length; i++) if (low.indexOf(LANGS[i]) === 0) return LANGS[i];
    return "en";
  }
  function repoSlug() {
    var m = REPO_URL.match(/github\.com\/([^/]+\/[^/#?]+)/);
    return m ? m[1] : "drscrewdriver";
  }
  function issuesUrl() { return REPO_URL.replace(/\/+$/, "") + "/issues/new"; }

  var K_V1 = "dsh.star." + STAR_NS + ".dismissed";
  var K_V2 = "dsh.star." + STAR_NS + ".v2.dismissed";
  var K_V3 = "dsh.star." + STAR_NS + ".v3.supported";
  var K_V4 = "dsh.star." + STAR_NS + ".v4.supported";
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k) { try { localStorage.setItem(k, "1"); } catch (e) {} }
  function lsRm(k) { try { if (localStorage.getItem(k) !== null) localStorage.removeItem(k); } catch (e) {} }

  function inject(d, id, css) {
    if (d.getElementById(id)) return;
    var s = d.createElement("style"); s.id = id; s.textContent = css; d.head.appendChild(s);
  }
  function mark(d) {
    var svg = d.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
    var p = d.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("fill", "currentColor"); p.setAttribute("d", MARK);
    svg.appendChild(p); return svg;
  }
  function neutralLink(d) {
    var a = d.createElement("a");
    a.className = "dsh-star-row"; a.href = REPO_URL; a.target = "_blank"; a.rel = "noreferrer";
    a.dataset.starNs = STAR_NS;
    a.appendChild(mark(d));
    var sp = d.createElement("span"); sp.textContent = repoSlug(); a.appendChild(sp);
    return a;
  }
  function footItem(d, tag, text, href) {
    var el = d.createElement(tag); el.className = "dsh-star-ask";
    if (tag === "a" && href) { el.href = href; el.target = "_blank"; el.rel = "noopener noreferrer"; }
    el.textContent = text; return el;
  }
  function footBtn(d, tag, text, href) {
    var el = d.createElement(tag); el.className = "dsh-star-btn";
    if (tag === "a" && href) { el.href = href; el.target = "_blank"; el.rel = "noopener noreferrer"; }
    if (tag === "button") el.type = "button";
    el.textContent = text; return el;
  }
  function dot(d) { var x = d.createElement("span"); x.className = "dsh-star-dot"; x.textContent = "·"; return x; }

  function render(d) {
    var L = lang();
    if (STAR_GEN === "v1") {
      var ROW_S = ".dsh-star-row-s{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:inherit;opacity:.75;margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2,currentColor)}" +
        ".dsh-star-row-s:hover{opacity:1}.dsh-star-link{display:inline-flex;align-items:center;gap:6px;color:inherit;text-decoration:none}.dsh-star-link:hover{text-decoration:underline}.dsh-star-link svg{width:14px;height:14px;flex:none;display:block}" +
        ".dsh-star-row-s .dsh-star-ask{opacity:.85}.dsh-star-cta,.dsh-star-hide{font:inherit;font-size:11px;line-height:1;padding:4px 9px;border-radius:999px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer;flex:none;opacity:.7}" +
        ".dsh-star-hide{padding:4px 7px}.dsh-star-cta:hover,.dsh-star-hide:hover{opacity:1}.dsh-star-row{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:inherit;text-decoration:none;opacity:.72}.dsh-star-row:hover{opacity:1;text-decoration:underline}.dsh-star-row svg{width:14px;height:14px;flex:none}";
      inject(d, "dsh-star-row-s-style", ROW_S);
      var link = neutralLink(d); link.className = "dsh-star-link";
      if (lsGet(K_V1) === "1") { link.className = "dsh-star-row"; return link; }
      var row = d.createElement("div"); row.className = "dsh-star-row-s";
      row.appendChild(link);
      row.appendChild(footItem(d, "span", ASK[L] || ASK.en));
      var cta = d.createElement("button"); cta.type = "button"; cta.className = "dsh-star-cta"; cta.textContent = "★ " + (CTA[L] || CTA.en);
      cta.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); link.click(); });
      row.appendChild(cta);
      var hide = d.createElement("button"); hide.type = "button"; hide.className = "dsh-star-hide"; hide.textContent = "×";
      hide.title = HIDE[L] || HIDE.en; hide.setAttribute("aria-label", HIDE[L] || HIDE.en);
      hide.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); lsSet(K_V1); if (row.parentNode) { link.className = "dsh-star-row"; row.parentNode.replaceChild(link, row); } });
      row.appendChild(hide);
      return row;
    }
    // v2 / v3 共用页脚样式
    var FOOT = ".dsh-star-foot{font-size:12px;line-height:1.6;color:inherit;opacity:.72;margin-top:10px}.dsh-star-foot:hover{opacity:1}" +
      ".dsh-star-foot .dsh-star-ver{opacity:.6;font-variant-numeric:tabular-nums}.dsh-star-foot .dsh-star-dot{opacity:.4}.dsh-star-foot a{color:inherit;text-decoration:none}.dsh-star-foot a:hover{text-decoration:underline}" +
      ".dsh-star-row{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:inherit;text-decoration:none;opacity:.72}.dsh-star-row:hover{opacity:1;text-decoration:underline}.dsh-star-row svg{width:14px;height:14px;flex:none}";
    if (STAR_GEN === "v2") {
      inject(d, "dsh-star-foot-style", FOOT + ".dsh-star-foot{display:flex;align-items:center;gap:6px;flex-wrap:wrap}");
      var n2 = neutralLink(d);
      lsRm(K_V1); // v2 加载即清 v1 键，不迁值
      if (lsGet(K_V2) === "1") return n2;
      var r2 = d.createElement("div"); r2.className = "dsh-star-foot";
      var v2 = d.createElement("span"); v2.className = "dsh-star-ver"; v2.textContent = "v" + STAR_VERSION; r2.appendChild(v2);
      r2.appendChild(dot(d)); r2.appendChild(footItem(d, "span", FASK[L] || FASK.en));
      var st2 = footItem(d, "a", "⭐ " + (STAR_TXT[L] || STAR_TXT.en), REPO_URL);
      var is2 = footItem(d, "a", "💬 " + (ISSUE_TXT[L] || ISSUE_TXT.en), issuesUrl());
      r2.appendChild(st2); r2.appendChild(dot(d)); r2.appendChild(is2);
      var collapse2 = function () { lsSet(K_V2); if (r2.parentNode) { n2.className = "dsh-star-row"; r2.parentNode.replaceChild(n2, r2); } };
      st2.addEventListener("click", collapse2); is2.addEventListener("click", collapse2);
      return r2;
    }
    // v4（v3 结构 + 三动作描边胶囊；STAR_GEN 仍为 v3 的仓走本分支即升级为 v4 语义）
    inject(d, "dsh-star-foot-style", FOOT +
      ".dsh-star-foot{display:flex;flex-direction:column;align-items:flex-start;gap:6px;opacity:.85}.dsh-star-foot-line{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}" +
      ".dsh-star-foot .dsh-star-ask{opacity:.8}" +
      ".dsh-star-btn{display:inline-flex;align-items:center;gap:4px;flex:none;appearance:none;font:inherit;font-size:11px;line-height:1.5;padding:2px 10px;border-radius:999px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer;text-decoration:none;opacity:.75}" +
      ".dsh-star-btn:hover{opacity:1;background:rgba(127,127,127,.12);text-decoration:none}" +
      ".dsh-star-foot-collapsed{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;line-height:1.6;color:inherit;opacity:.72;margin-top:10px}" +
      ".dsh-star-foot-collapsed .dsh-star-row{display:inline-flex;align-items:center;gap:7px;color:inherit;text-decoration:none}" +
      ".dsh-star-foot-collapsed a{color:inherit;text-decoration:none}");
    var n3 = neutralLink(d);
    lsRm(K_V3); lsRm(K_V2); lsRm(K_V1); // v4 加载即清三旧键，不迁值
    var iss = issuesUrl();
    if (lsGet(K_V4) === "1") {
      var box = d.createElement("div"); box.className = "dsh-star-foot-collapsed";
      n3.className = "dsh-star-row"; box.appendChild(n3);
      box.appendChild(footBtn(d, "a", "💬 " + (ISSUE_TXT[L] || ISSUE_TXT.en), iss));
      return box;
    }
    var r3 = d.createElement("div"); r3.className = "dsh-star-foot";
    var l1 = d.createElement("div"); l1.className = "dsh-star-foot-line";
    var v3 = d.createElement("span"); v3.className = "dsh-star-ver"; v3.textContent = "v" + STAR_VERSION; l1.appendChild(v3);
    l1.appendChild(dot(d)); l1.appendChild(footItem(d, "span", FASK[L] || FASK.en));
    l1.appendChild(footBtn(d, "a", "⭐ " + (STAR_TXT[L] || STAR_TXT.en), REPO_URL));
    l1.appendChild(dot(d));
    var sup = d.createElement("button"); sup.type = "button"; sup.className = "dsh-star-btn dsh-star-support"; sup.textContent = SUPPORT_TXT[L] || SUPPORT_TXT.en;
    sup.addEventListener("click", function () {
      lsSet(K_V4);
      if (r3.parentNode) {
        var b = d.createElement("div"); b.className = "dsh-star-foot-collapsed";
        var nn = neutralLink(d); nn.className = "dsh-star-row"; b.appendChild(nn);
        b.appendChild(footBtn(d, "a", "💬 " + (ISSUE_TXT[L] || ISSUE_TXT.en), iss));
        r3.parentNode.replaceChild(b, r3);
      }
    });
    l1.appendChild(sup);
    var l2 = d.createElement("div"); l2.className = "dsh-star-foot-line";
    l2.appendChild(footBtn(d, "a", "💬 " + (ISSUE_TXT[L] || ISSUE_TXT.en), iss));
    r3.appendChild(l1); r3.appendChild(l2);
    return r3;
  }

  // 暴露给宿主挂载：返回一个 DOM 元素，由各仓设置卡卡尾 append。
  // 部分仓（如 skill-harbor）的单测会在 Node 里 import 本模块，无 window 时只定义不导出全局。
  var __starApi = { mount: function (doc) { return render(doc || (typeof document !== "undefined" ? document : null)); }, GEN: STAR_GEN, NS: STAR_NS };
  if (typeof window !== "undefined") window.__StarPanel = __starApi;
  if (typeof globalThis !== "undefined") globalThis.__StarPanel = __starApi;
})();
/* __STAR_INLINE_END__ */



    // ── 设置卡 ──────────────────────────────────────────────────────────────────
    //
    // 这张卡是**真表单**，不是只读胶囊。数据源是宿主 configForms 缝（0.1.7+）：
    //   * 读：configForms.describe() 的共享镜像快照 → 本命名空间的 schema 信封 +
    //     已解析值 + revision + writable；
    //   * 写：configForms.get(ns).mutate(ops, revision)。
    //
    // 命名空间是 **Loader 行 id**（'windows-parallel'），不是 npm 包名。宿主 describe()
    // 用 entry.options.id 作 ns（dsh-settings/src/index.ts:315 `ns: entry.options.id`），
    // 与包名无关——session-guard 包名 dsh-session-guard、行 id session-guard、取
    // configForms.get('session-guard')，同一约定。用包名取会恒返回 unavailable。
    var SETTINGS_NS = 'windows-parallel';

    // 可读性：卡片必须自带衬底。早先 .wpm-card 没有 background，正文直接叠在宿主页面上，
    // 长长的后果说明和字段解释就糊成一片；输入框 background:transparent 同理，看不出边界。
    var CARD_STYLE = '.wpm-card{font-size:13px;line-height:1.6;color:inherit;background:var(--dsw-alias-bg-l1,rgba(127,127,127,.07));border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:10px;padding:12px 14px}' +
      '.wpm-card h3{margin:0 0 6px;font-size:15px;font-weight:600}' +
      '.wpm-card-desc{opacity:.8;margin-bottom:10px}' +
      '.wpm-card-status{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:3px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,currentColor);opacity:.75}' +
      '.wpm-card-status .dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-success,#4caf50)}' +
      '.wpm-grp{margin-top:12px;border-top:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));padding-top:8px}' +
      '.wpm-grp>summary{cursor:pointer;font-size:12px;font-weight:600;opacity:.85;list-style:none;display:flex;align-items:center;gap:6px}' +
      '.wpm-grp>summary::-webkit-details-marker{display:none}' +
      '.wpm-grp>summary:before{content:"\\25B8";font-size:10px;opacity:.7}' +
      '.wpm-grp[open]>summary:before{content:"\\25BE"}' +
      '.wpm-row{padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.14))}' +
      '.wpm-row:last-child{border-bottom:0}' +
      '.wpm-row-hd{display:flex;align-items:center;justify-content:space-between;gap:10px}' +
      '.wpm-row-k{font-size:12.5px;font-weight:500;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}' +
      '.wpm-row-d{font-size:11.5px;line-height:1.55;opacity:.78;margin-top:4px;max-height:5.6em;overflow:auto}' +
      '.wpm-in{font:inherit;font-size:12px;padding:3px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.4));background:var(--dsw-alias-bg-l2,rgba(127,127,127,.14));color:inherit;min-width:96px}' +
      '.wpm-in:disabled{opacity:.5}' +
      '.wpm-btn{font:inherit;font-size:11px;line-height:1.4;padding:3px 9px;border-radius:999px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer;opacity:.7}' +
      '.wpm-btn:hover:not(:disabled){opacity:1}' +
      '.wpm-btn:disabled{opacity:.35;cursor:default}' +
      '.wpm-arr{display:flex;flex-direction:column;gap:5px;margin-top:5px}' +
      '.wpm-arr-item{display:flex;align-items:center;gap:6px}' +
      '.wpm-arr-item code{font-size:11.5px;opacity:.9;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.wpm-warn{margin-top:8px;font-size:11.5px;line-height:1.55;padding:7px 9px;border-radius:6px;border:1px solid var(--dsw-alias-warning,rgba(230,150,40,.55));background:rgba(230,150,40,.1)}' +
      '.wpm-fallback{margin-top:10px;font-size:11.5px;line-height:1.6;opacity:.85}' +
      '.wpm-fallback pre{font-size:11px;overflow-x:auto;padding:8px;border-radius:6px;background:rgba(127,127,127,.12);margin:6px 0 0}' +
      '.wpm-err{font-size:11.5px;color:var(--dsw-alias-danger,#e5484d);margin-top:6px}';

    function injectStyle() {
      if (typeof document === 'undefined') return;
      if (document.getElementById('wpm-card-style')) return;
      var s = document.createElement('style');
      s.id = 'wpm-card-style';
      s.textContent = CARD_STYLE;
      document.head.appendChild(s);
    }

    var REPO_URL = 'https://github.com/drscrewdriver/dsh-windows-parallel-mcp';


    // 三组字段（spec T4）。**顺序即呈现顺序**，不按字母序平铺：放权组误点一下就是拆安全边界。
    // 26 项全集：常规 12 + 放权 11 + 审批 2。
    var GROUP_BASIC = ['enabled', 'settleMs', 'requestTimeoutMs', 'powershellPath', 'overlay',
      'logWorkerStderr', 'snapshotMaxElements', 'screenshotMaxWidth', 'shotsKeep', 'policyIdleMs',
      // 0.29.0: the language the HUD speaks belongs in the always-visible group -- it is a display
      // preference, not a permission, and the folded 放权 group is where a setting goes to be forgotten.
      'hudLanguage',
      // 0.30.0-rc.5: the task-level card and where it sits. Same reasoning as hudLanguage -- both are
      // about what you SEE, neither grants anything, and folding them into the permission group would
      // put a display switch behind a disclosure triangle labelled 放权.
      'progressOverlay', 'progressPosition'];
    var GROUP_POWER = ['policy', 'takeoverAllowed', 'keyInjectAllowed', 'mouseInjectAllowed',
      'elevationHelper', 'takeoverMaxMs', 'takeoverArmMs', 'appLaunchAllowed', 'appLaunchAllow',
      'appConsentMode', 'appConsentAllow'];
    var GROUP_APPROVAL = ['requireSystemInputApproval', 'mcpSystemInput'];

    // ── 本地化 ──────────────────────────────────────────────────────────────────
    // 卡片自己产出的每一句话都走这张表：分组标题、状态徽标、按钮、后果摘要、字段说明。
    // 字段的英文说明仍来自宿主 schema，作为**兜底**——表里没有就用它，绝不渲染空白。
    // 之前只有标题是中文、23 条字段说明全是英文，用户看到的就是「翻译不完整」。
    var CARD_LANGS = ['zh', 'en', 'ja', 'ko', 'fr', 'de', 'it', 'ru', 'es', 'pt'];
    // 宿主 GUI 并不保证给 <html lang> 赋值。只读 DOM.lang 就等于永远走 en，那张 8 语表
    // 存在但永远到不了——这正是「翻译不完整 = 完全不出现」的原因。顺序：
    //   DOM <html lang> → navigator.languages → navigator.language → en
    // 空 tag 跳过而不是终止：缺失的只是这一层证据，不是「语言是空字符串」。
    function langCandidates() {
      var out = [];
      try {
        if (typeof document !== 'undefined' && document.documentElement) {
          out.push(document.documentElement.lang || '');
        }
      } catch (e) { /* 无 DOM（测试/SSR）：继续看 navigator */ }
      try {
        var nav = typeof navigator !== 'undefined' ? navigator : null;
        if (nav) {
          if (nav.languages && nav.languages.length) {
            for (var i = 0; i < nav.languages.length; i++) out.push(nav.languages[i]);
          }
          if (nav.language) out.push(nav.language);
        }
      } catch (e) { /* 无 navigator：用手上已有的 */ }
      return out;
    }
    function cardLang() {
      var tags = langCandidates();
      for (var i = 0; i < tags.length; i++) {
        var low = String(tags[i] === undefined || tags[i] === null ? '' : tags[i]).trim().toLowerCase();
        if (low === '') continue;
        for (var j = 0; j < CARD_LANGS.length; j++) {
          // 'zh-CN' / 'zh-Hant' 都归到 'zh'：白名单是语言，不是区域。
          if (low.indexOf(CARD_LANGS[j]) === 0) return CARD_LANGS[j];
        }
      }
      return 'en';
    }
    var CARD_LANG = cardLang();

    // 界面外壳文案。zh 与 en 是全量；其余 8 语回落到 en（宿主本身也只给 en 说明）。
    var TBL = {
      zh: {
        pill: '已启用（宿主侧）',
        gBasic: '常规',
        gPower: '高级 · 放权开关',
        gApproval: '审批',
        desc: '通过常驻 PowerShell worker 并行注入键鼠并控制窗口。工具在宿主检测到 Windows 时自动注册。',
        empty: '（空）',
        remove: '移除',
        add: '添加',
        placeholder: '精确名或完整路径',
        notVolatile: '（非 volatile：改动在重启后生效）',
        unsupported: '不支持的字段类型：',
        noForms: '未取到宿主设置服务（configForms 未注入）。',
        noNs: '命名空间尚未注册到宿主设置服务（插件行可能未启用或未激活）。',
        fallbackHint: '设置服务不可用，请用 bundle patch 修改：',
        rejected: '宿主拒绝了这次修改（值可能超出 schema 约束）。',
        warnApproval: 'requireSystemInputApproval 已关闭：L1 系统输入将不再逐次征询，审计行会记为 unapproved=true。沉默不等于同意——确认这是你要的。',
      },
      en: {
        pill: 'enabled (host-side)',
        gBasic: 'General',
        gPower: 'Advanced · permission switches',
        gApproval: 'Approval',
        desc: 'Drives Windows windows and injects input in parallel through a resident PowerShell worker. The tool registers itself when the host detects Windows.',
        empty: '(empty)',
        remove: 'Remove',
        add: 'Add',
        placeholder: 'exact name or full path',
        notVolatile: '(not volatile: the change applies after a restart)',
        unsupported: 'Unsupported field type: ',
        noForms: 'The host settings service was not reached (configForms was not injected).',
        noNs: 'The namespace is not registered with the host settings service yet (the plugin row may be disabled or inactive).',
        fallbackHint: 'Settings service unavailable — edit the bundle patch instead:',
        rejected: 'The host rejected this change (the value may be outside the schema constraints).',
        warnApproval: 'requireSystemInputApproval is OFF: L1 system input will no longer ask each time, and audit rows will record unapproved=true. Silence is not consent — make sure this is what you want.',
      },
    };

    function T(key) {
      var t = TBL[CARD_LANG] || TBL.en;
      return (t && t[key]) || TBL.en[key] || '';
    }

    // 「这组开关合起来允许什么」——一句话后果摘要，放权组每项旁展示。
    var CONSEQUENCE = {
      zh: {
        policy: '上限：L1 系统输入（最强，真实光标/键盘/鼠标注入）＞ L2 前台焦点（自复原闪一下）＞ L3 后台窗口操作 ＞ L4 静默读取。',
        takeoverAllowed: '允许接管：真实光标会移到操作点并复原，全程 HUD，可中断。',
        keyInjectAllowed: '允许向前台窗口注入按键（终端等无消息门的控件）。',
        mouseInjectAllowed: '允许真实鼠标注入。这是最响的一档，需 system input 审批。',
        elevationHelper: '允许写更高完整性级别的窗口（任务管理器/安装器），首次写入要一次 UAC。',
        takeoverMaxMs: '单次接管可占用光标/焦点的上限（硬顶 60s）。',
        takeoverArmMs: 'HUD 预备期：光标移动前你可取消的窗口，0 = 不等但仍显示 HUD。',
        appLaunchAllowed: '允许 action=launch。与 takeoverAllowed 无关：能移光标不等于能起进程。',
        appLaunchAllow: '启动白名单：精确程序名或绝对路径，全字匹配。空列表 = 谁都不能启。',
        appConsentMode: '按应用同意：allowlist 时只有列出的应用可被写入（读永不过滤）。',
        appConsentAllow: '应用白名单：精确 exe 名或完整路径。空列表仍放行前台窗口。',
      },
      en: {
        policy: 'Ceiling: L1 system input (strongest — real cursor/keyboard/mouse) > L2 foreground focus (one self-reversing flash) > L3 background window ops > L4 silent reads.',
        takeoverAllowed: 'Allow takeover: the real cursor moves to the action point and is always restored, with a mandatory HUD you can interrupt.',
        keyInjectAllowed: 'Allow key injection into the foreground window (terminals, which have no message door).',
        mouseInjectAllowed: 'Allow real mouse injection. The loudest rung; needs system-input approval.',
        elevationHelper: 'Allow writes to higher-integrity windows (Task Manager, installers); the first write costs one UAC.',
        takeoverMaxMs: 'How long one takeover may hold the cursor/focus (hard ceiling 60s).',
        takeoverArmMs: 'HUD arming window: the time you can still cancel before the cursor moves. 0 = no wait, HUD still shows.',
        appLaunchAllowed: 'Allow action=launch. Independent of takeoverAllowed: moving a cursor is not starting a process.',
        appLaunchAllow: 'Launch whitelist: exact program names or absolute paths, matched in full. An empty list means nothing may launch.',
        appConsentMode: 'Per-app consent: off, or allowlist where only listed apps may be written to (reads are never filtered).',
        appConsentAllow: 'Per-app allowlist: exact exe names or full paths. An empty list still permits the foreground window.',
      },
    };

    function consequenceOf(key) {
      var c = CONSEQUENCE[CARD_LANG] || CONSEQUENCE.en;
      return (c && c[key]) || '';
    }

    // 字段说明的中文全量覆盖（宿主 schema 只提供英文）。其余语言回落到宿主英文。
    var DESC_ZH = {
      enabled: '总开关。关闭后每个动作都会在触达引擎之前以 paused 拒绝。',
      settleMs: '判定效果之前，留给目标程序提交状态的时间。',
      requestTimeoutMs: 'worker 超过这个时长不应答就会被杀掉，下次调用时重启。',
      powershellPath: '覆盖 PowerShell 可执行文件。最低 Windows PowerShell 5.1，也接受 pwsh。',
      overlay: '在每个动作触碰的位置显示穿透点击的 AI 标记。它从不抢前台、也不拦点击（已实测）；首次动作要等一次 worker 往返，之后每次定位约 19ms，且不阻塞动作结果。',
      logWorkerStderr: '把 sidecar 的 stderr 诊断转发到宿主日志。',
      takeoverAllowed: '允许动作请求接管档（takeover:true）：真实光标移到操作点并始终复原，全程持有焦点，强制三段式 HUD。默认关闭；关闭时接管请求以 takeover_unavailable 拒绝，绝不会静默降级。',
      keyInjectAllowed: '在接管档内允许键盘注入（keyInput:"inject"），用于既没有消息门也没有 UIA 模式的终端。文本打在确认过的前台窗口上；从不做鼠标注入。默认关闭。',
      elevationHelper: '允许写更高完整性级别的窗口（任务管理器、安装器），做法是把写入转发给一个提权 helper 进程。默认关闭；关闭时这类目标只读动作照常工作，写入一律以 elevated_target 拒绝。开启后首次遇到提权窗口要一次 UAC，helper 随本插件 worker 退出而结束。',
      takeoverMaxMs: '单次接管可以占用光标/焦点多久，硬顶 60 秒；HUD 显示已用/上限时钟，长动作看得见。',
      takeoverArmMs: 'HUD 预备期长度：光标移动或按键之前，你还能取消的那段窗口。0 = 不等待（HUD 仍然显示）。',
      snapshotMaxElements: '单次 snapshot 返回的元素上限。实测一个 816 节点的 Electron 窗口只有 71 个可见元素，所以 300 是刻意放宽的；调低是用完整性换更小的帧。',
      screenshotMaxWidth: '把截图缩放到不超过这个宽度。0（默认）表示不缩放、scale=1：缩放后的图是另一套坐标系，所以绝不静默选择。',
      hudLanguage: 'HUD 用什么语言说话。默认 auto = 跟随本进程的语言环境；也可以钉死成 en / zh / ja / ko / fr / de / it / es / pt / ru 里的一种。钉了一个引擎没有的语言不会失败，它会回落到英文并在 status 的 hudLang= 里如实报告用的是哪一种——写错的语言要看得见，而不是悄悄变英文。',
      progressOverlay: '是否画那张任务级进度卡：当前第几步、已用时间、注入了多少字符。默认关闭。卡片默认穿透——点给下层窗口的点击仍然落在下层——直到你把指针停到角上的小锁上 400ms；离开 1500ms 后自动回锁，而引擎自己挪过去的光标永远不会解锁它。turn 结束后还会留 20 秒，下一个 turn 会顶掉它。卡片不会出现在本插件自己的截图里。',
      progressPosition: '进度卡停在哪里：bottom-right（默认）/ bottom-left / top-right / top-left / center / custom。认不出的值回落到 bottom-right，且 status 会报告实际用的那一档；custom 是它被拖到的最后位置，超出桌面会被钳回桌面内。',
      shotsKeep: '保留多少张截图 PNG 在 %LOCALAPPDATA%\\wpm\\shots。每次截图后会删除更早的文件，目录不会无限增长；被清理掉的 shotId 以 stale_ref 拒绝，而不是重新解释。',
      appLaunchAllowed: '是否允许 action=launch。默认关闭；关闭时在发出任何 worker 请求之前就以 app_launch_denied 拒绝。它与 takeoverAllowed 相互独立：能移动光标不等于能启动程序。',
      appLaunchAllow: '启动白名单：精确程序名或绝对 exe 路径，忽略大小写、全字匹配。空列表意味着即使开关打开也谁都不能启——两个开关刻意不合并。',
      policy: '一次动作可以走多远。默认 L1 系统输入（最强：真实光标/键盘/鼠标注入）＞ L2 前台焦点（一次自复原的前台闪）＞ L3 后台窗口操作 ＞ L4 静默读取。超过上限的动作以 policy_denied 拒绝，它的下一步是调这个设置，而不是重试。无法识别的值回落到 L2，绝不回落到 L1。注意：L1 还要各自的门（takeoverAllowed / keyInjectAllowed / mouseInjectAllowed）与逐次审批，本项只决定「有没有资格」。',
      mouseInjectAllowed: '允许真实鼠标注入。这是最响的一档，需要 system input 审批。默认关闭。',
      requireSystemInputApproval: 'L1 系统输入是否每次都要征询。默认开启；关闭之后审计行会记为 unapproved=true。',
      appConsentMode: '按应用同意：off（默认，即出厂行为）或 allowlist。allowlist 模式下，写入动作只能针对 appConsentAllow 里的 exe，或当前位于前台的窗口；其余在 worker 动手之前就以 app_consent_denied 拒绝。读取永不过滤——会堵住读取的白名单是另一个产品。',
      appConsentAllow: '按应用白名单：精确 exe 名或完整路径，忽略大小写、全字匹配。空列表 + allowlist 仍然放行前台窗口、拒绝其他所有写入目标，这是保守读法，也是两个设置分开的原因。',
      mcpSystemInput: 'MCP stdio 投影如何处理 L1 系统输入。该通道没有 agent 也没有审批缝，所以 deny（默认）以 approval_unavailable 拒绝，allow 则放行并把每次调用记为 unapproved。两条通道刻意不允许在「同意」上悄悄分歧。',
      policyIdleMs: '空闲感知：最近多久内发生过**物理**输入，才算主人「在」。需要接管档而人还在场时会以 user_active 拒绝且不弹窗——打断正在打字的人不是征求同意，是第二次打扰。0 表示关闭该检查。',
    };

    function descOf(field) {
      if (CARD_LANG === 'zh' && DESC_ZH[field.key]) return DESC_ZH[field.key];
      return field.description ? fmtDesc(field.description) : '';
    }

    // policy 是枚举，不是自由文本：手打 full 才解锁 L1 是「翻译不完整」之外的第二处不可用。
    // 选项按**强度**降序（L1 最强在最上），值仍是契约里的四个字符串。
    var POLICY_OPTIONS = [
      { value: 'full', zh: 'L1 · 系统输入（最强：真实光标 / 键盘 / 鼠标）',
        en: 'L1 · system input (strongest: real cursor / keyboard / mouse)' },
      { value: 'balanced', zh: 'L2 · 前台焦点（默认：一次自复原闪）',
        en: 'L2 · foreground focus (default: one self-reversing flash)' },
      { value: 'quiet', zh: 'L3 · 后台窗口操作', en: 'L3 · background window ops' },
      { value: 'readonly', zh: 'L4 · 静默读取', en: 'L4 · silent reads' },
    ];
    function policyLabel(o) { return o[CARD_LANG] || o.en; }

    function fmtDesc(text) {
      // 描述里有 markdown 反引号；按纯文本渲染即可（不引入 dangerouslySetInnerHTML）。
      return String(text || '').replace(/\s+/g, ' ').trim();
    }

    // 序列化 schemastery 信封 {uid, refs} → 字段清单。refs 里每个节点以 uid 引用子节点。
    // 不依赖 settingsSchema 服务：信封本身就是纯 JSON，少一个注入面就少一个失效点。
    function walkSchema(envelope) {
      var out = [];
      if (!envelope || typeof envelope !== 'object') return out;
      var refs = envelope.refs || {};
      var root = refs[envelope.uid];
      if (!root || !root.dict) return out;
      var keys = Object.keys(root.dict);
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        var node = refs[root.dict[key]];
        if (!node) continue;
        var meta = node.meta || {};
        out.push({
          key: key,
          type: node.type,
          description: meta.description,
          default: meta.default,
          min: meta.min,
          max: meta.max,
          volatile: meta.volatile === true,
          // 只有**显式** false 才算「这个字段改不了热」。宿主 describe 返回的 schema 已经被
          // volatileForm() 过滤过（packages/settings/settings/src/schema.ts:37），并且
          // plainSchema() 会把 meta.volatile 整个删掉（同文件:22）——所以真实 payload 里这个
          // 键根本不存在。把 undefined 当 false 就是「未知当禁止」。
          nonVolatile: meta.volatile === false,
        });
      }
      return out;
    }

    // 数据源活引用：configForms 句柄在 inject 回调里填，卡片渲染时现取。
    // 注册必须发生在 apply 顶层——关在 inject 回调里，服务缺席就整块永不注册。
    var scopeRef = { forms: null, ns: SETTINGS_NS };

    function currentForms() {
      var f = scopeRef.forms;
      if (!f) return null;
      try {
        if (typeof f.describe === 'function' && typeof f.get === 'function') return f;
      } catch (e) { /* 落到 null，走降级 */ }
      return null;
    }

    var FALLBACK_YML =
      'windows-parallel:' + '\n' +
      '  policy: full' + '\n' +
      '  takeoverAllowed: true' + '\n' +
      '  keyInjectAllowed: true' + '\n';

    function Fallback(props) {
      return h('div', { className: 'wpm-fallback' },
        h('div', null, props.reason),
        h('div', { style: { marginTop: '6px' } }, T('fallbackHint')),
        h('pre', null, h('code', null, FALLBACK_YML))
      );
    }

    // 一个字段控件。布尔→开关；数字→数字框（尊重 min/max）；字符串→文本框；数组→可增删列表。
    function Field(props) {
      var field = props.field;
      var value = props.value;
      // 可编辑性只由**文档可写**决定。宿主已经替我们筛过一遍：describe 的 schema 只保留
      // volatile 字段，标记又在那之前被剥掉了。在这里再按 field.volatile 判一次，等于用
      // 「宿主已经删掉的标记」复核「宿主已经筛过的字段」——恒 false，于是 21 个本来能改的
      // 字段全变灰。这是真实 GUI 里整卡不可调整的根因，不是 applies 缺失。
      var writable = props.writable && field.nonVolatile !== true;
      var busy = props.busy;
      var onSet = props.onSet;

      function commit(next) { onSet(field.key, next); }

      var control;
      if (field.type === 'boolean') {
        control = h('input', {
          type: 'checkbox',
          checked: value === true,
          disabled: !writable || busy,
          onChange: function (e) { commit(e.target.checked); },
        });
      } else if (field.type === 'number') {
        control = h('input', {
          className: 'wpm-in',
          type: 'number',
          value: typeof value === 'number' ? value : '',
          min: field.min,
          max: field.max,
          disabled: !writable || busy,
          onChange: function (e) {
            var raw = e.target.value;
            if (raw === '') return;
            var n = Number(raw);
            if (!Number.isFinite(n)) return;
            commit(n);
          },
        });
      } else if (field.type === 'array') {
        var items = Array.isArray(value) ? value : [];
        control = h('div', { className: 'wpm-arr' },
          items.length === 0
            ? h('div', { className: 'wpm-row-d', style: { marginTop: 0 } }, T('empty'))
            : items.map(function (it, idx) {
              return h('div', { className: 'wpm-arr-item', key: idx },
                h('code', null, String(it)),
                h('button', {
                  type: 'button', className: 'wpm-btn',
                  disabled: !writable || busy,
                  onClick: function () {
                    var next = items.slice();
                    next.splice(idx, 1);
                    commit(next);
                  },
                }, T('remove'))
              );
            }),
          h(ArrayAdd, {
            disabled: !writable || busy,
            onAdd: function (entry) {
              var next = items.slice();
              next.push(entry);
              commit(next);
            },
          })
        );
      } else if (field.key === 'policy') {
        // 枚举就该是下拉：让用户手打 "full" 才能解锁 L1，等于把这个开关藏起来。
        var cur = value === undefined || value === null ? '' : String(value);
        var known = false;
        for (var po = 0; po < POLICY_OPTIONS.length; po++) if (POLICY_OPTIONS[po].value === cur) known = true;
        control = h('select', {
          className: 'wpm-in wpm-select',
          value: known ? cur : '',
          disabled: !writable || busy,
          onChange: function (e) { commit(e.target.value); },
        },
          known ? null : h('option', { value: '', disabled: true }, cur || '—'),
          POLICY_OPTIONS.map(function (o) {
            return h('option', { key: o.value, value: o.value }, policyLabel(o));
          })
        );
      } else if (field.type === 'string') {
        control = h('input', {
          className: 'wpm-in',
          type: 'text',
          value: value === undefined || value === null ? '' : String(value),
          disabled: !writable || busy,
          onChange: function (e) { commit(e.target.value); },
        });
      } else {
        // 未知类型不猜：显式说出来，比渲染一个看似能用的控件诚实。
        control = h('span', { className: 'wpm-row-d' }, T('unsupported') + field.type);
      }

      return h('div', { className: 'wpm-row' },
        h('div', { className: 'wpm-row-hd' },
          h('span', { className: 'wpm-row-k' }, field.key),
          control
        ),
        consequenceOf(field.key)
          ? h('div', { className: 'wpm-row-d' }, consequenceOf(field.key))
          : null,
        descOf(field)
          ? h('div', { className: 'wpm-row-d' }, descOf(field))
          : null,
        field.nonVolatile === true
          // 结构标记而不是文案匹配：这行文字是本地化的，断言不该依赖某一种语言。
          ? h('div', { className: 'wpm-row-d wpm-nonvolatile' }, T('notVolatile'))
          : null
      );
    }

    function ArrayAdd(props) {
      var st = React.useState('');
      var entry = st[0], setEntry = st[1];
      function add() {
        var v = String(entry).trim();
        if (v === '') return;
        props.onAdd(v);
        setEntry('');
      }
      return h('div', { className: 'wpm-arr-item', style: { marginTop: '2px' } },
        h('input', {
          className: 'wpm-in',
          type: 'text',
          value: entry,
          placeholder: T('placeholder'),
          disabled: props.disabled,
          style: { flex: '1 1 auto', minWidth: 0 },
          onChange: function (e) { setEntry(e.target.value); },
          onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); add(); } },
        }),
        h('button', { type: 'button', className: 'wpm-btn', disabled: props.disabled, onClick: add }, T('add'))
      );
    }

    function Group(props) {
      return h('details', { className: 'wpm-grp', open: props.open },
        h('summary', null, props.title, h('span', { style: { opacity: 0.6, fontWeight: 400 } }, ' (' + props.count + ')')),
        props.children
      );
    }

    var EMPTY_SNAP = { status: 'loading', view: undefined, error: null };

    function SettingsCard() {
      React.useEffect(function () { injectStyle(); }, []);
      var forms = currentForms();

      // 订阅共享镜像：一份快照驱动所有控件（一次性 fetch = 永不刷新的快照）。
      var sub = React.useCallback(function (listener) {
        var f = currentForms();
        if (!f) return function () { };
        try { return f.describe().subscribe(listener); } catch (e) { return function () { }; }
      }, []);
      var snap = React.useSyncExternalStore(sub, function () {
        var f = currentForms();
        if (!f) return EMPTY_SNAP;
        try { return f.describe().getSnapshot(); } catch (e) { return EMPTY_SNAP; }
      });

      var stBusy = React.useState(false);
      var busy = stBusy[0], setBusy = stBusy[1];
      var stErr = React.useState('');
      var errText = stErr[0], setErr = stErr[1];

      var view = null;
      if (snap && snap.view && snap.view.namespaces) {
        for (var i = 0; i < snap.view.namespaces.length; i++) {
          if (snap.view.namespaces[i].ns === SETTINGS_NS) { view = snap.view.namespaces[i]; break; }
        }
      }

      function onSet(key, value) {
        var f = currentForms();
        if (!f) return;
        setErr('');
        setBusy(true);
        var form;
        try { form = f.get(SETTINGS_NS); } catch (e) {
          setBusy(false); setErr(String((e && e.message) || e)); return;
        }
        var rev = view ? view.revision : undefined;
        Promise.resolve(form.mutate([{ op: 'set', path: [key], value: value }], rev))
          .then(function (accepted) {
            setBusy(false);
            if (!accepted) setErr(T('rejected'));
          }, function (e) {
            setBusy(false);
            setErr(String((e && e.message) || e));
          });
      }

      var header = h('div', null,
        h('h3', null,
          h('a', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', style: { color: 'inherit', textDecoration: 'none' } }, 'Windows Parallel MCP')
        ),
        h('p', { className: 'wpm-card-desc' }, T('desc'))
      );

      // ---- 降级：宿主没有 configForms 缝（TUI/headless/老宿主）或命名空间未注册 ----
      var body;
      if (!forms || !view) {
        var reason = !forms
          ? T('noForms')
          : SETTINGS_NS + ': ' + T('noNs');
        body = h('div', null,
          h('span', { className: 'wpm-card-status' }, h('span', { className: 'dot' }), T('pill')),
          h(Fallback, { reason: reason })
        );
      } else {
        var fields = walkSchema(view.schema);
        var values = view.value || {};
        // 「不知道」不等于「禁止」：宿主没给 applies 键时按实时处理，给了且不是 live 才锁。
        // 文档级可写标记在 describe view 上（SettingsDescribeValue.writable），不在快照顶层。
        var appliesTag = view.applies !== undefined ? view.applies
          : (view.apply !== undefined ? view.apply : view.applyMode);
        var appliesLive = appliesTag === undefined || appliesTag === null || String(appliesTag) === 'live';
        var writable = (!snap.view || snap.view.writable !== false) && appliesLive;
        var byKey = {};
        for (var j = 0; j < fields.length; j++) byKey[fields[j].key] = fields[j];

        var renderGroup = function (keys) {
          var out = [];
          for (var k = 0; k < keys.length; k++) {
            var f = byKey[keys[k]];
            if (!f) continue;
            out.push(h(Field, {
              key: f.key, field: f, value: values[f.key], writable: writable, busy: busy, onSet: onSet,
            }));
          }
          return out;
        };

        var approvalOff = values.requireSystemInputApproval === false;

        body = h('div', null,
          h('span', { className: 'wpm-card-status' }, h('span', { className: 'dot' }), T('pill')),
          errText ? h('div', { className: 'wpm-err' }, errText) : null,

          h(Group, { title: T('gBasic'), open: true, count: GROUP_BASIC.length }, renderGroup(GROUP_BASIC)),

          h(Group, { title: T('gPower'), open: false, count: GROUP_POWER.length }, renderGroup(GROUP_POWER)),

          h(Group, { title: T('gApproval'), open: true, count: GROUP_APPROVAL.length },
            renderGroup(GROUP_APPROVAL),
            approvalOff
              ? h('div', { className: 'wpm-warn' }, T('warnApproval'))
              : null
          )
        );
      }

      return h('div', { className: 'wpm-card' }, header, body,
        h('div', {
          key: 'dsh-star-panel',
          ref: function (n) { if (n && !n.firstChild && window.__StarPanel) n.appendChild(window.__StarPanel.mount()); },
        })
      );
    }

    // ── 模块导出 ────────────────────────────────────────────────────────────────
    var module = { exports: {} };
    var exports = module.exports;
    exports.name = 'dsh-windows-parallel-mcp-client';
    // configForms 不进顶层 inject：它在老宿主上缺席，顶层声明会让整段 apply 静默死。
    // 用 ctx.inject 做能力探测，句柄填进 scopeRef，卡片渲染时现取。
    exports.inject = ['slots'];
    exports.apply = function (ctx) {
      // 数据臂：configForms 是 0.1.7+ 独有。取到就填活引用，取不到保持 null → 卡片走降级。
      try {
        if (typeof ctx.inject === 'function') {
          ctx.inject(['configForms'], function (sctx) {
            try {
              if (sctx && sctx.configForms) scopeRef.forms = sctx.configForms;
            } catch (e) {
              console.warn('[dsh-windows-parallel-mcp] configForms 句柄不可用：', e);
            }
          });
        }
      } catch (e) {
        console.warn('[dsh-windows-parallel-mcp] configForms 注入失败：', e);
      }

      // 一个席位一次独立挂载：inject 缺席/抛错只影响它自己，另一席位照常注册。
      function mountSeat(seat, options) {
        try {
          ctx.slots.inject(seat, function () {
            return ctx.slots.register(options, SettingsCard);
          });
        } catch (e) {
          console.warn('[dsh-windows-parallel-mcp] ' + seat + ' 席位不可用：', e);
        }
      }

      if (typeof ctx.slots === 'object' && ctx.slots !== null &&
          typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
        // 两个席位**各自独立注入、各自独立兜底**。宿主版本之间席位集合会变，
        // 一个席位缺席不能连坐另一个：早先两条共用一个外层 try，settings.section
        // 一抛错就把 bundle 详情页配置卡一起吞掉，结果是「两处都看不到」。
        mountSeat('settings.section', {
          name: 'settings.section',
          id: 'dsh-windows-parallel-mcp',
          order: 80,
          priority: 5,
          label: function () { return 'Windows Parallel MCP'; },
          inject: function () { return {}; },
        });
        // bundle 详情页配置卡：keyed 席位，key = 包名（不是行 id）。
        mountSeat('plugins.bundle.config', {
          name: 'plugins.bundle.config',
          key: 'dsh-windows-parallel-mcp',
          inject: function () { return {}; },
        });
      }
    };
    return exports;
  },
});
