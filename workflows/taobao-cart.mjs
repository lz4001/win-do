// Taobao-only local workflow: single search -> local price filter -> detail SKU price verify -> add to cart.
// Run via browser-run.mjs; no screenshot / vision / per-step model roundtrip.
// Safety: Taobao/Tmall domains only, single search page (no keyword/page hammering), paced navigation,
// captcha/login risk stop immediately. Other sites / desktop apps are out of scope for this workflow.
// Args:
//   keyword=水晶摆件  min=50  max=100  count=5
//   mode=search|add   (default search: only collect candidates; add: really add to cart)
export default async function(ctx) {
  const { browser, sleep, args, log } = ctx;
  const t0 = Date.now();
  const keyword = String(args.keyword || '').trim();
  const min = Number(args.min || 0);
  const max = Number(args.max || Infinity);
  const count = Math.max(1, Number(args.count || 5));
  const mode = args.mode || 'search';
  const dry = String(args.dry || '') === '1';
  if (!keyword) throw new Error('missing arg keyword');
  if (!(min <= max)) throw new Error('invalid price range');

  const TAOBAO_HOST_RE = /(^|\.)(taobao\.com|tmall\.com)$/i;
  const BLOCK_TEXT_RE = /安全验证|滑块验证|人机验证|验证码|请按住滑块|访问过于频繁|您的访问过于频繁/;
  const num = (s) => Number(String(s).replace(/,/g, ''));
  const pause = (lo = 500, hi = 900) => sleep(lo + Math.floor(Math.random() * Math.max(1, hi - lo)));
  const cleanTitle = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  // Recommendation streams on detail pages are unrelated ads/feeds; only accept harvested
  // items whose title still contains the keyword's core noun (last 2 chars, e.g. 手套/摆件).
  const core = keyword.replace(/\s+/g, '').slice(-2) || keyword;
  const relevant = (title) => String(title || '').includes(core);

  // Reuse the single persistent Taobao task tab in the logged-in debug Edge window.
  // It is NOT closed per run: no open/close churn, no highlight reset, login state stays in the same tab.
  const page = await browser.taskPage('taobao');

  async function checkBlocked() {
    try {
      return await page.eval((blockSrc, hostSrc) => {
        const u = location.href || '';
        const host = location.hostname || '';
        const text = (document.body && document.body.innerText) || '';
        const loginHost = /^(login|sec|captcha)\.(taobao|tmall)\.com$/i.test(host);
        if (loginHost || /captcha|sec\.taobao\.com|login\.taobao\.com|login\.tmall\.com/i.test(u)) return 'login_or_captcha';
        if (new RegExp(blockSrc).test(text)) return 'risk_control';
        if (host && !new RegExp(hostSrc).test(host)) return 'unexpected_domain';
        return '';
      }, BLOCK_TEXT_RE.source, TAOBAO_HOST_RE.source);
    } catch { return ''; }
  }

  async function extractSearch() {
    return await page.eval(() => {
      const as = Array.from(document.querySelectorAll('a[href*="item.taobao.com/item.htm"],a[href*="detail.tmall.com/item.htm"]'));
      const seen = new Set();
      const items = [];
      for (const a of as) {
        const href = a.href || '';
        const m = href.match(/[?&]id=(\d+)/);
        if (!m || seen.has(m[1])) continue;
        seen.add(m[1]);
        let card = a;
        let price = '';
        for (let i = 0; i < 8 && card; i++, card = card.parentElement) {
          const txt = (card.innerText || '').replace(/\s+/g, '');
          const pm = txt.match(/[¥￥]([\d,]+(?:\.\d{1,2})?)/);
          if (pm) { price = pm[1].replace(/,/g, ''); break; }
        }
        const title = ((a.innerText || a.title || '').trim().replace(/\s+/g, ' ')).slice(0, 120);
        if (price) items.push({ id: m[1], title, price, href: 'https://item.taobao.com/item.htm?id=' + m[1] });
      }
      return items;
    });
  }

  async function detailPrice() {
    return await page.eval(() => {
      const pick = (raw) => {
        const m = String(raw || '').replace(/\s+/g, '').match(/[¥￥]([\d,]+(?:\.\d{1,2})?)/);
        return m ? m[1].replace(/,/g, '') : '';
      };
      const preferred = Array.from(document.querySelectorAll('[class*="highlightPrice"],[class*="priceWrap"],[class*="normalPrice"]'));
      for (const el of preferred) {
        const p = pick(el.innerText || el.textContent || '');
        if (p) return p;
      }
      return pick(document.body.innerText || '');
    });
  }

  async function waitCartReady(timeoutMs = 6000) {
    return await page.waitFor(() => {
      const host = location.hostname || '';
      const txt = (document.body && document.body.innerText) || '';
      if (/^(login|sec|captcha)\.(taobao|tmall)\.com$/i.test(host)) return 'blocked';
      if (/安全验证|滑块验证|人机验证|验证码|请按住滑块|访问过于频繁|您的访问过于频繁/.test(txt)) return 'blocked';
      if (document.querySelector('.icon-taobaojiarugouwuche-xianxing')) return 'ready';
      const btn = Array.from(document.querySelectorAll('button,a,div,span')).find(e => (e.innerText || '').trim() === '加入购物车');
      return btn ? 'ready' : false;
    }, timeoutMs);
  }

  async function harvestRecommendations() {
    const found = new Map();
    const collect = async () => {
      const items = await page.eval(() => {
        const out = [];
        const seen = new Set();
        for (const a of document.querySelectorAll('a[href*="item.taobao.com/item.htm"],a[href*="detail.tmall.com/item.htm"]')) {
          const h = a.href || '';
          const m = h.match(/[?&]id=(\d+)/);
          if (!m || seen.has(m[1])) continue;
          seen.add(m[1]);
          let price = '';
          try {
            const dec = decodeURIComponent(h);
            const pm = dec.match(/"item_price":"([\d.]+)"/);
            if (pm) price = pm[1];
          } catch {}
          if (!price) {
            let card = a;
            for (let i = 0; i < 6 && card; i++, card = card.parentElement) {
              const txt = (card.innerText || '').replace(/\s+/g, '');
              const pm = txt.match(/[¥￥]([\d,]+(?:\.\d{1,2})?)/);
              if (pm) { price = pm[1].replace(/,/g, ''); break; }
            }
          }
          if (price) out.push({ id: m[1], price, href: 'https://item.taobao.com/item.htm?id=' + m[1], title: ((a.innerText || a.title || '').trim().replace(/\s+/g, ' ')).slice(0, 100) });
        }
        return out;
      });
      for (const it of items) {
        const pv = num(it.price);
        if (pv >= min && pv <= max && relevant(it.title) && !found.has(it.id)) found.set(it.id, it);
      }
    };
    await collect();
    await pause(1100, 1600);
    await page.eval(() => window.scrollTo(0, Math.floor(document.body.scrollHeight * 0.65)));
    await pause(1200, 1700);
    await page.eval(() => window.scrollTo(0, document.body.scrollHeight));
    await pause(1400, 2000);
    await collect();
    return [...found.values()];
  }

  async function openDetail(item) {
    await page.goto(item.href, 25000);
    const blocked = await checkBlocked();
    if (blocked) return { blocked };
    const state = await waitCartReady(6000);
    if (state === 'blocked') return { blocked: (await checkBlocked()) || 'login_or_captcha' };
    if (state !== 'ready') return { blocked: await checkBlocked() };
    // Human-like settle before reading or clicking on the detail page.
    await pause(700, 1100);
    const after = await checkBlocked();
    return after ? { blocked: after } : { ok: true };
  }

  async function addOne(item, harvest) {
    const od = await openDetail(item);
    if (od.blocked) return { id: item.id, status: 'blocked', reason: od.blocked, recs: [] };
    if (!od.ok) return { id: item.id, status: 'no_cart_button', recs: [] };
    let recs = [];
    if (harvest) recs = await harvestRecommendations();

    // SKU selection: Tmall/Taobao option groups live in [class*="skuValueWrap--"]. Each group
    // with no isSelected option gets one REAL mouse click on its first enabled option
    // (JS .click() often doesn't commit on Tmall's SKU panel).
    const skuGroupCount = await page.eval(() => {
      const enabled = (x) => (x.innerText || '').trim() && !/isDisabled|disabled/i.test(String(x.className || '')) && !/isDisabled|disabled/i.test(String((x.parentElement && x.parentElement.className) || ''));
      let gs = Array.from(document.querySelectorAll('[class*="skuValueWrap--"]')).filter((g) => g.querySelector('[class*="valueItem--"]'));
      if (!gs.length) {
        const opts = Array.from(document.querySelectorAll('[class*="valueItem--"]')).filter(enabled);
        const seen = new Set(); gs = [];
        for (const e of opts) {
          let group = e.parentElement || e;
          let p = e.parentElement;
          for (let d = 0; d < 4 && p && p.parentElement; d++, p = p.parentElement) {
            const hasOpts = !!(p.querySelector && p.querySelector('[class*="valueItem--"]'));
            const siblingGroups = Array.from(p.parentElement.children).some((ch) => ch !== p && ch.querySelector && ch.querySelector('[class*="valueItem--"]'));
            if (hasOpts && siblingGroups) { group = p; break; }
          }
          if (!seen.has(group)) { seen.add(group); gs.push(group); }
        }
      }
      window.__wdSkuGroups = gs;
      return gs.length;
    });
    const clickedSku = [];
    for (let gi = 0; gi < skuGroupCount; gi++) {
      const st = await page.eval((idx) => {
        const g = (window.__wdSkuGroups || [])[idx];
        if (!g) return { pick: false };
        const enabled = (x) => (x.innerText || '').trim() && !/isDisabled|disabled/i.test(String(x.className || '')) && !/isDisabled|disabled/i.test(String((x.parentElement && x.parentElement.className) || ''));
        const all = Array.from(g.querySelectorAll('[class*="valueItem--"]'));
        const opts = all.filter(enabled);
        if (!opts.length || opts.some((o) => /isSelected/i.test(String(o.className || '')))) return { pick: false };
        return { pick: true, at: all.indexOf(opts[0]), label: (opts[0].innerText || '').trim().replace(/\s+/g, ' ').slice(0, 24) };
      }, gi);
      if (!st.pick) continue;
      const okSku = await page.click(`(window.__wdSkuGroups || [])[${gi}].querySelectorAll('[class*="valueItem--"]')[${st.at}]`);
      if (okSku) clickedSku.push(st.label);
      await pause(500, 800);
    }
    const sku = clickedSku.filter(Boolean).join(' + ');
    if (sku) await pause(650, 1000);

    // Verify the price AFTER selecting a SKU (lowest starting price != actual selected SKU price).
    // SKU price can refresh asynchronously; if the first read looks out of range, re-read once after settle.
    let price = num(await detailPrice()) || num(item.price);
    if (price < min || price > max) {
      await pause(650, 850);
      const p2 = num(await detailPrice());
      if (p2) price = p2;
    }
    if (price < min || price > max) return { id: item.id, price, title: item.title, status: 'out_of_range_on_detail', recs };
    if (dry) return { id: item.id, price, title: item.title, sku, status: 'dry_ready', recs };

    let ok = await page.clickSel('.icon-taobaojiarugouwuche-xianxing');
    if (!ok) ok = await page.clickText('加入购物车', 'button');
    if (!ok) ok = await page.clickText('加入购物车', 'button,a,div,span');
    if (!ok) return { id: item.id, price, title: item.title, status: 'click_failed', recs };

    const success = await page.waitFor(() => /成功加入购物车|已加入购物车/.test(document.body.innerText || ''), 5000);
    if (!success) {
      const afterBlock = await checkBlocked();
      if (afterBlock) return { id: item.id, price, title: item.title, status: 'blocked', reason: afterBlock, recs };
      return { id: item.id, price, title: item.title, status: 'not_confirmed', recs };
    }
    return { id: item.id, price, title: item.title, sku, status: 'added', recs };
  }

  // Single Taobao search page only: do not loop keywords/pages (that pattern triggers risk control).
  await page.goto('https://s.taobao.com/search?q=' + encodeURIComponent(keyword), 25000);
  const searchReady = await page.waitFor(() => {
    const n = document.querySelectorAll('a[href*="item.taobao.com/item.htm"],a[href*="detail.tmall.com/item.htm"]').length;
    return n >= 4 || /安全验证|滑块|验证码|人机验证|访问过于频繁/.test(document.body.innerText || '');
  }, 18000);
  const searchBlocked = await checkBlocked();
  if (searchBlocked) {
    return { mode, keyword, range: [min, max], stopped: true, reason: searchBlocked, added: 0, results: [], elapsedMs: Date.now() - t0 };
  }
  if (!searchReady) {
    return { mode, keyword, range: [min, max], stopped: true, reason: 'search_not_ready', added: 0, results: [], elapsedMs: Date.now() - t0 };
  }
  await pause(900, 1500);
  const allSearchItems = await extractSearch();
  const searchMs = Date.now() - t0;
  let candidates = [];
  for (const it of allSearchItems) {
    const pv = num(it.price);
    if (pv >= min && pv <= max && !candidates.some(c => c.id === it.id)) candidates.push(it);
  }
  log(`search: ${allSearchItems.length} items, ${candidates.length} in range (${searchMs}ms)`);

  if (mode !== 'add') {
    return { mode: 'search', keyword, range: [min, max], candidates: candidates.slice(0, count * 2), allCount: allSearchItems.length, searchMs, elapsedMs: Date.now() - t0 };
  }

  let harvested = false;
  let stopped = '';
  const mergeRecs = (recs) => {
    if (!recs || !recs.length) return 0;
    let n = 0;
    for (const r of recs) {
      if (!relevant(r.title)) continue;
      if (!candidates.some(c => c.id === r.id)) { candidates.push(r); n++; }
    }
    return n;
  };

  // If search produced zero in-range candidates, use the top result only as a seed to read
  // the recommendation stream on its detail page (one detail visit, no extra search request).
  if (candidates.length === 0 && allSearchItems.length) {
    const seed = allSearchItems[0];
    const od = await openDetail(seed);
    if (od.blocked) stopped = od.blocked;
    else if (od.ok) {
      const recs = await harvestRecommendations();
      harvested = true;
      const n = mergeRecs(recs);
      log(`seed-harvest: +${n} candidates`);
    }
  }

  const addStart = Date.now();
  const results = [];
  const tried = [];
  let added = 0;
  for (let i = 0; i < candidates.length && added < count && !stopped; i++) {
    const c = candidates[i];
    const needHarvest = !harvested && candidates.length < count;
    const r = await addOne(c, needHarvest);
    if (needHarvest) {
      harvested = true;
      const n = mergeRecs(r.recs);
      log(`harvest: +${n} candidates`);
    }
    tried.push({ id: r.id, price: r.price, status: r.status });
    if (r.status === 'blocked') { stopped = r.reason || 'blocked'; if (dry) results.push(r); break; }
    if (dry) { results.push(r); if (r.status === 'dry_ready') break; continue; }
    if (r.status === 'added') { added++; results.push(r); }
    log(`${added}/${count} ${r.status} ${r.price || ''} ${cleanTitle(c.title).slice(0, 30)}`);
    // Do not rush between products: stay several seconds like a human reading the page.
    await pause(2500, 4200);
  }
  const addMs = Date.now() - addStart;
  return {
    mode: 'add', keyword, range: [min, max], requested: count, added, results, tried,
    stopped: stopped || null,
    elapsedMs: Date.now() - t0,
    timing: { searchMs, addMs }
  };
}