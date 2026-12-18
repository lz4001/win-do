// cross-window.mjs -- "snapshot without an hwnd" means SEARCH EVERY WINDOW, not "refuse".
//
// WHY THIS IS A MODULE AND NOT SIXTY LINES INSIDE THE TOOL. Two decisions live here and both are worth
// testing without a desktop: which windows are worth reading, and what happens when one of them cannot be
// read. Inside the tool's execute closure neither can be reached by a test, and both are exactly the kind
// of "obvious" code that quietly returns nothing.
//
// THE ORDER IS THE DESIGN. The window list is read ONCE, then each candidate is snapshotted in list order
// until the caller's cap is spent. That is also why the result reports how many windows were actually
// READ: "no match" and "the search stopped at the cap" are different answers and a caller cannot tell them
// apart from an empty element list.
//
// A WINDOW THAT CANNOT BE READ IS SKIPPED AND NAMED. A UIA-less window (a game, a remote desktop surface)
// answers with a refusal; letting that fail the whole search would mean one unreadable window hides a
// control that IS in the next one. So it lands in `windows[]` with its code, and the text formatter prints
// it (`unreadable=...`).
//
// WHAT IS DELIBERATELY NOT HERE. No retry, no reordering by z-order, no "smart" scoring: those would make
// the result depend on timing and would turn "search everything" into "probably find it". The list order
// is the engine's order, and the cap is the caller's budget.

/** How many titled windows one search will read. Six is more than a desktop has of one app in normal use,
 *  and few enough that the aggregate stays one call's cost. */
export const CROSS_WINDOW_MAX = 6;

/** The refusal used when there is no titled window to search at all. */
export const NO_WINDOW = 'no_hwnd';

/**
 * @typedef {{ request: (req: Record<string, any>) => Promise<{ ok?: boolean, refusal?: string, result?: any }> }} WindowClient
 */

/**
 * Aggregate one snapshot per titled window.
 *
 * @param {WindowClient} client the worker client (or a fake in tests)
 * @param {{ maxElements?: unknown, interactableOnly?: unknown, find?: unknown, intent?: unknown }} args
 * @param {{ snapshotMaxElements: number }} settings
 * @param {{ refuseOutOfRange: (v: unknown, lo: number, hi: number, dflt: number, name: string) => number | string }} seams
 * @returns {Promise<Record<string, any>>}
 */
export async function snapshotAcrossWindows(client, args, settings, seams) {
  const max = Number(seams.refuseOutOfRange(args.maxElements, 1, 5000, settings.snapshotMaxElements, 'maxElements'));
  const list = await client.request({ action: 'windows' });
  /** @type {Array<Record<string, any>>} */
  const rows = Array.isArray(list?.result?.windows) ? list.result.windows : [];
  // A window with no title is an invisible tool window in practice; including it would spend the budget
  // on surfaces nobody can name and the caller cannot ask about again.
  const targets = rows
    .filter((w) => w && String(w.hwnd ?? '').trim() !== '' && String(w.title ?? '').trim() !== '')
    .slice(0, CROSS_WINDOW_MAX);
  if (targets.length === 0) {
    const err = /** @type {Error & { refusal?: string, reason?: string }} */ (
      new Error(`${NO_WINDOW}: snapshot with no hwnd searches every window, and there is no titled window to search`)
    );
    err.refusal = NO_WINDOW;
    err.reason = 'snapshot with no hwnd searches every window, and there is no titled window to search';
    throw err;
  }

  /** @type {Array<Record<string, any>>} */
  const elements = [];
  /** @type {Array<{hwnd: string, title: string, matched: number, refused?: string}>} */
  const scanned = [];
  let totalSeen = 0;
  let truncated = false;

  for (const w of targets) {
    if (elements.length >= max) { truncated = true; break; }
    const hwnd = String(w.hwnd);
    const env = await client.request({
      action: 'snapshot',
      hwnd,
      // The per-window cap is the caller's REMAINING budget, so the aggregate never exceeds it.
      maxElements: Math.max(1, max - elements.length),
      interactableOnly: args.interactableOnly !== false,
      find: typeof args.find === 'string' ? args.find : '',
      intent: typeof args.intent === 'string' ? args.intent : '',
    });
    const res = env?.result;
    if (!res || env?.ok === false) {
      scanned.push({ hwnd, title: String(w.title), matched: 0, refused: String(env?.refusal ?? 'unreadable') });
      continue;
    }
    const got = Array.isArray(res.elements) ? res.elements : [];
    totalSeen += Number(res.total ?? got.length) || 0;
    for (const el of got) {
      if (elements.length >= max) { truncated = true; break; }
      // hwnd/windowTitle on every element: an element you cannot act on is a dead end, and the next call
      // (click/type/get) needs the handle. Re-deriving it would cost a round trip per match.
      elements.push({ ...el, hwnd, windowTitle: String(w.title) });
    }
    scanned.push({ hwnd, title: String(w.title), matched: got.length });
  }

  return {
    action: 'snapshot',
    ok: true,
    crossWindow: { scanned: scanned.length, requested: targets.length, windows: scanned, cap: CROSS_WINDOW_MAX },
    elements,
    count: elements.length,
    total: totalSeen,
    maxElements: max,
    truncated,
  };
}
