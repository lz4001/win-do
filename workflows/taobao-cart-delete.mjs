// Reusable local workflow: delete the first N items from Taobao cart.
// Run: browser-run.mjs workflows/taobao-cart-delete.mjs --launch --arg count 10
export default async function(ctx) {
  const { browser, sleep, args, log } = ctx;
  const t0 = Date.now();
  const count = Math.max(1, Number(args.count || 10));
  const page = await browser.taskPage('taobao');
  await page.goto('https://cart.taobao.com/', 25000);
  const gate = await page.eval(() => ({
    host: location.hostname || '',
    text: (document.body && document.body.innerText) || ''
  }));
  if (/^(login|sec|captcha)\.(taobao|tmall)\.com$/i.test(gate.host) || /安全验证|滑块验证|人机验证|验证码|访问过于频繁/.test(gate.text)) {
    return { requested: count, deletedCount: 0, stopped: true, reason: 'login_or_captcha', deleted: [], elapsedMs: Date.now() - t0 };
  }
  // wait for cart item rows to render
  for (let i = 0; i < 120; i++) {
    const n = await page.eval(() => document.querySelectorAll('.trade-cart-item-info').length);
    if (n >= Math.min(count, 10)) break;
    await sleep(100);
  }

  const readCount = () => page.eval(() => document.querySelectorAll('.trade-cart-item-info').length);
  const readFirst = () => page.eval(() => {
    const row = document.querySelectorAll('.trade-cart-item-info')[0];
    if (!row) return null;
    const txt = (row.innerText || '').replace(/\s+/g, ' ').trim();
    const p = txt.replace(/\s+/g, '').match(/[¥￥]([\d,]+(?:\.\d+)?)/);
    const title = txt.replace(/^.*?(信用卡支付|官方立减|满\d+|退货宝|7天无理由)/, '').slice(0, 100) || txt.slice(0, 100);
    return { title: txt.slice(0, 120), price: p ? p[1] : '' };
  });

  const deleted = [];
  let error = '';
  for (let i = 0; i < count; i++) {
    const before = await readCount();
    if (before <= 0) { error = `no item at step ${i + 1}`; break; }
    const item = await readFirst();
    const clicked = await page.click(() => {
      const row = document.querySelectorAll('.trade-cart-item-info')[0];
      if (!row) return null;
      return Array.from(row.querySelectorAll('[class*="cartOperationItem--"]'))
        .find(e => (e.innerText || '').trim() === '删除');
    });
    if (!clicked) { error = `delete control not found at step ${i + 1}`; break; }
    const modalReady = await page.waitFor(() =>
      Array.from(document.querySelectorAll('.ant-modal')).some(m => m.offsetParent !== null && (m.innerText || '').includes('删除宝贝')), 4000);
    if (!modalReady) { error = `confirm modal not found at step ${i + 1}`; break; }
    // antd modal has a short scale-in animation; wait until the confirm button settles in place
    await sleep(450);
    const confirmed = await page.click(() => {
      const m = Array.from(document.querySelectorAll('.ant-modal')).find(x => x.offsetParent !== null && (x.innerText || '').includes('删除宝贝'));
      if (!m) return null;
      return Array.from(m.querySelectorAll('button')).find(b => (b.innerText || '').trim() === '删除');
    });
    if (!confirmed) { error = `confirm button not found at step ${i + 1}`; break; }
    const gone = await page.waitFor(`document.querySelectorAll('.trade-cart-item-info').length < ${before}`, 6000);
    if (!gone) { error = `item did not disappear at step ${i + 1}`; break; }
    deleted.push({ index: i + 1, ...item });
    log(`deleted ${i + 1}/${count}: ${item.price} ${item.title.slice(0, 36)}`);
    await sleep(800 + Math.floor(Math.random() * 600));
  }

  // Reload once to read the settled cart badge and remaining first item.
  await page.goto('https://cart.taobao.com/', 25000);
  for (let i = 0; i < 100; i++) {
    const n = await page.eval(() => document.querySelectorAll('.trade-cart-item-info').length);
    if (n > 0) break;
    await sleep(100);
  }
  const after = await readCount();
  const body = await page.text();
  const cartBadge = (body.match(/购物车\s*(\d+)/) || [])[1] || '';
  const nextFirst = await readFirst();
  if (error) throw new Error(`partial ${deleted.length}/${count}: ${error}; deleted=${JSON.stringify(deleted.map(d => d.title.slice(0, 50)))}`);
  return { requested: count, deletedCount: deleted.length, deleted, remainingRendered: after, cartBadge, nextFirst: nextFirst ? nextFirst.title.slice(0, 80) : '', elapsedMs: Date.now() - t0 };
}