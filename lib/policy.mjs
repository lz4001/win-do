// win-do 动作策略单一真源：分级/门 与 readonly 放行规则共用同一张表。
// 纯函数，无 IO；server.mjs 与 tests/unit.mjs 共用。

// action -> 级别/门；未列出的动作默认 L3 后台。
export const ACTION_POLICY = {
  windows: { level: 4, door: 'silent' },
  monitors: { level: 4, door: 'silent' },
  status: { level: 4, door: 'silent' },
  snapshot: { level: 4, door: 'silent' },
  screenshot: { level: 4, door: 'silent' },
  liveframe: { level: 4, door: 'silent' },
  get: { level: 4, door: 'silent' },
  wait: { level: 4, door: 'silent' },
  preview: { level: 4, door: 'silent' },
  highlight: { level: 4, door: 'silent' },
  apps: { level: 4, door: 'silent' },
  handoff: { level: 4, door: 'silent' },
  sequence: { level: 4, door: 'silent' },
  clipboard: { level: 4, door: 'silent' },
  activate: { level: 2, door: 'foreground-flash' },
  show: { level: 2, door: 'foreground-flash' },
};

export function readonlyAllowed(action, args) {
  if (action === 'window') return String(args && args.op) === 'get';
  if (action === 'clipboard') {
    const op = String((args && args.op) || 'read').toLowerCase();
    return op === 'read' || op === 'get';
  }
  const spec = ACTION_POLICY[action];
  return !!(spec && spec.level === 4);
}

export function classifyAction(action, args) {
  if (action === 'mouse') return { level: 1, door: 'takeover' };
  if (args && (args.useSystemInput === true || args.takeover === true)) return { level: 1, door: 'takeover' };
  if (action === 'window') {
    return String((args && args.op) || '').toLowerCase() === 'get'
      ? { level: 4, door: 'silent' }
      : { level: 3, door: 'background' };
  }
  const spec = ACTION_POLICY[action];
  if (spec) return { level: spec.level, door: spec.door };
  return { level: 3, door: 'background' };
}