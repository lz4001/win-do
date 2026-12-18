// skill/index.js — the bundled `wpm-desktop` skill, registered as its own Cordis row
// (`dsh-windows-parallel-mcp/skill`), the same shape dsh-browser-cdp uses for `bcdp-browser`.
//
// WHY A SKILL AND NOT MORE TOOL DESCRIPTION. The tool description has to stay a contract: what the
// twenty-one actions mean and what each refusal code says. The thing that actually costs turns is the
// PROCEDURE around it — read the frame, bridge client coordinates to screen coordinates through the
// screenshot's screenRect, click in image space, then read the application's own value back instead
// of trusting `effect=reported-by-pattern`. That procedure does not fit in a description a model
// reads on every turn, and rediscovering it per session is exactly the "slow start" it fixes.
//
// EVERY FACT IN THE SKILL WAS MEASURED on this host on 2026-11-30 (see references/recipes.md status
// marks): 999×7 in Calculator through image-space clicks, window move/resize/topmost read back,
// clipboard length-only read, type through both doors, and three cases where a refusal is not a
// failure (restore_failed / launch action_failed / preview unreachable).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** Runtime identity of the skill; the system-prompt section and the docs quote this name. */
const SKILL_NAME = 'wpm-desktop';
const SKILL_PROVIDER_NAME = 'wpm-desktop-bundled-skill';
const SKILL_URL = new URL('../../skills/wpm-desktop/SKILL.md', import.meta.url);
const SKILL_RESOURCE_BASE = {
  kind: 'directory',
  path: fileURLToPath(new URL('../../skills/wpm-desktop/', import.meta.url)),
};

/** Bundled skills use rank 600: on a name collision the lower rank wins, so a user's own copy overrides. */
const BUNDLED_SKILL_RANK = 600;
const SKILL_INVOCATION = { modelInvocable: true, userInvocable: true };
const SKILL_FALLBACK_DESCRIPTION =
  'How to drive a Windows window with the single `wpm` tool: read the element frame, convert '
  + 'screenshot pixels to screen coordinates, click/type through the cheapest door, verify by reading '
  + 'the application\'s own value back.';

/**
 * Split the YAML frontmatter. Only flat `key: value` pairs are recognised (values may be quoted);
 * anything else is skipped rather than guessed at. The newline style is decided from the opening
 * delimiter and reused, so a Windows checkout (git autocrlf → CRLF) does not feed the `---` header to
 * the model as body text.
 * @param {string} source
 * @returns {{ fields: Record<string, string>, body: string }}
 */
function parseSkillDocument(source) {
  const newline = source.startsWith('---\r\n') ? '\r\n' : '\n';
  const opening = `---${newline}`;
  if (!source.startsWith(opening)) return { fields: {}, body: source };
  const closing = `${newline}---${newline}`;
  const end = source.indexOf(closing, opening.length);
  if (end === -1) return { fields: {}, body: source };
  /** @type {Record<string, string>} */
  const fields = {};
  for (const line of source.slice(opening.length, end).split(newline)) {
    const match = /^([A-Za-z][\w-]*):\s*(.*)$/u.exec(line);
    if (match === null) continue;
    const value = match[2].trim().replace(/^(['"])([\s\S]*)\1$/u, '$2');
    if (value !== '') fields[match[1]] = value;
  }
  return { fields, body: source.slice(end + closing.length) };
}

/**
 * Read the document on every discovery, so editing SKILL.md takes effect on the next turn without
 * reinstalling the plugin. A read failure is allowed to throw: the host catches it and logs
 * "provider skipped", which is diagnosable, whereas returning an empty list is not.
 * @param {AbortSignal} [signal]
 */
async function loadSkillDocument(signal) {
  const { fields, body } = parseSkillDocument(
    await readFile(SKILL_URL, { encoding: 'utf8', ...(signal ? { signal } : {}) }),
  );
  return {
    candidate: {
      name: SKILL_NAME,
      description: fields.description ?? SKILL_FALLBACK_DESCRIPTION,
      ...(fields.whenToUse !== undefined ? { whenToUse: fields.whenToUse } : {}),
      invocation: SKILL_INVOCATION,
      provider: SKILL_PROVIDER_NAME,
      source: 'bundled',
      resourceBase: SKILL_RESOURCE_BASE,
      rank: BUNDLED_SKILL_RANK,
      locator: SKILL_URL,
      path: fileURLToPath(SKILL_URL),
      metadata: fields,
    },
    content: body,
  };
}

const skillProvider = {
  name: SKILL_PROVIDER_NAME,
  /** @param {{ signal?: AbortSignal }} [options] */
  async list(options = {}) {
    const { candidate } = await loadSkillDocument(options.signal);
    return [candidate];
  },
  /** @param {{ name: string }} selected @param {{ signal?: AbortSignal }} [options] */
  async get(selected, options = {}) {
    if (selected.name !== SKILL_NAME) return undefined;
    const { candidate, content } = await loadSkillDocument(options.signal);
    return { ...candidate, content };
  },
};

/**
 * The one-line prompt section. It names the skill (so the model can load it) and states the single
 * fact that prevents the most common mistake — that a click report is not a verification.
 */
const PROMPT_SECTION = [
  'A Windows desktop window can be driven through the `wpm` tool.',
  'Load the `wpm-desktop` skill before desktop work: it carries the coordinate contract (snapshot rects are client-relative, screenshot screenRect is the bridge) and the verification rule.',
  'A click report proves the channel returned, not that the application changed — read the application\'s own value back.',
  // 0.25.0: TWO sentences, and the budget is the point -- this text is paid on every turn. The first
  // names the ladder so the model picks a quieter door instead of reaching for takeover; the second is
  // the one distinction a `policy_denied` needs, because retrying it is the default (wrong) reaction.
  // Anything longer belongs in the skill, which is loaded only when desktop work actually starts.
  'Four disturbance levels (L1 system input through L4 silent) are ranked by worstLevel against one policy ceiling, and a policy_denied means pick a quieter door -- never retry the same call.',
].join(' ');

export const name = 'windows-parallel-skill';
export const inject = [];

/** @param {any} ctx */
export function apply(ctx) {
  ctx.inject(['skills'], (skillCtx) => {
    skillCtx.skills.registerProvider(() => skillProvider);
  });
  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.systemPrompt.section({
      name: 'wpm-desktop',
      order: 155,
      text: PROMPT_SECTION,
    });
  });
}
