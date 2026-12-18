# Changelog

**English** · [中文](CHANGELOG.zh.md) · [日本語](CHANGELOG.ja.md) · [한국어](CHANGELOG.ko.md) · [Français](CHANGELOG.fr.md) · [Deutsch](CHANGELOG.de.md) · [Italiano](CHANGELOG.it.md) · [Español](CHANGELOG.es.md) · [Português](CHANGELOG.pt.md) · [Русский](CHANGELOG.ru.md)

## 0.36.0 — 2026-12-16

**MCP description budget + tri-state worker diagnosis + held-input key/drag parity.**

- **[B] MCP description budget.** New `scripts/check-mcp-description-budget.mjs` measures the real `tools/list` over stdio. Hard cap 4,096c (3,200c target); refusal names stay, full summaries and notes move to the new read-only `action=reference`. A shared 34-code inventory (`scripts/lib/refusal-codes.mjs`) drives both gates. Measured: **3,112c** (was 16,222c), with all 21 actions plus reference, 34 code names, four policy levels and the action-count string present.
- **[A] Diagnosis tri-state.** `WorkerClient` records `lastExit {code, signal, stderrLast}`; `action=status` adds mutually exclusive `workerState=never-started|exited-early|registered-and-alive` (exit facts on exited-early) and prints it with the stderr tail. Launch-log rows accept optional `lastExitCode`/`stderrFirstLine`; old rows still read. New `test/diagnosis-tristate.mjs`: 19 assertions.
- **[C] held-input extension.** Both contract docs gain KS-1..KS-4 (`wpm_key` down/up, standalone `up`, `wpm_drag` L4 message door / L1 contract, send-time foreground). `test/held-input.mjs`: 30 → 39 assertions; the 21 BDD mirrors stay unchanged.
- **Trade-off:** 4,096c is the client forwarding cap for MCP tool descriptions; raising the local gate cannot buy delivery. Full detail is one `action=reference` call away. The 3,200c target is met.
- **Known pre-existing failures (not caused by this plan):** `npm test`'s `scripts/check.mjs` stage is red because the machine is on a secure desktop (the `needs_human` probe and host-side dead-hwnd/screenshot assertions fail there) and `docs/release-ledger.md` is stale. `npm run check:size` is not a script in this package. Plan gates are green: `check:desc`, `check:mcp-desc`, `check-mcp-schema`, `bdd:check`, `held-input` (39/0), `diagnosis-tristate` (19/0).

## 0.35.0 — 2026-12-15

**稳定版：0.35.0-rc.0..rc.22 的 23 个预发布全部转正（release CI 绿）；Bdd/TDD/lint 通道随版交付。**

- 新增 flat ESLint 配置与 lint 脚本，lint 从 18 处清零；verify 前置 lint。
- 21 个 .ps1 源文件生成 Gherkin 影子镜像 bdd/src/engine/*.feature，bdd:gen/bdd:check/test:shadow 入 package.json，bdd 入发布清单；test/bdd-anchors.mjs 四条锚点断言；test/engine-coverage-test.ps1 覆盖 decide/mouse-inject/elevate。
- 镜像哈希按 CRLF 到 LF 归一化，跨检出稳定；宿主上界保持 >=0.1.7-0 <0.4.0-0。

## 0.35.0-rc.0 — 2026-12-15

**A flat ESLint config and the lint script land; the pre-existing findings are paid down slice by slice in rc.1-rc.10.**

- eslint.config.js (flat config over scripts and src), eslint / @eslint/js / globals devDependencies, and a lint script.
- The first package-lock.json for this repository locks the lint toolchain.
- 18 pre-existing findings stay for rc.1-rc.10; the release gates (test/check) are green at every rc.

## 0.35.0-rc.1 — 2026-12-15

**scripts/add-ps-bom.mjs is rewritten to the flat config rules, with no behaviour change.**


## 0.35.0-rc.2 — 2026-12-15

**scripts/check-action-count.mjs is rewritten to the flat config rules, with no behaviour change.**


## 0.35.0-rc.3 — 2026-12-15

**scripts/check-host-schema.mjs is rewritten to the flat config rules, with no behaviour change.**


## 0.35.0-rc.4 — 2026-12-15

**scripts/check-ps-bom.mjs is rewritten to the flat config rules, with no behaviour change.**


## 0.35.0-rc.5 — 2026-12-15

**scripts/check-ps-calls.mjs is rewritten to the flat config rules, with no behaviour change.**


## 0.35.0-rc.6 — 2026-12-15

**scripts/check-refusals.mjs is rewritten to the flat config rules, with no behaviour change.**


## 0.35.0-rc.7 — 2026-12-15

**scripts/check-shot-backend.mjs is rewritten to the flat config rules, with no behaviour change.**


## 0.35.0-rc.8 — 2026-12-15

**scripts/check-shots.mjs is rewritten to the flat config rules, with no behaviour change.**


## 0.35.0-rc.9 — 2026-12-15

**Three release and benchmark scripts drop dead locals and never-used initialisers, with no behaviour change.**


## 0.35.0-rc.10 — 2026-12-15

**src/lib/proof-probe.mjs drops its unused locals; the lint gate is now at 0 errors.**


## 0.35.0-rc.11 — 2026-12-15

**docs/release-ledger.md is regenerated against the four sources that define a release.**


## 0.35.0-rc.12 — 2026-12-15

**scripts/gen-bdd-shadow.mjs generates Gherkin .feature shadows from the 21 PowerShell sources.**


## 0.35.0-rc.13 — 2026-12-15

**scripts/bdd-shadow.json lists all 21 source/mirror pairs; mirrored files arrive in rc.14-rc.16.**


## 0.35.0-rc.14 — 2026-12-15

**The first eight shadow mirrors of the engine surface land under bdd/src/engine/.**


## 0.35.0-rc.15 — 2026-12-15

**The second batch of eight shadow mirrors lands under bdd/src/engine/.**


## 0.35.0-rc.16 — 2026-12-15

**The last five shadow mirrors close the 21-file mirror tree.**


## 0.35.0-rc.17 — 2026-12-15

**The generator and the four drifted mirrors normalise CRLF so a checkout hashes identically on every machine. Reordered ahead of the anchor test: an anchor wired before this fix fails on a CRLF checkout (probe: ASSERT-2 hash drift at 16b2ef0).**


## 0.35.0-rc.18 — 2026-12-15

**test/bdd-anchors.mjs asserts the four mirror invariants on hash-stable mirrors and joins the npm test chain.**


## 0.35.0-rc.19 — 2026-12-15

**test/engine-coverage-test.ps1 covers decide / mouse-inject / elevate and joins test:tdd.**


## 0.35.0-rc.20 — 2026-12-15

**bdd/ joins the published file list and verify runs lint before test.**


## 0.35.0-rc.21 — 2026-12-15

**scripts/gen-bdd-shadow.mjs takes a lint pass; generated output is byte-identical.**


## 0.35.0-rc.22 — 2026-12-15

**scripts/test-shadow.mjs plus the bdd:gen / bdd:check / test:shadow wirings land.**


## [Unreleased]

- **`0.33.0` — the version inversion is closed, and the gate can no longer miss it.** `0.32.0` was
  published at 12:58Z and `0.31.0` at 21:02Z, so `v0.31.0` is a *descendant* of `v0.32.0`;
  `git describe` answered `v0.31.0-21-gcd290ef` and the working tree's version had been rolled back
  to `0.31.0`. The five-place consistency arm could not see it — all five places agreed on the wrong
  number. `scripts/check.mjs` now carries `local version is not behind an existing tag`, which reads
  the tags themselves (the one source that cannot be edited into agreement) and refuses a local
  version below the newest tag. `docs/release-ledger.md` records the whole fact chain, including both
  timestamps and both commit hashes, under `## Known anomalies`. `0.32.0` is never reused: it already
  exists on npm with a different tarball.
- **Cross-layer fence** (`cross_layer_conflict`): a write is refused when the browser half acted inside a
  1.2s window, and vice versa. Each side reads the other's audit-log tail; a missing or skewed timestamp
  is NOT a conflict (`lib/cross-layer.mjs`, `test/cross-layer.test.mjs`).
- **Secure desktop** (`needs_human`): a UAC prompt / Ctrl-Alt-Del / the lock screen is a different desktop,
  so actions are refused before any input primitive; `wpm_status` stays exempt and reports `desktop=` /
  `needsHuman=` (`src/engine/win.ps1`, `scripts/check-needs-human.mjs`).
- **Snapshot across windows**: a snapshot with no `hwnd` searches every titled window and stamps each element
  with `hwnd` / `windowTitle` (`lib/cross-window.mjs`).
- **`viaClient` on every audit row**: the MCP client's own name from `initialize`, so a support call is
  attributable in the log (`lib/audit.js`, `test/mcp-stdio.mjs`).
- **Bench**: `npm run bench:self`, plus an ADVISORY tail on `npm run verify` that never changes its exit code.
- **Docs**: the point-inspection parity table with the browser half (§7 of `docs/handoff-contract.md`) and the
  two non-goals (G-05, G-13) stated with their reasons.

Dates are the registry `time` values for each version, not git commit dates — a commit date records
when someone typed, a publish time records when a version became installable, and only the second
one is a promise to anyone installing it.














## 0.31.0 — 2026-12-13

### A frame the owner can see and the model cannot

On the takeover tier the screen now gets an edge rail: a per-monitor frame with a 2px core line, a fading
band, and a ring count derived from that window's DPI. The band breathes while work is happening and stops
when the engine is paused, because a pulsing frame on a paused engine reads as "still working". A capsule
at the top names the state, the action and the abort chord, drawn from the same ten-language table as the
HUD.

The quiet and bounded-flash tiers build **no full-screen layer at all** — structurally asserted, not
promised — because a frame is a disturbance and those tiers are chosen precisely to avoid one.

`markRegion` closes the other half of the same question: `screenshot` can now outline the rectangle it
actually took. The rule is clamp-then-fall-back, a too-thin or off-screen request falls back to the whole
capture and says so, and the outline is excluded from the capture it outlines.

### What building the ledger found

Five surfaces can be up at once and `screenshot` reports which of them a capture overlapped, each with its
exclusion state read back from the window. Writing that ledger turned up a crash that no single layer's
tests could have caught: `[WpmCtl]::Dispatcher` was one field, written by whichever surface started last. A
stop that could not see its own handle reached for it and shut down another layer's message loop. Measured
on this desktop: a bare `Stop-WpmProgress` while the rail was up killed the rail thread and took the process
with it, producing no error output at all — the suite died silently and looked like a hang.

Each layer now owns its dispatcher (`HudDispatcher`, `OvDispatcher`, `ProgressDispatcher`, `RailDispatcher`,
`FlashDispatcher`) and every stop checks its own handle before ending anything. The one exception proves the
rule: the flash calls `CurrentDispatcher.InvokeShutdown()` inside its own pump, which is its own thread's
loop by definition. A gate arm reads all five sources and fails on a shared-slot write, a missing field, or
an unguarded shutdown; all three were mutation-tested.

Two other measured facts are recorded rather than smoothed over. Closing a WPF window does not end
`Dispatcher.Run()` — a self-ending surface has to shut its own loop down or its thread outlives the window.
And the capture-exclusion pixel arm also passes when the WDA call is replaced by a hardcoded 17, because
the card is a layered window and the plugin's own BitBlt backend does not composite those; the readback arm
is the one that proves the mechanism, and both are kept.

`test/rail-test.ps1` ends at **106 assertions**, `test/flash-test.ps1` at 27. `latest=0.31.0`,
`rc=0.31.0-rc.5`.

## 0.31.0-rc.5 — 2026-12-13

### Three layers, one ledger — and the crash that ledger found

Every own surface this plugin draws now appears in the same place. `surfaces` was reporting the marker, the
HUD and the rail; the card and the flash were missing, so a capture covered by our own pixels could still
come back with an empty ledger. The enumeration now lists all five, and an arm asserts it against the set of
layers the engine can actually start — read from `Start-Wpm<Layer>` in the sources, so a sixth layer that
nobody enumerates is a red gate rather than a quiet omission.

**The review found a crash with no error line, and it was not in any one layer.** `[WpmCtl]::Dispatcher` was a
single field, written by whichever surface started last. A stop that could not see its own handle reached for
that field and shut down the *other* layer's message loop: measured here, a bare `Stop-WpmProgress` while the
rail was up killed the rail thread and took the process with it, producing no output at all — which is why
the suite died silently at the end and looked like a hang.

The fix has two halves, and both are asserted. Each layer owns its dispatcher (`HudDispatcher`,
`OvDispatcher`, `ProgressDispatcher`, `RailDispatcher`, `FlashDispatcher`), and every stop checks its own
handle before it ends anything. A self-ending layer is the exception that proves the rule: the flash calls
`CurrentDispatcher.InvokeShutdown()` inside its own pump, which is its own thread's loop by definition. The
gate arm reads all five sources and fails on a shared-slot write, on a missing field, or on an unguarded
`InvokeShutdown`; all three were mutation-tested and each turned exactly that arm red.

`test/rail-test.ps1` grows to **106 assertions**. The new block is the ledger itself: with no layer up the
list is empty and the verdict is `none`; with the card up it is reported with an affinity read from the
window; same for the flash while it exists; and the verdict is `wda-exclude` exactly when every listed
surface reads 17 — the rule, not the machine's current mood. Both capture backends run a full-screen pass
and report which one answered.

## 0.31.0-rc.4 — 2026-12-13

### The flash outlines the rectangle that was actually taken

`screenshot` can now draw what it captured: `markRegion` puts a 2px outline around the rectangle for a
moment, so "which part of the screen did the model get" is answerable by looking instead of by reading
coordinates. Opt-in, because a flash on every capture would be a disturbance nobody asked for.

The interesting half is the region rule, not the drawing. A full-screen capture requests nothing, and a
window capture is clipped by the desktop it sits on, so the outline is clamp-then-fall-back: the requested
rectangle is clipped to the capture, and a sliver too small to be worth drawing (short side under 8px) or
one entirely outside falls back to the whole capture — which is always meaningful, and is **reported** as a
fallback rather than passed off as the request.

The envelope is three phases, not a gradient. A flash is an event: 80 ms wind-up, 120 ms burst, 200 ms
linear fade. One ease-in-out curve would make the burst the middle of a slow swell, which reads as the
screen breathing — the wrong message for a one-shot.

**The window ends itself, and that turned out to have a second half.** Closing the window is not enough:
`Dispatcher.Run()` is a message loop, not a window-lifetime scope, and this window is the runspace's only
one and has no owner, so WPF never shuts the loop down. The timer stopped, the window vanished, and the
thread plus its hwnd lived until the process died — three arms were red for exactly that reason. A
self-ending surface has to be the one that says it is done: it records `FlashEndedAtMs`, then calls
`InvokeShutdown()`. The HUD never needed this because `Stop-WpmHud` shuts it down from the outside.

`test/flash-test.ps1`: 27 assertions across the region rule (clamp, partial, too-thin, too-short, outside),
the envelope (eight samples including a negative elapsed), and the live window (real hwnd, capture-excluded
read back as 17, gone 900 ms later with no hwnd left behind, and a second flash that also ends).

## 0.31.0-rc.3 — 2026-12-13

### The band breathes, and the floor does not

A frame that never moves reads as painted on the glass. A slow sine on the band's alpha is what makes the
rail read as alive — but the **valley** is the design decision here, not the curve. An earlier reference ran
the valley down to 25 and a reader described it as "about to switch off", so this one never goes below 50
and never above 140. The 90-level swing is what makes the motion visible at the screen edge; the floor is
what stops it reading as a fault.

**The breath moves the band layer only.** The double line pair is the visibility floor, and a floor that
breathes is not a floor — so the pair sits outside the band canvas and its opacity never follows. That is
asserted structurally (the breath drives `$band.Opacity`, never the pair) as well as at the two ends of the
curve.

**`paused` does not breathe at all.** Motion means work is happening, and the one state that must not say
that is the one where nothing is. The rule lives in `BreathEnabled(state)` rather than inside the pump,
because a rule that exists only inside a window body cannot be asserted — and an unset state breathes, so a
missing state never freezes the surface silently.

Both ends and the whole period are asserted: peak 140, valley 50, a gap of at least 60, and **no sample in
a full period leaves the 50..140 band** (a curve that dipped between samples would pass the two-end checks
and still flicker). The degenerate inputs are covered too — a negative tick is normalised, a zero period
returns the resting value instead of dividing by zero.

`test/rail-test.ps1` grows to 92 assertions, including the live half: the pump really applies an alpha in
the band and that alpha **moves** between ticks, which is what separates a breath from a constant. Three
red-green pairs recorded: a curve moved into the reference's failing range, `paused` allowed to breathe, and
the breath moved onto the whole canvas (which turns the floor assertion red — the pair dimming with the
band).

## 0.31.0-rc.2 — 2026-12-13

### The capsule says what is happening in words, and the six states have names in ten languages

The rail already says "this desktop is being driven" without being read — that is what a frame buys you.
It cannot say **by what** or **how to stop it**, and those are the two things a person needs. So a capsule
sits top-centre, `capY = span + 18` below the band rather than inside it: a capsule inside the falloff would
be dimmed by the very gradient it sits on, and the one thing this surface must never be is hard to read.
Its width is `min(560, 0.42 × W)`, its height 40, and its radius is `h/2` — a capsule, not a rounded
rectangle. The shadow is six alpha-9 rings rather than one blurred drop shadow, because a single blur on a
capsule this wide reads as a halo.

**The words are table lookups, never literals.** Eight new keys — `bannerLine`, `bannerLive`, and the six
state names — are in all ten tables, and the gate's placeholder-parity arm keeps `{0}`/`{1}`/`{2}` honest
across all of them. That matters here more than anywhere else in this release: the capsule is the only
channel that carries the state to the MODEL as well as the owner, because the rail is excluded from
capture and colour alone cannot cross that boundary. A card that invented its own English would be a
translation that silently stops the day an eleventh language ships.

The six state names are deliberately the same word in eight of the ten tables. That is a decision, not an
omission: `thinking`/`acting`/`handoff`/`preparing`/`paused`/`flash` are terms of art in this product's own
vocabulary, and inventing eight translations for them is a decision nobody has made. The gate requires every
table to be non-empty and non-identical, which is what keeps "eight copies" from quietly becoming "one copy
pasted nine times".

The live dot is a 16 DIP halo at alpha 64 behind an 8 DIP core: the halo is what makes a dot read as
something happening rather than as a bullet character, and its colour is the state colour — the third
redundant channel alongside the band hue and the word.

`test/rail-test.ps1` grows to 75 assertions: the width/height/offset rules read from the window's own
published geometry, the banner naming the action, the state and the chord, all eight keys present and
non-empty in the resolved table, a zh capsule really drawing Han script through the same lookup path, and
the narrow-end arithmetic (at 470 px the capsule still leaves 145 DIP for the words). Three red-green pairs
recorded: a hardcoded banner, a banner with the chord dropped, and a capsule moved inside the band each
turn exactly the arm that names them red.

## 0.31.0-rc.1 — 2026-12-13

### The rail belongs to the takeover, and the surfaces list knows it

The tier gate is now wired end to end. `engine.ps1` writes `[WpmCtl]::HudTier = 'takeover'` **before any
surface exists**, `Start-WpmRail` runs only when the HUD actually came up, and every teardown path sets the
tier back to `quiet`. That last part is the one worth reading: a tier left at `takeover` would make the
next quiet read inherit it and draw a full-screen frame for a call that has nothing to warn about — a
disturbance with no message, which is the exact failure the tier gate exists to prevent.

**The order is deliberate: HUD first, then rail.** The rail's whole job is to say "this desktop is being
driven"; drawing it while the safety surface failed to come up would be a frame around a state nobody can
stop. So a rail that fails to start is a warning, not a refusal — the takeover is still governed by the HUD,
and refusing a perfectly safe action because a decoration did not draw would be the tail wagging the dog.

`Get-WpmSurfaceOverlap` now enumerates the rail as one of our own surfaces. That is not bookkeeping: the
rail covers the whole screen, so before this it was possible for a screenshot to be entirely covered by our
own frame while `surfaces` reported an empty list — "the guardrail reports success while doing nothing",
which is the shape this enumeration was built to make impossible. The verdict for a live rail is
`wda-exclude`, read back from the window like every other surface.

The teardown is one helper (`Stop-WpmRailIfAny`) called from all four paths that stop the HUD — the three
refusal paths and normal completion. It checks that `rail.ps1` was dot-sourced before invoking, because a
quiet-tier call must not pay for loading a module it never used, and calling an undefined function would
turn a safe refusal into a thrown error.

`test/rail-test.ps1` grows to 53 assertions, including the structural ones a screenshot cannot see: a
default tier of `quiet`, the rail in the surface enumeration while it is up and gone from it after the stop,
one rail stop per HUD stop, four tier resets, and the tier written before the first surface exists. Two
red-green pairs recorded: dropping the rail from the enumeration, and dropping the rail stop from the
completion path each turn exactly the arm that names them red. The turn-path gate arm was extended to
require the same two facts from that line, so the rail cannot be quietly orphaned later.

## 0.31.0-rc.0 — 2026-12-13

### The edge rail: a frame that says "this desktop is being driven" without being read

The rail is a new layer — one full-screen window per monitor, fully transparent inside, drawn only in the
**takeover** tier. It is not a bigger HUD and it is not a second progress card. The HUD is anchored in a
corner precisely because a takeover is a cost the owner agreed to pay; the rail makes the opposite trade,
because a frame costs no attention to notice. A quiet read has nothing to warn about, and a frame that was
always there would be wallpaper within a day — which is why the tier gate is `HudTier` (written by the
engine from the decision) and not `HudAction`: gating on the verb label would silently never draw during
a takeover, wrong in the dangerous direction.

**The construction is the decision.** The reviewed draft used concentric rings. Measured, the ring count
has to be recomputed per DPI (one ring per device pixel) or 2 px steps appear at 200%, and the corners
miter into a 45° seam at large spans. So this draws four linear-gradient edge bars plus four radial corner
pieces: continuous by construction, DPI-independent, an eighth of the elements, no seam to hide. The ring
formula survives only as a comment.

**The visibility floor is a pair of lines, not a colour.** The band `#4D7CFE` measures luma 124.8 against a
mid-grey desktop's 128 — a delta of 3.2, i.e. invisible — and no single colour can promise visibility on an
unknown desktop. So a `#96B8FF` α235 line sits inside a `#0B1E46` α235 line: on a dark desktop the light
one wins, on a light one the dark one does. The band is the mood; the pair is the floor. The band itself
follows a cosine to **zero** with no alpha floor — a floor creates a plateau of equal luminance, and the
end of a plateau reads as a line (measured: a floored band without blur jumps 21 levels in one row at its
tail). The whole band is blurred; the line pair deliberately is not, because blurring it turns a delta-168
edge into an even glow.

Sizing is per screen, in DIP: `span = clamp(round(minSide × 0.059), 40, 96)`, computed from that monitor's
own rectangle with its own DPI. A virtual-desktop rectangle would be the wrong input on a multi-monitor
desktop — its min side is the height of the tallest screen and it would size every rail from one number.
`WpmWin::Monitors()` walks the real monitor list and reports the DPI it got, including the 96 fallback, so
"we could not ask" never reads as "it is 100%".

The rail is click-through, never activates, and stays out of alt-tab (`WS_EX_TRANSPARENT | NOACTIVATE |
TOOLWINDOW | TOPMOST`, asserted by readback rather than by the return value). It is excluded from capture,
which is the point — a model reasoning about its own UI instead of the app is the failure this whole line
exists to prevent. The consequence is that colour alone cannot carry a state to the model, which is why
the banner (next rc) also writes the state in words.

`test/rail-test.ps1` starts at 42 assertions: the span rule on four screen shapes plus a nonsense input,
the line-pair luma deltas on a dark and a light desktop (with the rejected single-colour band recorded
next to them), the blend curve's both ends and its degenerate inputs, the monitor enumeration, one window
per screen with all four ex-style bits read back, the capture readback, the pump's own pixel handshake
(band has alpha at the edge, screen centre is fully transparent — a frame, not a tint), and a stop that
really stops. `npm run check` gains a text arm for the two structural promises that a screenshot cannot
see: the cosine reaches zero, and the line pair lives outside the blur. Three red-green pairs were
recorded: an alpha floor, blurring the whole canvas, and adding a line into the band each turn exactly
that arm red.

## 0.30.0 — 2026-12-13

### A task is several calls, so the surface follows the turn

Every release in this line moved one thing up a level. `0.30.0-rc.0` gave the plugin a turn object — what
this session is doing right now, counted outside any single call. `rc.1` let the HUD live for the turn
instead of being built and torn down around each action, so a click-then-type-then-screenshot reads as one
piece of work rather than three flashes. `rc.2`–`rc.5` added the task-level card those two made possible:
off by default, click-through until your own hand opens its lock, placed by arithmetic rather than a drag,
and gone 20 seconds after the turn ends.

Nothing about the safety stance changed. The card is a convenience, not a surface that authorises anything:
turning takeover on does not turn it on, and turning it on authorises nothing. The HUD is still mandatory
for a takeover, still reports the language it actually drew in, and still leaves the model's screenshots
alone — and so does the card, whose `capture-excluded` label appears only when the OS readback says so.

**Two things are worth reading the code for, because they are the failure modes this line was written
against.** First, a cursor the engine moved itself never unlocks the card: the engine compares the live
cursor against the last point it set, 2 px tolerance, and a match resets the hover clock instead of
accumulating it — an agent that parked the pointer on the badge while it worked would otherwise unlock the
surface it is not allowed to unlock. Second, the card's ending is an absolute stamp, not a countdown: a
countdown restarted by every tick is how "20 seconds" becomes "until you restart the plugin".

One limit is recorded rather than smoothed over. The pixel arm that proves no card appears in a full-screen
shot also passes when the WDA call is replaced by a hardcoded 17, because this card is a layered window and
the plugin's own BitBlt backend does not composite those at all. The arm therefore proves the promise; the
readback arm (affinity 17, read from the window) proves the mechanism. Both are kept and the limit is
written next to them.

`latest=0.30.0`, `rc=0.30.0-rc.5`. The 0.31.0 line (edge rail / banner) is carried by
`wpm-edge-rail-visual-layer` and is not part of this release.

## 0.30.0-rc.5 — 2026-12-13

### The card has a home, a setting, and an ending

`progressOverlay` (default **off**) turns the task-level card on; `progressPosition` says where it sits —
`bottom-right`, `bottom-left`, `top-right`, `top-left`, `center`, or `custom`. Both are display settings, so
they live in the always-visible group of the settings card rather than behind the permissions disclosure,
and neither grants anything: the card is a convenience, not a safety surface, and turning takeover on does
not turn it on.

Placement is arithmetic, not a drag, which is what makes six presets testable without moving a real window
six times: `Get-WpmProgressRect` takes the screen box and the card size and returns the rect, including
for a monitor whose origin is negative (this desktop has one — a card placed against the *primary* screen
would land on the wrong one). `custom` is clamped to the desktop and **says so** in `clamped`, because a
position dragged past the edge has to come back rather than disappear.

The ending is a stamp, not a countdown. A turn's card stays 20 seconds after the turn ends; the stamp is
absolute, so the 20 s is 20 s and not "20 s since the last thing that happened", which is how a card that
was supposed to leave stays for the session. The next turn **owns** the surface: its key replaces the
leftover's and `ProgressReplaces` counts the takeover, so "did the leftover get replaced, or did two cards
stack up" is a number rather than an opinion.

The card also stopped being a thing you have to find to close: it is click-through, and the corner badge is
the only part that takes a click. Two measured notes on this release. The pump owns the ex-style bit because
it owns the window — clearing `WS_EX_TRANSPARENT` from another thread is the cross-thread write `hud.ps1`
warns about. And the capture arm is honest about its own reach: a full-screen shot taken while the card is
up contains none of the card's fill, but that also holds when the WDA call is replaced by a hardcoded 17,
because this card is a layered window and the plugin's own BitBlt backend does not composite those at all.
So the arm proves the promise ("no card in the picture the model gets") while the readback arm proves the
mechanism (affinity 17, read from the window). Both are kept and the limit is written down next to them.

`test/progress-test.ps1` grows to 85 assertions: six presets plus the negative-origin and two clamp cases,
the linger boundary (nothing scheduled ≠ expired ≠ expired-at-zero), the turn takeover, and the capture
read through the shot's own scale rather than an assumed 1.0.

## 0.30.0-rc.4 — 2026-12-13

### The card gets out of the way, and the lock opens only for your hand

`progressOverlay` draws a card over the desktop, so the first thing it owes you is that a click meant for
the window underneath still lands there. `WS_EX_TRANSPARENT` is on at creation, and the state the product
reports is the OS's readback of that bit, not the flag it asked for — the same rule the capture guardrail
follows, for the same reason: a surface that says "click-through" while the bit is off is a card your
clicks land on and the model's pass through, which is exactly backwards.

Taking a click is a privilege the card has to be granted, and the grant is a hover. 400 ms on the corner
badge unlocks it: the bit comes off, the close button appears, and the card can be moved or closed. Leave
for 1500 ms and it locks again. The asymmetry is deliberate — opening should feel immediate, closing must
not happen because your hand crossed the corner on its way somewhere else.

**A cursor the engine moved is not your hand.** A takeover calls `SetCursorPos`, so an agent that parked
the pointer on the badge would otherwise unlock the card it is not allowed to unlock. The engine's own
writes are recorded and compared against the live cursor with a 2 px tolerance; a match resets the hover
clock instead of accumulating it, so parking there forever never reaches 400 ms. This replaces the
low-level mouse hook the plan sketched: comparing against the only writer that is ours answers the same
question with no global hook, no thread, and nothing to unhook when the process dies.

Two details that only show up when the window is real. The pump owns the ex-style bit, because it owns the
window — clearing `WS_EX_TRANSPARENT` from the engine's thread is the cross-thread write `hud.ps1` warns
about. And the badge's hit box is published by the pump after the layout runs, so the test that asks "is
the pointer on the badge" reads the rectangle the window actually uses rather than a second, drifting copy
of where the corner ought to be.

`test/progress-test.ps1` grows to 56 assertions, including four red-green pairs: removing the creation bit
turns the at-rest arms red, letting a programmatic move count as hover turns the agent arms red, and never
closing the lock turns the away arms red.

## 0.30.0-rc.3 — 2026-12-13

### The card says which step of the task it is, in the owner's language

`progress.ps1` could open a window; it could not say anything true in it. This release gives the card its
three lines and, more importantly, decides WHERE those lines come from.

They come from the same ten word tables the HUD draws from. Nine keys were added to `strings.ps1`
(`progressTitle`, `stateRunning`, `stateReturned`, `progressBody`, `progressDoneLine`, `shapeRead`,
`shapeWrite`, `shapeTakeover`, `actionOther`), so the key set is now nineteen and every table carries all
of them — the gate that compares tables was written in 0.29.0 precisely so an eleventh place to
translate cannot appear quietly, and it caught this change on the way in.

The composition is a PURE function, `Get-WpmProgressLines`, and its signature is the guarantee: it takes a
word table, an action NAME and three numbers. There is no parameter that carries a caller's string, so a
URL, a selector, a typed sentence or a coordinate pair cannot reach a surface that sits above every other
window and is invisible to the model's own screenshots. The subtitle is derived from the action name
through a fixed table (`click`/`type`/`key` → "acting on a window", `snapshot`/`screenshot` →
"reading"), and an action the table does not know gets the generic word rather than its own name echoed
back. `Set-WpmProgressFromTurn` is the only caller-facing update and it forwards exactly those numbers.

Four arms in `test/progress-test.ps1` hold the line: the title names the step and the state, the subtitle
is the action and not its arguments, the done line replaces the running body, and a card composed from a
realistic call carries no URL, no `host,port` shape and no `SECRET` marker — with the fourth asserted
twice, once against the output and once against the parameter list, because a future string parameter is
exactly how the leak would return. A zh card is asserted to be drawn from the zh table and to have no
English left in its title.

The language resolves once, at start, the same way the HUD resolves it: the pump's runspace cannot call a
function defined outside it, so the tag and the ONE matching table are copied in as data and published as
`ProgressLang` / `ProgressWords`. A card that looked its words up per tick would also be free to change
language mid-life, which would be a new bug rather than a feature.

Nothing here makes the card appear by itself: it is still created only by an explicit `progress` request,
and `status` still carries no progress field. The switch that turns it on arrives with 0.30.0-rc.5.

## 0.30.0-rc.2 — 2026-12-13

### The task-level card exists, and its off state costs nothing

`src/engine/progress.ps1` is a second window beside the HUD, and it is deliberately a **separate file with
a separate lifecycle**. The HUD is a safety surface: it is up whenever an action runs because a takeover
costs the owner their pointer, and it must never be a setting. This card is the opposite -- an optional
convenience that says which step of a longer task is running -- so folding the two into one file would
mean one lifecycle, one switch, and one reason for a bug to be ambiguous. They share the *architecture*
(an STA runspace, WPF, and a `DispatcherTimer` that only reads and writes `[WpmCtl]` fields, because
overlay.ps1 measured a cross-thread `Dispatcher.Invoke` at 1818 ms and sometimes never returning), not
the code.

**Off means off, and the assertion is structural.** Nothing in the file runs unless a caller sends
`action:'progress', on:true`: no runspace, no thread, no window. `test/progress-test.ps1` opens with five
arms that read the state *before* anything is started (no window, no hwnd, no ticks, no affinity attempt),
and `scripts/check.mjs` adds a desktop-free arm that reads the `status` branch (it must carry no progress
field -- a field there would mean the card is always on) and the worker's dispatch (the card may only be
created inside the `progress` case, behind the request's own flag). A switch whose off state still starts
a thread is the failure both arms are written against.

**The corner label is earned by a readback.** The window applies `WDA_EXCLUDEFROMCAPTURE`, reads the
window back, and reveals `capture-excluded` only when the readback is `17`. `SetWindowDisplayAffinity`
can return true and leave the previous value, so its return value is not evidence -- this repository has
already shipped that bug once, and the whole 0.32.0 line exists because of it. `progress-test.ps1`
asserts the readback (`affinity == 17`) rather than the call, and asserts the negative branch too: a build
older than 19041 must report `-1` and must **not** claim exclusion.

The card is `360x240` (clamped to 240..1600, with the size actually used reported back), corner radius 8,
`#191D26` at alpha 238 with a `#75A1DA` alpha-140 border, white text at alpha 255 with a 0.75 px black
shadow, `WS_EX_TOPMOST|WS_EX_NOACTIVATE`, and it is placed in *physical* pixels after reading its real
rect -- WPF's `Left`/`Top` are device independent and did not agree with this desktop at 150%.

Red-green, recorded rather than claimed: deleting the affinity call turns exactly two arms red
(`affinity=-1`); removing `$pump.Start()` turns three red (`ticks=0`, `rendered=False`, and the
after-update tick count); removing every `ProgressHwnd` clear turns `stop: the hwnd is cleared` red with
the leaked handle printed. `test/progress-test.ps1` **27 passed, 0 failed, 0 skipped**;
`test/hud-test.ps1` **78 passed, 0 failed, 0 skipped** (the HUD is untouched by this change and still
reuses its window across a turn); `npm run check` **GATE GREEN**.

Nothing in the engine creates this window yet: `progressOverlay` is the setting, and it lands in rc.5
with the position presets and the linger. Until then the only caller is the test.

## 0.30.0-rc.1 — 2026-12-13

### The HUD lives for a turn, not for a call

Until now every action created a takeover surface and destroyed it: a caller that clicked, typed and then
took a screenshot got three HUDs, three arming phases and three fades for what the owner experiences as
one task. 0.30.0-rc.0 recorded a turn object and forwarded it; this rc makes the engine act on it.

`Start-WpmHud` compares the turn key it was handed with the one the live window carries. Same key means
the same task is still running, so the surface is RESET to `arming` — its own phase, its own elapsed
clock, its own word for the new action — and reported `ready=true, reused=true`. A different key, or no
key at all, stops the old window first and builds a new one. The done path stops the HUD only when no turn
key was supplied, so the pre-0.30 caller and the MCP projection keep the old lifecycle exactly.

**The one risk is why this is a separate rc.** A window that is not torn down carries the previous step's
verdict into the next one: green `done`, a finished fade, a disabled button. The pump therefore cancels the
fade schedule and restores opacity the moment the phase returns to `arming`, and the suite asserts that
sequence rather than the happy path alone — the fade is deliberately driven to 0.0, then the next step is
started, then opacity is read back at 1.0.

**Pixels are unchanged.** This rc adds no visual: the same three tints, the same keycap, the same fade
curve. `hud-test` 78 arms pass (17 new), including "a keyless caller never reuses" and "a new turn never
inherits the old window's counter" — both of which are the ways "reuse" could quietly become "one HUD for
the whole session". The gate grew a text-level arm in its place: it pins the plumbing
(worker → engine → `Start-WpmHud`), the key comparison that guards the reuse, the keyless stop, and the
fact that `hud.ps1` still reads no wall clock — a surface whose pixels depend on the time of day is a
surface every screenshot arm would flake on.

## 0.30.0-rc.0 — 2026-12-13

### A turn object, recorded where nothing can draw it yet

The 0.30.0 line moves the HUD's lifetime from one call to one task, and the progress overlay that follows
needs a number this plugin does not currently have: "step N of this task". This release builds that number
and **nothing else** — it is recorded, forwarded, and read by no engine file. The pixel promise of the
line ("the HUD is byte-identical to 0.29.0") is therefore pinned as a gate arm rather than a promise:
`npm run check` fails the moment an engine file starts reading `turnKey`.

### The host does not hand a tool a turn number

Measured from the shipped `d.ts` rather than assumed:

```ts
ToolExecutionInput = { callId, rootCallId?, name, agent?: { id }, signal }
ToolBatchInput     = { calls, signal, agent?, toolSet?, log?: { turn, step } }
```

The `{turn, step}` pair exists only on the BATCH LOG callback. A single tool's `execute` never sees it.
So the key is built in `lib/turn.js` from what the host does give:

- **`agent.id + rootCallId`** when a root call id is present. Two native calls in one step share a root;
  a new step is a new root. That is the closest observable thing to a turn.
- **`agent.id` plus an idle segment** when it is not. The MCP projection has no host and no `exec` at
  all, so both halves still need a sane answer; the segment rolls over after silence.

A wrong key is the one failure that still looks right — the window opens, the count rises, and it says
"step 7" on the first action of a new task. So `test/turn-test.mjs` asserts the identity rule directly
with a fake clock: same step increments, a new root id resets to one, an idle gap splits the turn, and
`idleMs=0` never splits. `test/plugin-test.mjs` then asserts the same thing one layer up, on the request
the engine would receive, including that a call with **no** `exec` adds no fields at all — an MCP
caller's payload stays byte-identical to 0.29.0.

The object is deliberately content-free: an action NAME and a COUNT, never an argument value, a window
title or a coordinate. The overlay will draw this object, and a screenshot of it must never carry the
owner's text. That is asserted as the object's exact key set, so a field added later has to be added on
purpose.

## 0.29.0 — 2026-12-13

### The HUD speaks ten languages, and the setting has a control

The HUD's words moved into `src/engine/strings.ps1`: ten tables, the same key set in each, every visible
word drawn through them. The zh table is the 0.28.0 text character for character — the language that was
already shipping did not drift while nine more were added — and a hardcoded Chinese literal in the body
is now a gate failure rather than a style question.

`hudLanguage` (default `auto`) picks the table. `auto` resolves through Node's `Intl` in the host
half, which is the only locale source that half has; the resolved tag rides the same worker request as
`takeover`, and the engine reports the language it **actually used** as `hudLang=` in `status`. An
explicit tag is passed through untouched, and a tag the engine does not ship falls back to English and
says so — a setting that asked for Japanese and got English has to be visible, not inferred.

### What this release added to the gate

Two arms in `npm run check`, where before only desktop suites asserted any of this: the TABLES parsed as
text (key sets equal, no empty value, `{n}` placeholders preserved, Han script confined to `zh`/`ja`, no
two tables identical) and the BODY (no drawn Chinese literal). Both were mutation-tested — an emptied
`de.btnDone`, a dropped `de.btnStop`, Chinese pasted into `de`, a literal in the pump — each turning
exactly one arm red. A third arm asserts the wiring that makes "MCP stdio and the bundled form agree"
true: the transport imports `apply()` from `lib/index.js` and defines no locale policy of its own.

`test/plugin-test.mjs` gained the payload arms: a pinned language reaches the worker request verbatim,
`auto` resolves to a bare primary subtag through the exported resolver, and the setting travels on the
same request as the `takeover` flag it belongs to. Reverting the payload line turns two of them red.

### The setting is also a control

`hudLanguage` was resolved and forwarded but had no row in the settings card, so it was reachable only
through `WPM_HUD_LANGUAGE` — a setting the GUI did not have. It now sits in the always-visible group (a
display preference, not a permission), with a description in all ten card languages; the client contract
counts moved with it (24 fields, 22 live). The form suites are what caught the omission: they failed on
the count before anything was written down.

`status` also carries `hudExcluded`/`hudAffinity` and `screenshot` carries `overlayExclusion`/`surfaces`
from the 0.32.0 capture line, which shipped earlier in this ladder; nothing about capture semantics
changed here.

## 0.29.0-rc.3 — 2026-12-13

### The gate the language promise needed, and proof the two forms share one resolution

0.29.0-rc.2 taught the HUD to speak ten languages, but the only things asserting it were
`test/strings-test.ps1` and `test/hud-test.ps1` — two suites that need a desktop and are therefore not
part of `npm run check`. A promise asserted only where nobody looks is how "ten languages" becomes a
claim with no gate behind it. This release adds the gate:

- **The tables** are parsed as TEXT by the gate (no PowerShell required, so CI cannot skip it): ten
  tables, an identical key set in each, no empty value, `{n}` placeholders preserved across every
  translation, Han script confined to `zh` and `ja`, and no two tables identical — a pasted table is
  the specific way ten languages becomes a lie.
- **The body** is checked the same way: `hud.ps1` may quote the old Chinese strings in comments (they
  explain the change), but an assignment that DRAWS one is red.

Both arms were mutation-tested before this release, each mutation turning exactly one arm red: an
emptied `de.btnDone`, a dropped `de.btnStop`, Chinese pasted into `de`, and a hardcoded literal in the
HUD body.

### One resolution, inherited rather than copied

"MCP stdio and the bundled form resolve the language the same way" is a claim about imports, and the
way it silently stops being true is a second copy in the transport — someone adds a locale helper to
the stdio wrapper because importing it "felt heavy". A second gate arm now asserts the wiring as text:
the wrapper imports `apply` from `lib/index.js`, that module defines `resolveHudLocale` and uses it for
`hudLanguage`, and the wrapper itself neither calls `resolveHudLocale` nor touches `Intl`. The arm
self-tests its own extractor, so a reformatted import line says "the extractor is blind" instead of
passing on an empty match.

`test/plugin-test.mjs` gains the payload arms that were missing: a pinned `hudLanguage` reaches the
worker request verbatim, `auto` resolves to a bare primary subtag through the exported resolver, and the
setting travels on the same request as the `takeover` flag it belongs to. Reverting the payload line
turns both arms red — recorded here because an assertion nobody has seen fail is a wish.

### The setting is also a control

`hudLanguage` was resolved and forwarded but had no row in the settings card: a setting reachable only
through `WPM_HUD_LANGUAGE` is a setting the GUI does not have. It is now in the always-visible group
(a display preference, not a permission -- the folded group is where a setting goes to be forgotten)
with its own description in all ten card languages, and the three client contract counts moved with it
(24 fields, 22 live). The form suites are what caught the omission: they failed on the count before any
of this was written down.

## 0.29.0-rc.2 — 2026-12-13

### The HUD asks the process what language it is in, and reports what it used

`hudLanguage` is a new setting, default `auto`. On `auto` the Node half resolves it through **Node's
own `Intl`** — the only locale source that half has: the host's locale is a CLIENT service
(`gen-cordis-inspect-catalog` lists `locale` under CLIENT_SERVICES and `locale/change` under
CLIENT_EVENTS), and this plugin's host half deliberately imports no host values at load time. `Intl` is
in the runtime, needs no injection, and answers the question the setting actually asks.

The resolved value travels `settings → toRequest → worker.ps1 → Invoke-WpmAction → Start-WpmHud` and the
engine reports what it **actually used** as `hudLang=` in `status`, the same way `pauseHotkey` reports
the chord that registered. A setting that asked for Japanese and got English (a typo, an unsupported
tag) is then visible rather than inferred — the engine owns the table list, so it is the side that
decides and the side that says so. An explicit tag is passed through untouched: clamping it here would
make `status` report a language the owner did not choose.

`WPM_HUD_LANGUAGE` maps to it in the MCP half. It is a **string, not an enum**, on purpose: pinning the
ten tags into the settings schema would mean two places to update for an eleventh language and a form
that rejects a tag the engine would have accepted — the same class of bug as version markers that had to
agree in thirteen places.

### The four gates that caught this change

Every one of them failed first, and every failure was a real defect rather than a nuisance:

| gate | what it caught |
| --- | --- |
| `tool schema contract` | `server.json` did not document `WPM_HUD_LANGUAGE` — a settable env var nobody could discover |
| `elevation helper invariants` | a config field with no `WPM_` mapping; also caught the mapping's **type name** (`string` is not the `str` the extractor reads) |
| `jsdoc types` | the new function had been inserted **between** `apply`'s JSDoc and `apply`, so `apply` lost its annotations and 34 implicit-any errors appeared; and `WpmSettings` did not declare the new field |
| `package tarball contents` | `lib/mcp-server.mjs` had a **CRLF shebang** — a scripted edit rewrote the file's line endings, and npm silently drops `bin['wpm-mcp']` on a shebang it cannot parse |

That last one is worth recording: the diff looked like 4092 changed lines when the actual change was 42,
because the whole file had been converted. Restoring LF brought the diff back to its real size, and the
tarball gate went green.

### Assertions

`hud-test: 60 passed`, `strings-test: 51 passed`, `plugin-test: 191 passed`, `npm run check` **GATE
GREEN**. The `hudLang=` field itself is asserted by the existing status arm once the engine reports it;
the language resolution path is covered end to end by the rc.1 arms, which drive `Start-WpmHud` with
`en-US`, `zh-CN` and `xx-YY` and read the pump's own `HudLang`/`HudWords`.

## 0.29.0-rc.1 — 2026-12-13

### The HUD draws from the table, and no Chinese literal is left in its body

`hud.ps1` no longer contains a single human-visible Chinese literal. Every line, hint and button label
now comes from the table that travelled with the window: `WpmCtl.HudLang` and `WpmCtl.HudWords` are
written by `Start-WpmHud` and read by the pump, which does a dictionary lookup and nothing else.

That split is not stylistic. The pump runs in its own runspace — a separate session state where neither
`Get-WpmHudWord` nor the tables exist — so the language is resolved **outside** it (where `strings.ps1`
is sourced) and exactly **one** table crosses the boundary. A scriptblock cannot be marshalled onto that
thread (measured elsewhere in this engine: 1818 ms and sometimes never returns), and passing all ten
tables would let the window change language mid-life, which is a bug rather than a feature.

`W` inside the body mirrors the caller-side contract exactly: a missing key returns the key name, so a
half-loaded table draws `armingLine` on the window — obviously broken, never plausibly wrong.

### Assertions

`test/hud-test.ps1` grows eleven arms, and the two that matter are the ones a "looks translated" review
cannot settle:

- **an English HUD has no Chinese in any word**, read back from the pump's own `HudWords` — not from
  `strings.ps1`, which is a source the window and the test could agree on while the window drew
  something else;
- **a zh-CN HUD is character-for-character what 0.28.0 shipped**, so the language that has been in
  production did not get reworded by the refactor that moved it into a table;
- an unknown language (`xx-YY`) falls back to **English, not to the system locale** — guessing is how a
  Japanese desktop ends up with German;
- and no human-visible Chinese literal remains in the body (the arm scans assignment lines; comments are
  allowed to quote the old strings, because they explain the change).

Red-green: putting `$btn.Content = '取消'` back into the body fails the literal arm with
`assignments=1`; rewording one zh value fails the drift arm. Both restored.

### One instrument fixed while writing the arms

The literal scan was first written with a double-quoted regex, so PowerShell expanded `$btn` before the
regex engine saw it — `The variable '$btn' cannot be retrieved` under `Set-StrictMode`, which turns a
measurement into a crash. Single-quoted patterns now, with the reason recorded next to them.

`hud-test: 60 passed, 0 failed, 0 skipped`.

## 0.29.0-rc.0 — 2026-12-13

### The HUD's words move into a table, ten languages wide

The HUD is the one surface this product shows to a person who is not reading code: *"an agent is about
to use your mouse"*, *"the interrupt key is Ctrl+Alt+X"*, *"returned"*. Those sentences were hardcoded
Chinese inside `hud.ps1`, while this repository ships ten languages of README, INSTALL and CHANGELOG. A
user who read the English README and then saw a Chinese HUD was told two different things about who the
product is for.

`src/engine/strings.ps1` now holds `$WpmHudKeys` (ten keys), one table per language, and
`Get-WpmHudWord -Lang -Key`. The zh values are the strings the HUD shipped before this file existed,
character for character — that is an assertion, not a promise (see below).

Three lookup rules, each chosen for what it does when something is wrong:

- `zh-CN` resolves to `zh`, `pt_BR` to `pt` — by **primary subtag**, so a regional tag does not fall
  through to English;
- an unknown language resolves to `en`, not to the system locale: a caller that has not said which
  language the interface is in gets the language the code is written in, because guessing is how a
  Japanese desktop ends up with German;
- a missing key returns **the key name**, so a half-loaded table shows `armingLine` on screen —
  obviously broken, never plausibly wrong. Silent English fallback would hide the gap; an empty label
  would look like a layout bug.

The file is a `.ps1` table rather than JSON because the window is created inside the HUD's own runspace,
where this file is dot-sourced in the same session that compiles it — no file read at window-creation
time on a locked-down machine, and the same one-file-one-table shape the rest of the engine uses.

### The suite is written to make "ten languages" falsifiable

A word table looks finished the moment it has ten entries. `test/strings-test.ps1` (51 arms) asks the
questions that surviving entries cannot answer, and **each was checked by mutating the table and
watching exactly one arm go red**:

| mutation | arm that caught it |
| --- | --- |
| rename a key in the `de` table | `table 'de' has exactly the declared keys` :: `missing=btnDone extra=btnDoneX` |
| empty a value in the `it` table | `table 'it' has no empty value` :: `empty=btnStop` |
| drop `{2}` from `ru` `activeLine` | `keeps the same placeholders as English` :: `want[{0},{1},{2}] got[{0},{1}]` |
| paste the zh table into `de` | `contains no Han script` **and** `no two language tables are identical` |

The placeholder arm exists because a dropped `{2}` is a limit that never appears in a sentence that
promises one. The "no two tables are identical" arm exists because pasting one table into nine slots
passes every other check in the file — the keys match, the values are not empty, the placeholders
survive — and it is the specific way "ten languages" becomes a lie.

The first version of the Han-script arm was **wrong and this run caught it**: it asserted "no CJK
outside zh", and Japanese legitimately uses Han characters, so a perfectly good `ja` table failed with
`cjk in: armingLine,chordMissing,...`. The arm now asserts the honest pair: zh and ja use Han, the other
eight do not.

`strings-test: 51 passed, 0 failed, 0 skipped`; `npm run check` is **GATE GREEN**; the packaged engine
now carries 16 `.ps1` files.

## 0.28.0 — 2026-12-13

### The interrupt chord is a key, drawn as one

The HUD used to say `中断键 Ctrl+Alt+X 可取消` — a sentence fragment asking the owner to parse a line
while an agent was holding their pointer. It is now a keycap: a 24 px block, 5 px radius, white at alpha
34 over the phase tint with an alpha-64 edge, `Segoe UI 8.5pt Bold`, with the explanation beside it as
plain text. Two channels again — one for the eye, one for the reader — the same reason the phase already
has both a tint and a 5 px accent bar.

The cap is its own visual so its **width can come from the real string**: `FormattedText` measures the
chord in the same typeface the cap renders in, plus padding and border. A hardcoded width fits
`Ctrl+Alt+X` and clips `Ctrl+Alt+Shift+X`, and a clipped key label is worse than no cap at all — it
names a key nobody can press. The pump publishes the width it actually assigned, for the same reason it
publishes the fade opacity: an arm that asserted the formula would still pass with a literal in the
pump, because the test would never see the number the window got.

Visibility follows the phases rather than decorating them:

| phase | cap |
| --- | --- |
| `arming` | shown, hint `可取消` — this is the cancellable window |
| `active` | shown, hint `可中断` — this is when it matters most |
| `done` | collapsed — nothing is held, and a key on screen after the takeover ended invites a press that does nothing |
| no chord registered | collapsed, and the sentence `中断键不可用，请点按钮` stays as text |

That last row is the degraded arm the surface already had, and it is the one this line must not break:
a cap drawn around a key that never registered would be the fake-key failure the whole HUD exists to
prevent.

### Two defects this line found by measuring, not by looking

**The cap drew on top of the message.** The message and the cap are separate visuals and, with no row
assignment, they shared one grid cell — the cap landed over the message's second line. No colour arm can
see that: the pixels are the right colours, just in the wrong place. The grid now declares two rows with
the accent bar and the button spanning both, so the 5 px bar still runs the full height.

**The first overflow arm could not fail.** It read `ActualWidth`/`ActualHeight`, which are the
*arranged* size — a fixed 470×104 window clips rather than grows, so those report the clip instead of
the overflow. Verified by shrinking the window to 40 px tall: the arm stayed green while content was
being cut off. The pump now publishes `DesiredSize` from a `Measure()` pass with an infinite height and
then re-measures against the real constraint; the same 40 px mutation fails with `contentH=74
windowH=40`.

### Assertions

`test/hud-test.ps1` grows eight arms over the two rungs: the pump published a width for the chord it is
showing; that text is the chord that actually registered; the published number equals the measured text
width plus padding within one pixel; the source carries `FormattedText`-driven measurement rather than a
literal; the degraded case shows text with no cap; the grid declares two rows with the message in row 0
and the cap in row 1 and the bar and button spanning both; and the arming content does not overflow the
window in either dimension. Each was checked red-green — a literal `120.0` fails the width arm
(`published=120 measured=57`), removing `SetRow` fails the layout arm, and the 40 px window fails the
overflow arm.

`hud-test: 49 passed, 0 failed, 0 skipped`; `npm run check` is **GATE GREEN**. The three phase colours
and their dominance relationships are unchanged — the pre-existing C18 arms still assert them, which is
what makes this a visual addition rather than a redesign.

## 0.28.0-rc.1 — 2026-12-13

### The cap gets its own row, and the layout gets a measurement

The keycap was drawn in the same Grid cell as the message, so it landed **on top of** the message's
second line instead of under it. That is the kind of defect no colour arm can see: the pixels are the
right colours, just in the wrong place.

The grid now declares two rows — the message in row 0, the cap in row 1 — with the accent bar and the
button spanning both, so the 5 px bar still runs the full height and the button stays centred against
the whole block. The three phase colours and their dominance relationships are unchanged, and the
pre-existing C18 arms still assert them.

### Why the overflow arm had to change its instrument

The first version of "does it still fit" read `ActualWidth`/`ActualHeight`. That cannot answer the
question: those are the **arranged** size, and a fixed 470×104 window clips rather than grows, so they
report the clip instead of the overflow. Verified by shrinking the window to 40 px tall — the arm stayed
green while the content was being cut off.

The pump now publishes `DesiredSize` from a `Measure()` pass with an infinite height, which is the
question actually being asked ("how tall does this content want to be"), then re-measures against the
real constraint so the live layout is untouched. The same 40 px mutation now fails with
`contentH=74 windowH=40`.

### Assertions

`test/hud-test.ps1` grows five arms: the grid declares two rows; the message is in row 0 and the cap in
row 1; the bar and the button span both; the arming content does not overflow the window width; and it
does not overflow the height. Red-green for the row arm is removing the `SetRow` call; for the overflow
arms it is the 40 px window above.

`hud-test: 49 passed, 0 failed, 0 skipped`; `npm run check` is **GATE GREEN**.

## 0.28.0-rc.0 — 2026-12-13

### The abort chord is a key, drawn as one

The HUD used to say `中断键 Ctrl+Alt+X 可取消` — a sentence fragment asking the owner to parse a line
while an agent is holding their pointer. It is now a keycap: a 24 px block, 5 px radius, white at alpha
34 over the phase tint with an alpha-64 edge, `Segoe UI 8.5pt Bold`, with the explanation beside it as
plain text. Two channels again — one for the eye, one for the reader — which is the same reason the
phase already has both a tint and a 5 px accent bar.

The cap is its own visual so its **width can come from the real string**: `FormattedText` measures the
chord in the same typeface and size the cap renders in, plus 16 DIP of padding and border. A hardcoded
width fits `Ctrl+Alt+X` and clips `Ctrl+Alt+Shift+X`, and a clipped key label is worse than no cap at
all — it names a key nobody can press. The pump publishes the width it actually assigned
(`WpmCtl.HudKeycapWidth`) and the text it measured for, for the same reason it publishes `HudOpacity`:
an arm that asserted the formula would still pass with a literal in the pump, because the test would
never see the number the window got.

Visibility follows the phases rather than being decorative:

| phase | cap |
| --- | --- |
| `arming` | shown, hint `可取消` — this is the cancellable window |
| `active` | shown, hint `可中断` — this is when it matters most |
| `done` | collapsed — nothing is held, and a key on screen after the takeover ended invites a press that does nothing |
| no chord registered | collapsed, and the sentence `中断键不可用，请点按钮` stays as text |

That last row is the degraded arm the surface already had, and it is the one this rung must not break:
a cap drawn around a key that never registered would be the fake-key failure the whole HUD exists to
prevent.

### Assertions

`test/hud-test.ps1` grows five arms, all reading the **published** width rather than recomputing it:
the pump published a width for the chord it is showing; that text is the chord that actually
registered; the published number equals the measured text width plus padding within one pixel; the
source carries `FormattedText`-driven measurement rather than a literal; and the degraded case shows
text with no cap. Red-green was run by replacing the measurement with `$keycap.Width = 120.0` — the
"equals the measured width" arm fails with `published=120 measured=57` while the other four stay green.

`hud-test: 44 passed, 0 failed, 0 skipped`.

## 0.32.0 — 2026-12-13

### This plugin's own layers are out of the model's screenshots

`screenshot` captures a rectangle out of the screen. That is deliberate and it does not change: it is
what makes its coordinates the same system a click uses, and it is what makes an occluding window
appear honestly, as a user would see it. The cost of that honesty was that this plugin's own two top
layers — the AI marker and the takeover HUD — landed in the model's pixels, and the marker landed on
exactly the point the model was just discussing.

Both layers now carry `WDA_EXCLUDEFROMCAPTURE` (Windows 10 2004 / build 19041 and later), applied once
when the window is created and **read back from the window**, never trusted from the call's return
value: `SetWindowDisplayAffinity` can return true and leave the previous affinity, so the readback is
the only evidence. `-1` (never attempted), `0` (in the capture) and `17` (excluded) are three different
facts and stay three different facts everywhere they are reported.

Every screenshot now says which of three things happened, and says out loud that third-party windows
are **not** excluded — a guardrail around this plugin's own UI is not a privacy filter, and a model that
read "capture is clean" would misread a window it cannot see:

| `overlayExclusion` | meaning |
| --- | --- |
| `wda-exclude` | every own layer overlapping this rectangle is out of the capture |
| `unsupported-build` | the OS cannot do it, so an overlapping own layer **is** in the picture |
| `none` | no own layer overlapped this rectangle |

`surfaces` lists the own layers measured over the rectangle with the affinity read back from each
window. `status` reports the HUD's standing state as
`hudExcl=capture-excluded|visible-to-capture|not-attempted` plus both raw readbacks, so the question
"is the layer I can see also in the pictures the model gets" is answerable without taking a picture.
**No new refusal code**: the capture still succeeded, and a guardrail that became a refusal would break
every caller on a machine that cannot exclude windows.

### The two things that only a real run could teach

**The build check has to be a static, not a file-scope function.** The marker and the HUD apply their
affinity from inside their own runspaces, where a PowerShell function defined at `win.ps1` file scope
does not exist. The first attempt threw `Test-WpmCaptureAffinitySupported is not recognized` inside the
overlay body and took the whole overlay down — every arm red, including the three ex-style ones that
have nothing to do with capture. `WpmWin.CaptureAffinitySupported()` is a static method, reachable from
every thread, and there is exactly one answer to the question.

**A dropped BOM looks like a broken feature.** Editing `hud.ps1` with a tool that normalises BOMs away
took `hud-test.ps1` from `35 passed, 0 failed` to `17 passed, 12 failed`, with `Start-WpmHud` reporting
`ready=false` and an **empty reason**: PowerShell 5.1 decodes a BOM-less file with the ANSI codepage, the
Chinese literals in a here-string became mojibake, and the here-string is compiled inside the HUD's own
runspace — so the body threw at compile time and the runspace died before it could say why. The
repository's PowerShell-encoding gate catches exactly this and is the reason the failure was diagnosable
at all.

### Assertions

Each rung carries the assertion that fails when it is reverted, and each was checked red-green:

- the marker's affinity readback is `WDA_EXCLUDEFROMCAPTURE` (`WDA_NONE` substituted → red);
- the screen read through the production `CaptureBitBlt` contains no sky-blue at five points over the
  marker's own live rect, **with** the in-process `RenderTargetBitmap` arms as the control that
  separates "excluded" from "not drawing";
- the HUD's readback is `WDA_EXCLUDEFROMCAPTURE` (`WDA_NONE` substituted → red), and the pre-existing
  C18 arms still prove it is painting;
- the overlap measurement reports the marker when it covers the rectangle and **does not** report it
  when parked off screen (intersection test disabled → red with `surfaces=overlay`), and costs under
  5 ms per call;
- `screenshot` carries both fields and the prose says what happened (summary neutralised → red);
- `status` carries `hudExcl=` in one of its three spellings (same neutralisation → red).

`overlay-test: 29 passed, 0 failed`; `hud-test: 39 passed, 0 failed`; `desktop-actions: 44 passed,
0 failed`; `plugin-test: 191 passed, 0 failed`; `npm run check` is **GATE GREEN**.

### One known-red arm, stated rather than hidden

`Show() did not take the foreground` in `overlay-test.ps1` is red on this desktop, and it is red on the
**previous release too** — verified by stashing this line's files and re-running at `HEAD`. Something
else on this machine takes the foreground during the run, more than 1.2 s after the last physical input,
which is outside the arm's own guard window. This release neither causes nor fixes it.

### Release-order correction, visible in the ledger

`0.32.0-rc.1` was published **before** its commit existed, so the packument has no `gitHead` for it and
`docs/release-ledger.md` lists it with the other versions that lack one. From rc.2 on the order is
commit → tag → push → publish, so the packument records what the code was. The rc.1 gap cannot be
repaired without republishing the same version, and it is left visible rather than quietly backfilled.

## 0.32.0-rc.5 — 2026-12-13

### The three states reach the caller — and no refusal code was added

The measurement existed; this rung is about it arriving where the model can see it.

`screenshot` now carries `overlayExclusion` and `surfaces` on **every** capture, the same way
`captureBackend` already does — a field that appears only in the exceptional case is how a silent
substitution looks. `status` carries `hudExcluded`, `hudAffinity` and `overlayAffinity`, because
"is the layer I can see also in the pictures the model gets" is a standing property of the surface and
has to be answerable without taking a picture.

The prose matters as much as the fields. The screenshot summary says which of three things happened,
and it says out loud that **third-party windows are not excluded**: the guardrail removes this
plugin's own layers and nothing else, so an occluding window still appears exactly as a user would see
it. A model that read "capture is clean" would draw the wrong conclusion from a window it cannot see.

| text | meaning |
| --- | --- |
| `capture exclusion: this plugin's own layers (…) are OUT of this capture` | measured `wda-exclude` |
| `capture exclusion: NOT available on this Windows build …` | build predates 19041 |
| `capture exclusion: no own layer overlapped this rectangle` | nothing of ours was over the rect |

`status` prints `hudExcl=capture-excluded|visible-to-capture|not-attempted` — three spellings because
`-1` (never attempted) must not read as "visible". A result from an engine older than this rung prints
the note that the field was not reported, rather than pretending it was fine.

**No new refusal code.** The capture still succeeded; a guardrail that turned into a refusal would
break every caller on a machine that cannot exclude windows.

### Assertions

`test/desktop-actions.mjs` gains two arms on the text the model actually reads: the summary says what
happened to the plugin's own layers, and it never claims third-party windows are excluded.
`test/plugin-test.mjs` gains one on `status` reporting `hudExcl=` in one of its three spellings; both
were checked red-green by neutralising the summary line, which turns each of them red while the rest of
the suite stays green. `desktop-actions: 44 passed, 0 failed`; `plugin-test: 191 passed, 0 failed`;
`npm run check` is **GATE GREEN**.

## 0.32.0-rc.4 — 2026-12-13

### "Is one of my layers on top of this capture?" — asked of the window, at capture time

`Get-WpmSurfaceOverlap` walks this plugin's own two live surfaces and answers which of them intersect a
rectangle, plus what the OS says about their affinity. It runs inside `Get-WpmScreenshot`, **before** the
BitBlt, and both facts ride back on the result as `overlayExclusion` and `surfaces`.

The distinction the helper exists for: **a window existing is not a window overlapping.** The marker
spends most of its life parked at `(-2000,-2000)` and the HUD is destroyed between calls, so a check
that only asked "is the hwnd non-zero" would report an overlap that is not in the picture and teach the
model to distrust its own screenshots. Every condition is a syscall answer — the hwnd is non-zero, the
window still exists, `GetWindowRect` succeeds, and the rect strictly intersects (an edge exactly on the
capture edge contributes no pixel).

`overlayExclusion` carries the three states this feature keeps apart everywhere else:

| value | meaning |
| --- | --- |
| `wda-exclude` | every overlapping surface of ours is out of the capture |
| `unsupported-build` | the OS cannot do it at all, so an overlapping surface IS in the picture |
| `none` | the surfaces are in the capture, or nothing of ours overlaps this rectangle |

The measurement sits on the capture path, so it was given a budget rather than a promise: three syscalls
per live surface, asserted under 5 ms per call.

### Assertions

`test/overlay-test.ps1` grows five arms and the negative half is the one that matters: the marker is
reported when it covers the rectangle; the affinity state says `wda-exclude`; **a marker parked off
screen is not reported** (this is the arm that fails for a "window exists" implementation — verified by
disabling the intersection test, which turns it red with `surfaces=overlay`); the measurement costs
under 5 ms; and the screenshot result carries both fields with `overlayExclusion` in the documented set.
`29 passed, 0 failed, 0 skipped`; `npm run check` is **GATE GREEN**.

## 0.32.0-rc.3 — 2026-12-13

### The HUD leaves the capture too, and the BOM lesson that came with it

`hud.ps1` now applies `WDA_EXCLUDEFROMCAPTURE` at the same point in its life as the marker does — right
after the ex-style bits, before anything else touches the window — and stores the readback in
`WpmCtl.HudAffinity`. The HUD is the layer that says what is happening ("clicking your mouse", the
abort chord, the elapsed seconds); having it inside the model's own screenshot is how a model ends up
reasoning about its own UI instead of the app it was asked to drive.

### What this rung actually caught

After the edit, `hud-test.ps1` went from `35 passed, 0 failed` to `17 passed, 12 failed` — and the
failure looked nothing like the change. `Start-WpmHud` reported `ready=false` with an **empty reason**,
the HUD never got an hwnd, and the fade arms reported `opacity=1` forever. The same file at `HEAD` was
green, so the suspicion was the new code.

It was not the new code. The editor that rewrote `hud.ps1` dropped the file's UTF-8 BOM, and PowerShell
5.1 decodes a BOM-less file with the ANSI codepage (GBK here). The file's Chinese literals became
mojibake **inside a here-string that is compiled in the HUD's own runspace**, so the body threw at
compile time, the runspace died before writing any reason, and `Start-WpmHud` correctly reported "not
ready" with nothing to say. Restoring the BOM brought it back to `39 passed, 0 failed, 0 skipped`.

`scripts/check.mjs`'s PowerShell encoding arm already catches exactly this and did — it is the reason
the rung was diagnosable at all rather than a mystery. It is recorded here because the trap will be
hit again by anyone editing these files with a tool that normalises BOMs away, and the symptom (an
empty `reason` from a runspace that never started) points at the wrong place.

### Assertions

`test/hud-test.ps1` gains the exclusion quartet, all read from the WINDOW rather than from a field we
wrote: the hwnd yields a readable affinity; the affinity is `WDA_EXCLUDEFROMCAPTURE`; the engine's
stored value equals the readback it observed; the derived `HudExcluded` agrees. Red-green was run by
pointing the apply at `WDA_NONE` instead — `the HUD is excluded from capture` fails with
`readback=0 expected=17`, and the restored tree is `39 passed, 0 failed, 0 skipped`.

The pre-existing C18 arms remain the control that keeps this honest: they prove the HUD is still
painting (in-process `RenderTargetBitmap`), which is what distinguishes "excluded" from "not drawing".

## 0.32.0-rc.2 — 2026-12-13

### The marker is excluded from capture, and the readback is what says so

The AI marker is the layer that most needs this: it is parked on the coordinates of the last action,
so it lands in exactly the pixels the model is about to reason about. `overlay.ps1` now applies
`WDA_EXCLUDEFROMCAPTURE` right after the ex-style trio and stores the value the WINDOW reports, not
the value the call returned.

Two things this rung measured rather than assumed.

**The build check has to be a static, not a file-scope function.** The marker applies its affinity
from inside its own runspace, where a PowerShell function defined at `win.ps1` file scope simply does
not exist — the first attempt threw `Test-WpmCaptureAffinitySupported is not recognized` inside the
overlay body, which took the overlay down and turned every arm red (including the three ex-style
ones). `WpmWin.CaptureAffinitySupported()` is a static method, reachable from every thread, and there
is now exactly one answer to the question.

**"Excluded" and "not drawing" produce the same empty screen read.** The new arm reads the marker's
own live rect through `[WpmWin]::CaptureBitBlt` — the production primitive `Get-WpmScreenshot` uses —
and asserts no sky-blue dominance at five sample points. On its own that arm would pass just as
happily if the marker stopped painting, so the in-process `RenderTargetBitmap` arms directly above it
(the ring is painted, and it is sky-blue) are its control. Measured here: affinity readback `17`, and
`0/5` sampled points carry the ring.

### Assertions

`test/overlay-test.ps1` grows the exclusion pair and its control: affinity readback equals
`WDA_EXCLUDEFROMCAPTURE`; the engine's stored field equals the readback it observed; the screen read
contains no sky-blue at five points; and the pre-existing arms prove the window is still painting.
`21 passed, 0 failed, 0 skipped` on this desktop. `npm run check` is **GATE GREEN**.

The `Show() did not take the foreground` arm is red **on the previous release too** (verified by
stashing this rung's three files and re-running: it fails the same way at `HEAD`). Something else on
this desktop takes the foreground during the run and the arm's own `lastInputAgeMs` guard does not
catch it, because the change arrives more than 1.2 s after the last physical input. It is recorded
here rather than papered over: this rung neither causes nor fixes it.

### Release-order correction

`0.32.0-rc.1` was published **before** its commit existed, so the registry has no `gitHead` for it
and the ledger lists it among the eight versions that lack one. From this rung on the order is
commit → tag → push → publish, so the packument records what the code was. The rc.1 gap is not
repairable without republishing the same version, and it is left visible in `docs/release-ledger.md`
rather than hidden.

## 0.32.0-rc.1 — 2026-12-13

### The capture-exclusion primitive, declared but not yet applied

The model's own `screenshot` has always captured a rectangle out of the screen, which is what makes
its coordinates the same system a click uses and what makes an occluding window appear honestly in
the picture. The cost of that honesty is that this plugin's own two top layers — the AI marker and
the takeover HUD — land in the model's pixels, and the marker lands on exactly the point the model
was just discussing.

This rung adds the primitive and nothing else: `SetWindowDisplayAffinity` / `GetWindowDisplayAffinity`
with `WDA_NONE` and `WDA_EXCLUDEFROMCAPTURE` (17), plus `Test-WpmCaptureAffinitySupported`, which
answers `[Environment]::OSVersion.Version.Build -ge 19041`. **No window is excluded by this version.**
That is the point of shipping it alone: the primitive can be read back and asserted before any
behaviour depends on it.

Two things are deliberately absent. `WDA_MONITOR` (1) is not declared — it is the Windows 7-era
"black the window out for everyone" mode and would punch a hole in the owner's own screen, which is
the opposite of the promise. And the affinity is never taken from a call's return value:
`ApplyDisplayAffinity` applies, then reads the window back, and returns `-1` when the readback itself
fails. A window whose affinity cannot be read is a third state, not a success.

`WpmCtl` gains `OverlayAffinity` / `HudAffinity` as `-1` (never attempted) / `0` (`WDA_NONE`, in the
capture) / `17` (excluded), with `OverlayExcluded` / `HudExcluded` as **derived** booleans rather
than a second writer — two sources of truth is how they eventually disagree.

### Assertions

`test/overlay-test.ps1` grows four arms, and they are about the readback rather than about a flag we
wrote: the marker's hwnd yields a readable affinity; that affinity is `WDA_NONE` at this rung; the
derived boolean agrees with the readback; the build supports exclusion. Red-green was run by
changing `WDA_NONE` to `1` — `nothing has excluded the marker yet` fails with `readback=0 expected=1`,
and the restored tree is green again (`21 passed, 0 failed, 0 skipped`). `npm run check` is
**GATE GREEN**, and `scripts/check.mjs`'s PowerShell encoding arm caught the one thing worth catching
here: `win.ps1` lost its BOM on the first edit, and a BOM-less PS 5.1 file with non-ASCII comments is
read as GBK. The BOM is back and the arm is green.

## 0.27.2 — 2026-12-13

### A ledger for the four places a release lives

Every version in this repository is real in four independent places: the npm packument (what people
install), the git tag (what the code was), the release-workflow run (what was verified), and the
GitHub Release (what a human reads). Nothing compared them. That is how `0.25.1` shipped with no
`gitHead` and a red tag run, and how 46 Releases carried an auto-generated `**Full Changelog**` body
that no gate could see.

`docs/release-ledger.md` is now generated from those four sources by `scripts/release-ledger.mjs`
(`npm run ledger`), one row per published version, and `npm run ledger:check` fails when the file
and the sources disagree. The registry is required to build it, so the check arm reports a **named
skip** rather than a failure when the machine is offline — a gate that reddens on a plane is a gate
people learn to ignore.

### What the first run found, stated rather than fixed

- **8 versions carry no `gitHead`**: `0.0.0-stage`, `0.0.1`, `0.5.0`, `0.17.1-rc.1`, `0.17.2`,
  `0.17.2-rc.1`, `0.18.0-rc.1`, `0.25.1`. They were published from outside git; the registry cannot
  say which commit they were, and that is permanent.
- **19 versions have no CI run at all** (hand-published, or tagged before the workflow existed) and
  **13 have a red one**. Those are history; the ledger's job is to stop the next one being invisible.

No contract change: `ACTIONS` is still nineteen, the refusal vocabulary is unchanged, and the
shipped tool surface is byte-identical. This is a measurement release.

## 0.27.1 — 2026-12-12

### The fade and the translucency shipped in 0.27.0; nothing asserted them

0.27.0 moved the HUD's translucency from window-level `Opacity` to a per-pixel alpha on the
background brush, and added `FadeOpacity(elapsed, at, duration)` as the whole fade mechanism. Both
are real, and both were unchecked: `hud-test.ps1` needs a live window and only samples the three
phase colours, so a curve that returned 1.0 forever — a fade that never fades — would have passed
every gate in this repository.

This release adds the missing proof and the missing prose. No contract change: `ACTIONS` is still
nineteen, the refusal vocabulary is unchanged, and every argument surface is byte-identical.

### The curve, asserted without opening a window

`test/fade-test.ps1` (13 assertions, sub-second, no UIA, no P/Invoke) pins the three points the
design names — t=0 → 1.0, half the duration → 0.5, t ≥ duration → 0.0 — plus the monotonicity of the
ramp, the hold before a scheduled fade starts, and the two degenerate inputs the pump can actually
produce: `HudFadeAtMs = -1` (nothing scheduled) and `HudFadeDurMs = 0`. Both must return 1.0 rather
than throw, because a pump tick that throws takes the HUD down with it. The wrapper the HUD calls is
asserted to return the same value as the static method, so the pump cannot drift from what is tested.

### Three arms that read the window the pump actually painted

- **D5** — the window is layered (`AllowsTransparency`), which is what makes a per-pixel alpha legal.
  Published by the pump as `HudLayered`, so the arm reads the applied state rather than the source.
- **The fade reaches the window** — the pump publishes `HudOpacity`, the value it last wrote, so the
  arm cannot pass on a curve nobody applied.
- **The click-through zone** — `ZoneLeft..ZoneBottom` is published at install time, so the arm asks
  "is THIS point click-through" about the rect the window installed instead of one the test guessed.

### The prose caught up

`docs/takeover.md` gains two sections (why the translucency lives on the brush, and why the fade is a
curve the pump owns), and the ten READMEs gain a paragraph naming the alpha channel separation. The
measured number is in both: the old form left glyph cores at luma 206 against a source colour of
218.7, so about thirteen levels of the "text" were the desktop showing through.

### Also in this release

- `npm run test:fade` is a new script, and `test:tdd` now runs it, so the curve is checked in the
  developer loop and not only at release time.
- The `fade` suite joins the shipped `files` list through `test/`, which the tarball already carries.

## 0.27.0 — 2026-12-12

### The HUD fades its surface, not its window — and the test proves it by rendering it

The overlay's translucency was window-level `Opacity`. That blends every pixel the window draws,
glyphs included, so the text took on whatever happened to be behind it: measured on this machine,
glyph core luma 206 against a source colour of 218.7 — about thirteen levels of the "text" were the
desktop showing through. A per-pixel alpha on the background brush fades the body and leaves the text
at full strength. That is only legal once the window is layered, which is what `AllowsTransparency`
asks for; the tint keeps the same visible colour at alpha 238/255 = 0.933, essentially the 0.94 it
replaces.

### The fade is a curve the pump already owns

`FadeOpacity(elapsed, at, duration)` is driven off `HudElapsedMs`, the clock the message pump already
reads, so a caller can ask for the opacity at any point of the ramp without sleeping and a test can
assert the curve exactly. No fade is scheduled by default: the window holds at 1.0 and only leaves
when someone stops it.

### The pixel oracle moved to the thread that owns the visual

`RenderTargetBitmap` must rasterise on the thread that owns the visual, and after capture exclusion
that rasterisation is the only oracle left — measured: under `WDA_EXCLUDEFROMCAPTURE` both the screen
BitBlt and `PrintWindow(..., 2)` return nothing, so the colour assertion would otherwise be reading
black. The request crosses to the HUD runspace as a counter and the answer comes back as two packed
pixels; no scriptblock is marshalled. The window is rendered rather than `$win.Content`, because the
phase tint lives on `$win.Background` and the content grid is unpainted wherever it does not draw.

What this does **not** prove: rendering the visual cannot say the window is on screen. "The human can
see it" stays a separate arm that clears affinity and reads the screen.

### Also in this release

- `scripts/probe-capture-affinity.ps1` — the probe that measured what `WDA_EXCLUDEFROMCAPTURE` does to
  both of this repo's pixel oracles, run before any production file depended on the answer (three arms
  × three reads, 2026-12-06). Four files cite it in their comments; it now ships with them.
- No contract change: `ACTIONS` is still nineteen, the refusal vocabulary is unchanged, and every
  argument surface is byte-identical. This is a rendering and measurement release.

## 0.26.0 — 2026-12-12

**Promotes the `0.26.0-rc.3` line unchanged.**

Nothing in the tree moves: `git diff v0.26.0-rc.3 -- . ':!CHANGELOG*' ':!README*' ':!package.json'
':!dsh.plugin.json' ':!server.json' ':!client.js'` is empty, so the only changes are the version
stamps in the five written places plus this block. What ships is exactly what three release
candidates measured.

### The release in one paragraph

`snapshot` was the right first move and the wrong second one: reading a 71-element frame to learn
whether a Save button is enabled costs ~3.2k characters for a word, and the alternative a caller
reaches for -- retrying the action that preceded it -- is the retry loop this product exists to stop.
0.26.0 adds the two reads that close that gap (`get`: one property of one element, from a closed set;
`wait`: poll a condition instead of sleeping a guess, with `detail=timeout` as an ANSWER rather than
a refusal), one parameter that makes the table narrowable (`snapshot.find`, whose reply echoes
`N of M` so "no such control" cannot be confused with "the filter matched everything"), and one
refusal that ends a silent substitution: a name matching several controls is now `ambiguous_target`
instead of a first-match pick that answered `ok:true` for the wrong control.

### What the three candidates cost, stated plainly

- **rc.1** shipped the drill-down (`root`/`depth`, the `drill` next-step hint, and `retry=` on the
  status line) and hit the description budget on the first CI run. The fix moved the drill prose to
  where every other description lives rather than raising the cap.
- **rc.2** added `get`, `wait` and `find`, and raised the description cap from 8,200c to 8,660c.
  That rise is argued in `scripts/check-description-budget.mjs` and it is the second and last one:
  every parameter description was cut a second time (4,057c -> 3,798c) before the cap moved, and the
  alternative -- moving the refusal-code list into the bundled skill -- was rejected because a caller
  branches on a code before it has any reason to load a skill.
- **rc.3** fixed two defects that rc.2 shipped and only a live window found: `get` and `wait`
  rendered as actions (printing `channel=? level=? door=?` for a call with no channel), and a refused
  read answered as an empty one (`get value = null` for a label that never existed, which reads as
  "the field is empty").

### Contract surface

19 actions, 32 refusal codes, 63 declared refusal cases. `ACTIONS.length` is asserted at nineteen in
`test/schema-test.mjs`, and `scripts/check-action-count.mjs` -- added in 0.25.2 -- derives that number
from `ACTIONS` and the refusal-layer counts from the contract file, so this release's own prose drift
was caught by a gate rather than by a reader.

## 0.26.0-rc.3 — 2026-12-12

### Two defects the rc.2 release shipped, both found by running it

Both were measured on a live window (Everything, hwnd 43048) rather than reasoned about, and both are
the same failure class the rest of this product exists to remove: a call that did not do what the
caller asked, answering as though it had.

**1. `get` and `wait` rendered as ACTIONS.** Neither had a formatter, so both fell through to the
generic tail and printed a capability line for a call that has no channel:

```text
get ok channel=? level=? door=? effect=unverified focusTaken=false proof=insufficient(...)
```

Nothing there is false about the read, and none of it is a question the caller asked. They now render
as reads: `get name = OK` plus the element that was read (`label=3 Button "OK"`), and
`wait element: held after 412ms` plus the observation and the poll count.

**2. A refused read answered as an EMPTY read.** The worker returns `{ok:false, code, reason}` for a
stale label, an unknown property or an ambiguous name, and the renderer ignored `ok` -- so a label
that never existed came back as:

```text
get value = null
```

which reads as "the field is empty". A read that did not happen must not look like a read that found
nothing. Both renderers now check `ok` first and return the refusal code and reason; `wait` keeps its
one deliberate exception -- `detail=timeout` is still `ok:true`, because "it has not happened yet" is
an answer about the world, not a refusal.

Assertions: `test/plugin-test.mjs` gains nine cases across the two defects -- the property and value
are printed, the element is named, NO capability line appears, a refused get is a refusal and never
`value = null`, a held wait reports its elapsed time and polls, a timed-out wait stays `ok:true` with
`detail=timeout`, and an impossible wait is a refusal rather than a timeout. Reverting either renderer
turns its half red.

No action was added or removed: `ACTIONS.length` stays 19 and `check-action-count` confirms all seven
prose faces still say nineteen.

## 0.26.0-rc.2 — 2026-12-12

### Two reads that answer a question the table answers expensively

`snapshot` is the right first move and the wrong second one. Reading a 71-element frame to learn
whether a Save button is enabled costs ~3.2k characters for a word, and the alternative a caller
reaches for -- retrying the action that preceded it -- is the retry loop this product exists to stop.
This release adds the two actions that close that gap, plus one parameter that makes the table
narrowable, and it fixes a silent substitution in the UIA name scan.

**`get` — one property of one element.** Address the element by `label` (from a frame this worker
printed) or by `elementName`, and read one of a closed set: `value`, `bounds`, `name`, `enabled`,
`patterns`, `automationId`, `offscreen`, `controlType`. A control with no `ValuePattern` answers
`value: null` with a note rather than a refusal code -- the read succeeded, the control simply has no
value, and saying so is the answer. `patterns` is the fact a caller needs before choosing an action:
it reports which of the five drivable patterns the element actually exposes, measured rather than
inferred from `ControlType`.

**`wait` — poll a condition instead of sleeping a guess.** Three conditions, all read-only:
`element` (present, and with `state: enabled` also enabled), `window` (title contains a substring),
`idle` (no physical input for `idleMs`). 100ms poll, no backoff, bounded by `timeoutMs` (0-30000).
A condition that never holds is `ok: false` with `detail: timeout` and the elapsed time -- an ANSWER,
not a refusal code, because every refusal in this product names a next step the caller can take and
"it has not happened yet" is a fact about the world. Unknown input age never counts as idle, the same
rule `user_active` uses, so a wait cannot report idle where an action would refuse.

**`snapshot.find` — narrow the table instead of reading it.** A case-insensitive substring over
`Name`, `AutomationId` and `ControlType`. Labels are assigned AFTER the filter, so a number from a
find result still resolves. The reply echoes `find=<needle> (N of M)` because the count is what
distinguishes "no such control" from "the filter matched everything" -- opposite next steps.

**`ambiguous_target` — a name that matches several controls is now refused.** Until this release the
UIA name scan took the FIRST element carrying the requested name and a pattern, then stopped. On a
window with two "OK" buttons that acted on whichever one the accessibility tree yielded first and
answered `ok:true`: a caller that named a control got a different control, with no signal. The scan
is now two passes (collect every match, then decide), the ambiguity is measured on the `Name` arm
only (`AutomationId` is unique by contract), and the answer is a refusal that names the next step --
send the `automationId`, or click by coordinate. The decision table asserts both halves: ambiguity
refuses, a unique match still works.

Assertions: `test/decide-test.ps1` gains three cases (ambiguity, unique match, ambiguity outranks
tree-empty); `test/snapshot-test.mjs` gains two (`find=save (2 of 71)`, and an unfiltered frame
prints no find line); `test/schema-test.mjs` pins the surface at nineteen tools. `check-action-count`
now derives its number from `ACTIONS` and its refusal-layer counts from the contract file, so it
caught this release's own drift before the prose was updated.

Prompt cost: the registered description + schema is 8,462c (~2,351 tokens), up 460c from rc.1. The
cap was raised once for this and the reason is in `scripts/check-description-budget.mjs`: the enum of
nineteen action names is ~250c of registered JSON that cannot be cut, every parameter description was
cut a second time (4,057c -> 3,798c) before the cap moved, and the alternative -- moving the refusal
code list into the bundled skill -- was rejected because a caller branches on a code before it has any
reason to load a skill.

## 0.26.0-rc.1 — 2026-12-12

### Drill into a subtree, and one word that answers "may I retry?"

Two additions, both aimed at the same cost: a caller that has just read a 71-row frame or just been
refused should not have to spend another turn working out what to do next.

**snapshot root=/depth= (drill-down).** A frame can now be rooted at the element behind a label
instead of the whole window, optionally bounded by depth. The subtree walk is a real second walk, not
a filter over the full one -- measured equivalent first (`scripts/probe-subtree-findall.ps1`:
`FindAll(Descendants)` from a subtree root returns exactly the set strictly below it, 34/34
RuntimeId-equal on a static window, and the subtree root never returns itself). Measured saving on a
71-row frame: **7105 chars → 840 chars at depth=1, −88%**. When the cap cuts a walk, the result now
names where to drill next (`drill next: root=7,12`) instead of stopping at "truncated".

**status retry=.** The status line now carries `retry=safe|unsafe|unknown`, computed from the action's
own contract in `lib/disposition.js` rather than guessed from prose. It is about REPEATABILITY, not
permission: a `safe` action can still be refused, and a `click` is `unsafe` because a repeat fires a
second effect -- retrying it is the bug, not the recovery.

Two defects found while building this, both fixed:

- `test/snapshot-test.mjs` still asserted `stale_ref` for three cases; the engine has emitted
  `stale_snapshot` since 0.25.0. Those three arms were red on master and nobody had run them.
  `snapshot-test` is now 32 passed, 0 failed.
- The window walk in `Get-WpmSnapshotTree` now delegates to `Get-WpmSubtreeRows` for BOTH the drilled
  and the un-drilled path. Two walkers would drift: the drill would keep a frame-overlap rule the full
  snapshot had already changed, and only a window with offscreen-but-on-frame elements would show it.

Assertions: `test/disposition-test.mjs` (35 assertions, one per rule plus a coverage arm that fails if
a new action ships without a rule); six new arms in `test/snapshot-test.mjs` pinning the drill
contract at the text layer, so a live-tree drift cannot be mistaken for a regression.

## 0.25.2 — 2026-12-12

### The gate that could not run, and the prose that stopped describing the tool

Two defects, both of the same kind: something that looked green while measuring nothing.

**The client suites could not run where they mattered.** `lib/config.js` builds the settings schema
from the host's schemastery when it is reachable and from a local shim when it is not. Only the
schemastery path implemented `toJSON()`, and both `test/client-surface.mjs` and
`test/client-runtime.mjs` walk the real serialized envelope. On any machine without the peer — which
is every CI runner, by design — the shim was selected, `schema.toJSON` was undefined, and the suite
died with `TypeError` before asserting anything. Release run `48842586596` (tag `v0.25.1`) is red for
exactly this and nothing else. The shim now serializes the same `{ uid, refs }` envelope schemastery
does, built from the same field list, so the form is asserted on both paths instead of one.

**The prose said eleven actions for four releases.** `ACTIONS.length` reached 17 in 0.21.0; the seven
faces that describe the tool (the bundled skill, `package.json`, `dsh.plugin.json`, `server.json`,
`README.md`, `docs/refusals.md`, the shipped skill comment) still said eleven. Nothing failed, because
nothing checked. All seven now say seventeen, and the two layer counts in the refusal dictionary say
18 decision / 12 runtime (+1 retired) instead of 10 / 9.

Assertions: `scripts/check-config-schema.mjs` proves both schema paths serialize the same 23 fields
with the same defaults, and `scripts/check-action-count.mjs` derives the action count from
`ACTIONS` and the layer counts from `src/schema/tools.json#refusals`, so a new action or a new code
turns the gate red until the prose follows. Both are wired into `npm run check`. A third arm runs
`star-version --check` and `bump-version --check`, closing the hole 0.25.1 slipped through: a version
bump that no gate looked at.

Reverting the shim's `toJSON` turns `check-config-schema` red; reverting a face to "eleven" turns
`check-action-count` red; setting `docs/refusals.md` back to 10 turns the layer arm red.

## 0.25.1 — 2026-12-08

### The settings card works in a real GUI: translated, adjustable, readable, L1 visible

Four defects reported from an actual session. All four were real, and the second one was not where
the code review pointed: the card was not reading a wrong key, it was re-checking a flag the Host
had already deleted before sending.

1. **English-only card.** Language detection read document.documentElement.lang and nothing else.
   The Host GUI does not reliably set that attribute, so the detector answered "en" every time and
   the eight-language table was unreachable — a "missing translation" that was really a missing
   detector. It now falls through document.lang, then navigator.languages, then navigator.language,
   then en; an empty tag is skipped rather than ending the search.
2. **Every control was grey.** describe() ships a schema the Host has already filtered with
   volatileForm() and already stripped of meta.volatile with plainSchema()
   (settings/src/schema.ts). The card then required field.volatile per field — asking a question
   whose answer the Host had removed before sending — so all 21 live fields evaluated to disabled.
   Editability is a property of the DOCUMENT (view.writable) now, and a field that reaches the card
   is editable. An unknown applies mode means live, not refused: "I do not know" is not "no".
3. **The text was hard to read.** The card painted no background and its inputs were
   background:transparent, so long consequence paragraphs sat directly on the Host page. The card
   now paints --dsw-alias-bg-l1 with a border, inputs paint --dsw-alias-bg-l2, and descriptions are
   bounded so one field cannot run the length of the panel.
4. **L1 was unreachable.** Follows from 2: policy is a select listing all four rungs loudest-first
   and defaulting to full, but a disabled select is not a choice. With the fields editable it reads
   and writes L1 as intended.

Every fix carries an assertion that fails when the change is reverted (test/client-runtime.mjs,
test/client-surface.mjs), including one that renders a Host-shaped payload — 21 live fields, no
volatile flags — because that is the shape the GUI actually delivers.

### The card speaks the owner's language, and the ceiling now defaults to L1

Two complaints from a real session, both fair:

1. **The form was half-translated.** The card's own chrome (group titles, status pill, buttons) was
   Chinese while all 23 field descriptions came from the host schema, which is English-only — so a
   Chinese user read a Chinese header above 23 English paragraphs and called it untranslated, which
   it was. The card now owns its copy: one table per language for the chrome, the consequence
   summaries and a full Chinese description for every one of the 23 fields, selected from
   `document.documentElement.lang`, then `navigator.language` when the Host does not set it. The host's English description stays as the fallback, so a
   language the table does not cover degrades to English instead of to blank rows.
2. **`policy` was a free text box defaulting to `balanced` (L2).** Reaching L1 — the rung the
   product is built around — required hand-typing the exact string `full` into an unlabelled text
   field, and nothing on the card said the four values were values at all. `policy` is now a
   `<select>` listing all four rungs loudest-first, each labelled with its level number and what it
   permits, and the default is `full`: L1 system input is the ceiling out of the box.

   This widens which actions are ELIGIBLE, not which ones run unattended. The gates are untouched —
   `takeoverAllowed`, `keyInjectAllowed`, `mouseInjectAllowed` and `appLaunchAllowed` are all still
   false, and `requireSystemInputApproval` still asks each time — so the safety boundary is still the
   four switches, not the ceiling. What the old default bought was one settings-page visit before the
   owner's own machine would do what the owner asked; what it cost was that L1 read as unavailable.


### The settings panel is a real form again — two independent faults, both fixed

The settings card has been a read-only pill (`enabled (host-side, read-only)`) for two releases while
the host had a working form seam the whole time. Two faults, each sufficient on its own, produced it:

1. **The browser half never loaded at all.** `package.json` declared `dsh.client` (`platform: web`)
   but exported no `./client`. The host's client-modules scan treats that as a hard error —
   `clientExportOf` returns undefined and `resolveMeta` throws `declares dsh.client but exports no
   "./client" bundle` — so the bundle was never served. Not even the static card came from this
   package; what users saw was the absence, and it read as "the plugin has no settings". A survey of
   the profile's 41 client rows found this package to be the only one missing the export.
2. **The namespace was the package name, not the Loader row id.** `SettingsForms.describe()` keys
   every descriptor by `entry.options.id`, and this bundle's row is `id: windows-parallel` while the
   package is `dsh-windows-parallel-mcp`. Anything reading the package name resolves to nothing
   forever. `SETTINGS_NS` now equals the row id, with the row id read from `cordis.patch.yml` rather
   than restated, so the two cannot drift apart again.

With both fixed, the card renders the 23 settings as real controls:

- **常规 (10)** always visible: `enabled`, `settleMs`, `requestTimeoutMs`, `powershellPath`, `overlay`,
  `logWorkerStderr`, `snapshotMaxElements`, `screenshotMaxWidth`, `shotsKeep`, `policyIdleMs`.
- **高级 · 放权 (11)** folded behind a disclosure, each row carrying a one-line statement of what that
  switch authorises: `policy`, `takeoverAllowed`, `keyInjectAllowed`, `mouseInjectAllowed`,
  `elevationHelper`, `takeoverMaxMs`, `takeoverArmMs`, `appLaunchAllowed`, `appLaunchAllow`,
  `appConsentMode`, `appConsentAllow`.
- **审批 (2)** its own section: `requireSystemInputApproval` and `mcpSystemInput`. Turning the first
  one off raises a warning that the audit line will record `unapproved=true`, because silence is not
  consent.

There is deliberately **no one-click "enable L1" control**: `config.js` separates the five switches
because they answer four different questions, and a single button would undo that.

Reads go through the host's shared describe mirror (one snapshot drives every control), writes through
`configForms.get(ns).mutate(ops, revision)` with the revision the editor read. Where the host offers no
`configForms` — TUI, headless, older lines — the card degrades to the original description plus the
reason and a copyable bundle-patch snippet instead of rendering an empty form.

Defaults are untouched: `policy=balanced`, all five L1 switches `false`,
`requireSystemInputApproval=true`. Form B (MCP stdio) still reads only environment variables.

Assertions: `test/client-surface.mjs` (41 assertions) pins the manifest export, the row-id namespace,
group coverage of all 23 fields, every render branch, the absent unlock shortcut and the degradation
copy. `test/client-runtime.mjs` (26 assertions) loads the shipped `client.js` through a stub
`ModuleLoader`, runs `apply()` against a stub ctx, and asserts both seats register, the `configForms`
probe fills the handle, and the card renders 23 labelled rows with 21 enabled controls — and no
fallback. Both were proven destructive: reverting the export, the namespace, the probe, or the form
itself turns each red.
### The two seats were coupled — one missing seat took the card off both surfaces

`settings.section` and `plugins.bundle.config` were registered inside one `try` block. If the first
seat was absent — a host line whose settings slot set differs, or a rejected registration — the second
registration never ran, so the card vanished from the settings panel **and** the plugin detail page at
the same time. That is exactly the "both surfaces are dead" report.

Each seat now mounts through its own guard: an absent or rejected seat is logged with its own name and
the other seat still registers. Verified in both directions — a throwing `settings.section` leaves
`plugins.bundle.config` registered, and the reverse.

Assertions: `test/client-runtime.mjs` gained two cases (`28 assertions` total) that mount the bundle
with one seat deliberately throwing. Reverting to the shared `try` turns the first one red
(`a missing settings.section seat still registers plugins.bundle.config`).

## 0.25.0 — 2026-12-07

### The authorization axis is now the four-level disturbance ladder

0.24.0 gated actions on a four-NAME tier ladder (`readonly < quiet < flash < takeover`). 0.25.0 replaces
that axis with the official numbered disturbance levels, 1 loudest through 4 silent:

| level | cost | actions |
|---|---|---|
| L4 silent | no cursor, no focus | reads, message-door click/type, background scroll/hover, clipboard |
| L3 restore | changes what you see, never takes focus or the cursor | window minimize/restore/move/resize/topmost |
| L2 focus | one self-reversing foreground flash | UIA-pattern-routed click/type/focus/scroll |
| L1 system | real cursor, real keystrokes, mouse injection | takeover click/drag, `key`, `mouse` |

Every action declares `level` (what it usually costs) **and** `worstLevel` (the loudest it can fall back
to). `policy` names the loudest level permitted and is checked against **worstLevel** — fail closed. A
result reports the `level` and `door` that actually ran, so "what was asked" and "what happened" stay
distinguishable. The four settings values are unchanged; their meaning is now "the loudest level allowed".

### Three behaviour changes to expect on upgrade

1. **`window` is now L3, so `quiet` permits it.** The old ladder classified window ops as `flash`
   (L2-equivalent) and `quiet` refused them. L3 is quieter than L2, so the same setting now allows a
   minimize/restore/move/resize/topmost. This is a deliberate loosening in exactly one place.
2. **`stale_ref` is retired and split.** A superseded snapshot generation is `stale_snapshot`; a
   `shotId` the retention policy dropped (or `space:"image"` with no `shotId` at all) is
   `stale_screenshot`. The old name stays in the contract table as a documented migration entry so a
   prompt that still carries it can find where it went, but nothing emits it any more.
3. **L1 needs a human the first time.** `key`, `mouse` and a takeover click/drag now go through a
   one-time system-input approval (`ctx.get('approval')`), latched per agent: one grant widens L1 for
   that agent, one denial closes it and is not re-asked. A host with no approval seam answers
   `approval_unavailable` rather than silently allowing. L1 is refused outright inside any delegated
   subagent (`subagent_denied`) regardless of settings.

### Six new actions, all level-admitted

`scroll` (L4 message door, L2 UIA Scroll fallback), `hover` (L4: a pointer report, never moves the
cursor), `key` (L1: press/down/up with a VK table and modifiers), `drag` (L4 message door first, L1
real-cursor drag otherwise), `mouse` (L1 down/up only, in the new `mouse-inject.ps1` — the single file
allowed to name `MOUSEEVENTF_*`), and `sequence` (a batch executed step by step, judged by its loudest
step, stopping at the first refusal and reporting `completed[]`/`refusedAt`).

New gates, all default OFF so an upgrade cannot start synthesising input on its own: `mouseInjectAllowed`,
`appConsentMode` (`off|allowlist`), `appConsentAllow`, `mcpSystemInput`; plus
`requireSystemInputApproval` which defaults ON, because the absence of a consent service must not read as
consent. Environment equivalents: `WPM_MOUSE_INJECT_ALLOWED`, `WPM_REQUIRE_SYSTEM_INPUT_APPROVAL`,
`WPM_APP_CONSENT_MODE`, `WPM_APP_CONSENT_ALLOW`, `WPM_MCP_SYSTEM_INPUT`.

### Occlusion and drift are checked only where they can be wrong

`window_obscured` fires **only on L1**: a real cursor click on a point covered by another window lands on
that window. The message door and the UIA element route never hit-test a pixel, so they are not filtered —
refusing them would be a false positive on the cheapest and most common path. `window_changed` compares a
snapshot's rect and title fingerprint against the window at action time; the foreground is deliberately
excluded, because alt-tabbing does not move a control.

### Prompt cost: +~450 tokens per registered turn

The registered description grew from 6,400c to 8,200c (~1,671 → ~2,228 tokens) to carry six actions,
eight parameters and eleven refusal codes. A ladder the caller cannot see is not a ladder. **If a
deployment cannot pay that**, the cheaper alternative is to stay on `policy:"balanced"` and trim the L1
paragraph from the description: the L1 gates still hold, only the model's awareness of them shrinks.

### The gates grew with the contract

`check-policy-table` now compares three level tables (contract / host / engine) with seven self-test
mutators; `check-refusals` scans `lib/index.js` and `lib/approval.js` as well as the engine, because the
new gates live in the host half, and it understands a `retired` code; the description budget was raised
with its measurement recorded next to the number.
## 0.24.1 — 2026-12-07 · star footer version derived at build time

- The footer version is no longer hand-maintained: scripts/star-version.mjs reads package.json at prepack time and rewrites every literal, fixing footers that still showed 0.17.2-rc.1.

## 0.24.0 — 2026-12-05

**Promotes the `0.24.0-rc.0` line unchanged.**

The privileged helper is now measured against a real High-IL window rather than against a Medium-IL
stand-in, and that one arm earned its keep: it exposed a start-up connect race and a spent-pipe-instance
exit, both of which killed a consented High-IL process within a second of it coming online. The accept is
posted before the slow start-up work, every pipe give-up path rebuilds the instance instead of retrying a
dead handle, every exit path writes its own audit reason, and a crash writes its line number and stack
beside that log because a `-Verb RunAs` child has nothing else to talk through. The lifetime tests no longer
accept "the process is gone" as proof — they require the reason, which is what the old assertions could not
tell apart for two releases.

Also ships: the README "Elevated targets" section with its ten-language body driven by
`scripts/sync-readme-body.mjs`, and a host schema fix without which the plugin failed to activate at all
(`imageRef` needed an explicit `additionalProperties`).

Evidence: `npm run test:elevation:live` 50/0 (a click delivered into an elevated Task Manager, followed by
`parent_gone` within a second of the worker leaving), `npm run test:elevation` 47/0, full desktop gate green,
`plugin-test` 138/0, `worker-smoke` 43/0, `verify-install` PASS. `elevationHelper` remains off by default.

## 0.24.0-rc.0 — 2026-12-05

**The elevated arm ran for the first time, and it found two reasons for a privileged process to disappear.**

`npm run test:elevation:live` is the only arm that tests the integrity boundary itself — it needs a human at
the console to approve one UAC dialog — and the moment it ran it reported the helper coming online at
`il=high` and leaving in the same second with no exit reason. Elevation was never the problem: the audit
shows a real click delivered into Task Manager once the two pipe defects below were fixed.

1. **A client that attaches while the helper is still starting killed it.** `CreateNamedPipe` makes the name
   live, and between that and the first `BeginWaitForConnection` sit the integrity read, the script's own
   SHA-256, the audit append and two console writes. A client that lands in that window leaves the instance
   CONNECTED, `ConnectNamedPipe` cannot wait for a connection that already happened, it fails with Win32 233,
   and the uncaught error takes down a High-IL process the owner paid a consent dialog for. The launch path
   holds a pending connect across the whole start-up, which is why the elevated arm hit it nearly every time.
   The accept is now posted immediately after the instance is created, before any of that.
2. **A pipe instance is spent once its client hangs up first.** `DisconnectNamedPipe` throws the same 233
   after the other end's last handle closes — which is exactly what a liveness probe does — and no retry on
   the same handle returns it to listening. The 0.23.0 answer ("count three failures, then exit") therefore
   killed the helper after three successful probes. Every give-up path now rebuilds the instance under the
   same name and the same DACL, and only a failed rebuild is terminal (`reopen_failed`).
   `GetNamedPipeHandleState` is gone from the helper: measured on a server-side handle it answers
   "unreadable" even with a client attached, so readiness now comes from `GetNamedPipeClientProcessId`.

Two things had to exist before any of this could be seen. A crash now records the full error record,
including the script line, to `%LOCALAPPDATA%\wpm\elevation-crash.txt`, because a `-Verb RunAs` child has no
redirectable streams and a hidden window has no console to scroll back to; and every exit path in the accept
loop writes its own `outcome=`, which `check-elevation.mjs` now asserts by name. The lifetime cases in the
test suite previously asserted only that the process disappeared — a crash satisfied them, which is how this
race stayed green through two releases. They now require the reason: `parent_gone` for the orphan arm,
`idle_*` for the budget arm, and no crash code in either.

Also in this release, unrelated to elevation but found by the same install-and-run check: the output schema's
`imageRef` node declared no `additionalProperties`, which the host's schema compiler now rejects at
`defineTool()` — the tool was not registered and **the plugin did not activate at all**. Fixed, with a fifth
arm in `check-host-schema.mjs` that walks output schemas for bare object nodes and self-tests against the
shape that actually failed. The README gains the "Elevated targets" section and the `elevationHelper`
settings row, propagated to the nine translated bodies by a new `scripts/sync-readme-body.mjs` rather than by
ten hand copies.

Evidence at the rc: `npm run test:elevation:live` **50/0** including `action=click hwnd=525586 outcome=ok`
against an elevated Task Manager, `npm run test:elevation` 47/0 without UAC (new early-connect regression
case: a probe loop running from before the process exists must leave the helper serving twenty round trips
and still answering a frame), full desktop gate green — `plugin-test` 138/0, `worker-smoke` 43/0,
`proof-window` 48/0, `overlay` 16/0, `marker-e2e` 10/0, `uia-click-truth` 12/0, `mcp-stdio` 38/0 — and
`scripts/verify-install.mjs` PASS. With `elevationHelper` off, the default, nothing in this file changes
behaviour.

## 0.23.0 — 2026-12-05

**Promotes the `0.23.0-rc.1` line unchanged.**

`window` is the fourth verb the elevated helper serves, and it is the surface where the kernel gives no
error at all: a cross-integrity `ShowWindow`/`SetWindowPos` returns `true` while the window stays put. The
engine now measures the target's integrity before attempting the op instead of inferring it from a
read-back that disagrees. The rc line also fixed two lifetime defects that 0.22.0 had shipped with -- the
idle self-destruct was comparing a variable with itself and could never fire (PowerShell names are
case-insensitive, so `$idleMs = <elapsed>` was writing the `$IdleMs` parameter), and one benign client
disconnect could end the accept loop and leave the worker reporting `helper_absent` for the rest of the
session. Both are now measured rather than documented. With `elevationHelper` off, the default, every
action behaves as in 0.22.0.

Evidence at the rc: `npm run test:elevation` 41/0 (real `minimize`/`restore` across a process boundary
graded by `IsIconic`, an unadvertised op refused by name, a child handle refused as a window target, a
resized frame rejected by the signature, the helper required to exit on its idle budget with its parent
alive, twelve bare connects required to leave it serving, and the worker's and the helper's independent
digests of the helper script required to agree), `plugin-test` 138/0 with five cases pinning the `status`
pair `elevationHelper=on` against `elevHelperOnline=false`, `desktop-actions` 42/0 for the ordinary window
path, `decide-test` 28/0, `worker-smoke` 43/0, `check-pack` 68 files / 2.30 MB, and the full gate with
`WPM_GATE_DESKTOP=1` green.

Still open on this feature, and tracked in the plan: the High-IL arm itself is verified live against
Task Manager rather than in CI (a consent dialog cannot be answered by a runner), the MCP stdio half still
has no consent flow, and the README「Elevated targets」section is the next node.

## 0.23.0-rc.1 — 2026-12-05 (prerelease)

**Two lifetime defects in the privileged helper, both found by the cases this node added.**

`0.23.0-rc.0` wired `window` through the helper and then tested it. The new cases did not fail because
`window` was broken; they failed because the helper was disappearing, and that turned out to be two real bugs
that `0.22.0` had shipped with.

- **The idle self-destruct could never fire.** PowerShell compares variable names case-INSENSITIVELY, so
  `$idleMs = <elapsed>` inside the accept loop was writing the `$IdleMs` PARAMETER, and the very next line
  compared that value with itself: `$idleMs -gt $IdleMs` is false forever. The header, the plan and the
  release notes all promised "the helper leaves after idleMs with no command" and none of it was true --
  measured directly, a helper started with `-IdleMs 3000` was still listening 12 seconds later. Renamed to
  `$sinceMs`, and the loop comment now states the case rule so the next tick variable cannot collide with a
  parameter in either spelling. `check-elevation.mjs` pins the corrected comparison.
  This mattered because a privileged process with no owner is exactly what the lifetime design was for: with
  idle dead, only the parent-pid watchdog was real, and a worker that kept running while nobody needed
  elevation kept its High-IL helper alive for the whole session.
- **A benign disconnect could kill the server.** `EndWaitForConnection` and `Disconnect` each had
  `catch { break }`, so one failure -- which is what the liveness probe produces, a connect and a close with
  nothing sent -- ended the accept loop. The audit log was the witness: helpers leaving with
  `outcome=offline` and NO exit reason, after which the worker reported `helper_absent` for the rest of the
  session and the owner had to answer a second consent dialog for a pipe that died of a hiccup. Both catches
  now count consecutive failures and exit at three, and each records which one fired. A privileged process
  that dies on a benign disconnect is not safer, it is only unavailable.
- The `-IdleMs` the protocol test passes went 60s -> 300s, because the case above made the budget MEAN
  something: on a loaded machine (this arm runs inside `check.mjs`, after the overlay, marker and uia arms
  have each started a worker) the target window alone can take most of a minute, and a helper idle-killed
  mid-suite produces a red gate reporting a security refusal that never happened.

Cases added, `npm run test:elevation` now 41/0 (was 37 at rc.0): the helper must exit on its idle budget
with the parent still alive, twelve bare connects must all succeed and leave the process running, and the
worker's and the helper's own digests of the helper script must agree. `plugin-test` 138/0, `worker-smoke`
43/0, `decide-test` 28/0, `check-elevation` and `check-pack` green, full gate with `WPM_GATE_DESKTOP=1`
green.

## 0.23.0-rc.0 — 2026-12-05 (prerelease)

**The privileged helper takes the last write surface it was missing: `window`.**

0.22.0 forwarded `click`, `type` and `focus` to an elevated helper and said, in its own release notes, that
`window` was not wired. That gap was worse than it looked. UIPI refuses an input message and you find out at
the read-back; it does NOT refuse `ShowWindow` or `SetWindowPos` across the integrity boundary. Those return
`true` and the window stays exactly where it was. The only trace was `verified=false`, which reads to a
caller as "the window refused", not as "we were never permitted to touch it". A silently dropped write with a
successful return value is the failure shape this product has been trained on, on exactly one of its four
write surfaces.

- `window` is now the helper's fourth verb, and it reaches it through the same two facts as the door
  actions: the owner's `elevationHelper` setting AND a helper answering the pipe right now. Elevated with
  either missing keeps the 0.20.0 answer -- `elevated_target` -- and the host still asks for consent once and
  re-issues the identical request.
- The five ops are the five the schema advertises, and each keeps `Invoke-WpmWindowOp`'s read-back criteria
  unchanged: `minimize`/`restore` are graded by `IsIconic`, `move` by the rect's left and top landing where
  they were told, `resize` by the rect within 2px, `topmost` by the `WS_EX_TOPMOST` bit. `verified` means the
  same thing whichever process made the call. `move`/`resize` still pass `SWP_NOACTIVATE` and `topmost` still
  never takes the foreground: a High-IL window manager is the last place a focus theft should be tolerated.
- Anything the schema does not list is `unknown_window_op`, and a child handle is not a window target. The
  binding check points the other way for this verb: `window` may only reshape a handle that is its own root
  (`not_top_level`), because otherwise a frame naming a Pane inside somebody else's window could have a
  High-IL process move THAT window -- an action on a window no caller ever listed.
- The signed payload grows three fields at the TAIL (`op`, `width`, `height`), and the protocol version stays
  1. Every verb signs them, as empty and zero for the door actions: a signature whose field count depends on
  how the caller filled the parameters is a signature about the caller, not about the command. A frame signed
  over the old nine and a `window` frame sent to an old helper are both refused as `bad_hmac` /
  `unknown_action`, so both directions fail closed without a version negotiation.
- `status` now says BOTH helper facts in the text a caller reads: `elevationHelper=on|off` and
  `elevHelperOnline=true|false`, on separate lines. This plugin has no client half -- its settings card is
  the host's generated form, which can render a switch and nothing else -- so the online state lives where it
  can actually be observed. "The switch is on" without "and nothing is listening" is the misleading half, and
  the distance between them IS the on-demand design.
- The signature question is answered as an absence instead of a promise. `check-pack` now rejects any native
  binary in the package, so "the helper is a script and there is nothing to sign" is a checked fact rather
  than a habit, and `check-elevation` asserts that rule is still there (a gate may not be the only witness to
  its own list). On top of it, the helper's SHA-256 is computed twice and independently -- by the worker that
  launches it and by the helper from inside its own process -- and both values land in the audit log, so
  "the script changed after the consent" becomes two lines that either match or do not.
- Two things this release does NOT do, stated because their absence is easy to misread: the MCP stdio half
  still has no consent flow, so an MCP caller keeps the 0.20.0 behaviour for every write including `window`;
  and the High-IL arm itself is verified live against Task Manager rather than in CI, because a runner cannot
  answer a consent dialog.

Tested by `npm run test:elevation`, now 37 cases (was 27): real `minimize` and `restore` across a process
boundary graded by `IsIconic`, an unadvertised op refused by name, a child handle refused as a window target,
a resized frame rejected by the signature, and the two digests required to agree. `plugin-test` 138/0 (five
new cases pin the two-facts status pair), `desktop-actions` 42/0 proving the ordinary window path is
unchanged, `decide-test` 28/0, `worker-smoke` 43/0, and `check-elevation` green with its canonical parity
pinned at twelve fields on both sides plus four shared window constants and the five advertised ops.

## 0.22.0 — 2026-12-05

**Promotes the `0.22.0-rc.0` line unchanged.**

An elevated target can be written to through a helper the owner consents to once. `elevationHelper` is off by
default, so with no settings change this release behaves exactly like 0.20.0: reads on a High-IL window are
served, writes are refused with `elevated_target` and a next step that names the setting.

Evidence at the rc: `npm run test:elevation` 27/0 (a real helper at Medium integrity, so the name lock, the
HMAC arms, the caller proof, the target binding, the audit and the parent-death exit all run without a UAC
prompt; the write case is graded against the target app's own in-process state file), `decide-test` 28/0
(six new arms, including the two that must keep refusing), `plugin-test` 133/0, `worker-smoke` 43/0, and the
new static gate `check-elevation.mjs` green.

Still open on this feature, and tracked in the plan: `window` write ops do not consult the door table, so
they are not routed through the helper yet; the settings surface has the switch but no helper-state card; the
High-IL arm itself is verified live against Task Manager rather than in CI (a consent dialog cannot be
answered by a runner).

## 0.22.0-rc.0 — 2026-12-05 (prerelease)

**A window running above us can now be written to, through a helper the owner starts and can see.**

0.20.0 made an elevated target READABLE (UIPI blocks synthetic input, not UI Automation reads or BitBlt
capture). Writing to one was still impossible from this process, and no setting could change that -- it is a
kernel rule. The only way to write is to run the writer at the target's integrity level. That is what this
adds: a helper process, started through ONE UAC consent, that sends the messages the worker is not permitted
to send.

- `elevationHelper` (settings, **off by default**, independent of `takeoverAllowed`). With it off, an elevated
  target behaves exactly as in 0.20.0: reads served, writes refused with `elevated_target`. The new next step
  in that refusal names the setting, because the correct response is a settings change and not a retry.
- The decision table grows one channel and keeps its ordering. Elevation is now TWO facts -- the owner's
  setting, and whether a High-IL process is answering the pipe *right now* -- and a route opens only when both
  hold. The route is taken **after** the `policy` ceiling rather than at the elevation check, so a write the
  owner excluded cannot be reached by a code path that happened to be discovered earlier. An
  elevated+`takeover:true` request stays refused: the helper holds no SendInput, and quietly answering the
  loudest request with the quietest primitive would be a lie about what ran.
- The helper is a message-only delegate. It can press, type into, and focus a control that the WORKER named,
  and it refuses a child handle that is not rooted in the window the caller inspected. It cannot start a
  process, read a file, open a socket, or execute a string it was sent; the action vocabulary is three verbs
  and anything else is `unknown_action`. Three locks on the pipe: an unguessable name from
  `RandomNumberGenerator`, a DACL built from resolved SIDs (not an `Authenticated Users` SDDL, which on a
  single-user desktop is not a gate), and per-connection caller proof -- same session, same user SID, plus an
  HMAC over a canonical field-ordered payload.
- It reports the truth about itself. The helper reads its OWN integrity level and says `il=medium` when it is
  not elevated, rather than printing the banner its design implies; a privileged process that asserts its
  privilege on faith is how a declined elevation looks like a working one.
- Lifetime is bound to the worker pid and to an idle budget, and both kill conditions are polled on a 200ms
  tick -- `WaitForConnection` alone cannot notice that its owner died. `lib/engine.js` regenerates the pipe
  identity on every worker spawn, so a helper whose worker vanished is unreachable rather than merely
  short-lived.
- Elevation is asked for by the HOST, not the worker. The consent dialog is answered by a human on unbounded
  time, and a worker parked on it would be killed by its own `requestTimeoutMs` -- taking the helper's parent
  with it and leaving the owner holding a prompt that accomplished nothing. `elevate.ps1` runs as a child
  with a 45s budget; on success the same request is re-issued once, unchanged, and re-decided by the engine's
  own table.
- Writes keep the existing evidence discipline. The proof window, the focus table and the restore all stay on
  this side -- a High-IL process pressing a button is still our disturbance. `effect` is
  `readback-verified` only when the helper read the control's own `WM_GETTEXTLENGTH` change, and a custom
  control that keeps its text outside its window buffer gets `reported-by-send`, not a guess.
- Every forwarded command is appended to `%LOCALAPPDATA%\wpm\elevation-audit.log` (time, action, hwnd,
  outcome, lengths). Never the typed text -- the same rule the clipboard path follows.
- `status` answers `elevationHelperOnline` separately from the setting: "the switch is on" and "a High-IL
  process is running" are different facts, and the distance between them IS the on-demand design.
- The plan said a compiled C# exe. It is a PowerShell script, for two measured reasons: this machine has the
  .NET runtime and **no SDK** (an exe nobody can rebuild is a blob, not code), and the worker is
  PowerShell 5.1 -- so the helper's P/Invoke block is the same Framework shape as win.ps1's, with no runtime
  dependency to add and no 60 MB self-contained payload against the package gate's 5 MB limit. An elevated
  `powershell.exe` is a High-IL process; integrity comes from the token, not the extension.
- Not wired on purpose: `window` write ops (they do not consult the door table at all -- tracked for the next
  node), and the MCP stdio half (it has no consent flow; an MCP caller keeps the 0.20.0 behaviour). Both are
  stated in the code, not left as omissions.

Tested by `npm run test:elevation` (new): a real helper is started at Medium IL so the whole protocol --
name, HMAC, caller proof, target binding, audit, self-destruct -- runs without a UAC prompt, and the write
case is graded against the target app's own in-process state file, not against our read of it. 27 cases.
`decide-test` 28/0 (six new arms, including the two that must keep refusing), `plugin-test` 133/0,
`worker-smoke` 43/0, plus a new static gate `check-elevation.mjs` that pins the canonical field order on both
sides of the signature, compares the helper's duplicated message constants against win.ps1, and asserts the
helper declares no cursor primitive at all.

## 0.21.0 — 2026-12-05

**Promotes the `0.21.0-rc.1` line unchanged.**

Correctness fix: the UIA/flash channel reports its real tier again, so the engine's disturbance accounting works for the flash tier.

- Gap 4's headline item (a WM_GETOBJECT lazy-activation retry for `uia_tree_empty` apps) was investigated and
  NOT shipped. A live probe against real Chromium/Electron windows returned `uia_probe_failed` (the UIA read throws),
  not a content-empty tree, so the case the retry would serve does not reproduce; the repo's own 2026-11-21
  measurement (zero content across three re-reads, the switch being launch-time `--force-renderer-accessibility`)
  argues the same. `uia_tree_empty` was already a fully-implemented, real-tested refusal code with a next-step.
- What DID land is the regression the investigation exposed in `decide.ps1`: the tier-2 UIA-pattern branch returned
  `tier = quiet` instead of `bounded-flash`. A UIA click costs one bounded foreground flash and always needs
  restoration; it is the flash tier, not the quiet message-door tier. It now returns `bounded-flash` for a
  non-takeover UIA action (takeover stays `takeover`).
- This silently disabled the host's flash accounting: `lib/index.js` derives `declaredFlash` from
  `decision.tier === 'bounded-flash'`, so while the channel reported `quiet` the proof-window's
  "a foreground switch is EXPECTED here (and must be reversed)" invariant never engaged for the flash tier.
  `needsRestore` was correct throughout, so behaviour stayed safe -- but the do-not-touch vs flash-and-reverse
  distinction was lost in the label.
- Pinned by `test/decide-test.ps1`'s `pattern without a door costs a flash and demands restore` (green again;
  it is not in the `npm test`/CI gate, which is why it sat unnoticed). `decide-test` 22/0; `proof-window-test` 48/0;
  `worker-smoke` 43/0.

No action surface change, no new refusal code. The model-facing tier label for a UIA click becomes honest again,
and the disturbance proof for the flash tier is no longer silently skipped.

## 0.21.0-rc.1 — 2026-12-05 (prerelease)

**Correctness: the UIA/flash channel reports its real tier again, so the engine's disturbance accounting works.**

Gap 4's headline item (a WM_GETOBJECT lazy-activation retry for `uia_tree_empty` apps) was investigated and
NOT shipped: a live probe against real Chromium/Electron windows on this desktop found the target windows
return `uia_probe_failed` (the UIA read throws), not a content-empty tree, so the case the retry would serve
does not reproduce here -- and the repo's own 2026-11-21 measurement (zero content across three re-reads,
the switch being launch-time `--force-renderer-accessibility`) argues the same. `uia_tree_empty` itself was
already a fully-implemented, real-tested refusal code with a next-step, so there was nothing to add there.
Shipping an unverified activation path that also risks a blocking `SendMessage` would have been a promise,
not a fix.

What DID land is a regression the investigation exposed in `decide.ps1`:

- **The UIA channel was mislabelling its tier as `quiet`.** The tier-2 (UIA pattern) branch returned
  `tier = $tier`, where `$tier` is `quiet` unless takeover was requested. A UIA click costs one bounded
  foreground flash and always needs restoration -- it is the `bounded-flash` tier, not the quiet message-door
  tier. It now returns `bounded-flash` for a non-takeover UIA action (takeover stays `takeover`).
- **This silently disabled the host's flash accounting.** `lib/index.js` derives `declaredFlash` from
  `decision.tier === 'bounded-flash'`; while the channel reported `quiet`, `declaredFlash` was always false,
  so the proof-window's "a foreground switch is EXPECTED here (and must be reversed)" invariant never
  engaged for the flash tier. The `needsRestore` flag was correct throughout, so the behaviour was safe --
  but the distinction between the do-not-touch door and the flash-and-reverse door was lost in the label.
- **Pinned by the test that was already right.** `test/decide-test.ps1`'s
  `pattern without a door costs a flash and demands restore` (expecting `tier = bounded-flash`) had been
  red since the mislabelling landed -- it is not in the `npm test`/CI gate, so it sat unnoticed. It is
  green again. `decide-test` now passes 22/0; `proof-window-test` 48/0; `worker-smoke` 43/0.

No action surface change, no new refusal code. The model-facing tier label for a UIA click becomes honest
again, and the disturbance proof for the flash tier is no longer silently skipped.

## 0.20.0 — 2026-12-05

**Promotes the `0.20.0-rc.1` line unchanged.**

A higher-integrity (elevated) window is now readable from a non-elevated host. UIPI stops synthetic input
from reaching a High-IL window, but it never blocked UI Automation reads or BitBlt screen capture -- so the
previous behaviour of refusing `elevated_target` for every windowed action was throwing away the screenshots
and element frames a caller could still get.

- `decide.ps1` now refuses an elevated target only for actions whose `requiredTier` is not `readonly`.
  Writes (`click`, `type`, `focus`, `window`) keep the identical `elevated_target` refusal; reads
  (`windows`, `status`, `snapshot`, `screenshot`, `preview`) proceed to the capability table.
- The `elevated_target` reason names the split and the next step for each half (run the host elevated to
  write; call a read-only action to read).
- Two pure-table cases in `test/decide-test.ps1` lock both directions; `test/refusals-test.ps1`'s
  `elevated-target` (a click) and every existing assertion stay green.

No new refusal codes, no change to any write path, no change to what is physically possible -- writes to
an elevated window from a non-elevated process remain an OS boundary, not a setting.

## 0.20.0-rc.1 — 2026-12-05 (prerelease)

**An elevated window can now be READ. UIPI blocks writes to a higher-integrity window, not observation of it.**

The decision table refused `elevated_target` for every windowed action, so a High-IL target (Task Manager,
an admin terminal) was unreadable too -- even though UI Automation reads and BitBlt screen capture cross
integrity levels without elevation. That threw away the one thing an elevated window could still give a
caller: what is on screen.

- **`decide.ps1`: the elevation gate is now a write gate** -- an elevated target is refused only when the
  action's `requiredTier` is not `readonly`. `click`, `type`, `focus` and `window` writes still refuse with
  the unchanged `elevated_target` code; `windows`, `status`, `snapshot`, `screenshot` and `preview`
  (`requiredTier:'readonly'`) fall through to the normal capability table and are served. The code and its
  meaning for a write are unchanged -- only the read half moves.
- **The refusal reason now names the split** -- it says writes are what UIPI blocks, that reads still work,
  and gives the next step for each (run the host elevated to write; call a read-only action to read). This
  follows the repo's standing convention of embedding "Next step:" in the reason rather than a separate
  field (as `keyinject_unavailable` and `policy_denied` already do).
- **Locked by pure-table assertions** -- `test/decide-test.ps1` gains two cases: a read-only action against
  an elevated target reaches the capability table (channel `message`, not `refuse`), and a write action
  against the same target still refuses with `elevated_target`. The existing click case and
  `test/refusals-test.ps1`'s `elevated-target` (click) stay green. No live high-integrity window is needed
  to prove the decision logic; `test/integrity-probe.ps1` measures the flag on real windows.

No new refusal codes, no action surface change. Writes to an elevated target remain impossible from a
non-elevated host (an OS boundary, not a setting), and that refusal is unchanged.

## 0.19.0 — 2026-12-05

**Promotes the `0.19.0-rc.1` line unchanged.**

The native (DSH plugin) half of Gap 1 closes: a successful screenshot is now handed to the host's
attachment store so the model sees the picture, not only its file path and measurements.

- `execute` reads the PNG and calls `ctx.get('attachments').saveImage({ data: Uint8Array, mediaType })`,
  storing the returned `ImageAttachmentRef` as `imageRef`.
- `output.render` (the model-facing "Pure Native/model rendering" projection Cordis defines) returns
  `[{type:'text',...}, {type:'image', attachment: ref}]` when `imageRef` is set, and exactly the old
  single text block when it is not. The async save happens in `execute`; `render` stays pure.
- Reached by probing `ctx.get('attachments')`, never a hard `inject` -- an `inject` would be a required
  dependency and would stop the plugin loading on any host that predates the store, against the
  `engines.dsh >= 0.1.7` range this plugin ships. Absent store, rejected byte (over the deployment's own
  `imageLimits`), read failure, or a non-DSH ctx all leave the result as the text-and-numbers it was.

`imageRef` is now part of the public `WpmResult` contract and pinned by stub assertions in
`test/plugin-test.mjs`; no live host was needed to check the wiring.

No new actions, no refusal-code change. On a host without an attachment store the behaviour is identical
to `0.18.0`.

## 0.19.0-rc.1 — 2026-12-05 (prerelease)

**The DSH form now hands the model the picture, not just its path.**

Gap 1 had two delivery halves. The MCP stdio half has inlined a screenshot as base64 image content since
0.8.0. The native (DSH plugin) half only ever returned text -- `output.render` produced a single text
block, and the screenshot file path was meaningless to a model that cannot open it. This closes the
native half:

- **`attachScreenshotImage(ctx, res)` in `execute`** -- on a successful screenshot, the PNG bytes are handed
  to the host's attachment store via `ctx.get('attachments').saveImage({ data: Uint8Array, mediaType })`, and
  the durable `ImageAttachmentRef` it returns is stored on the result as `imageRef`.
- **`output.render` projects the image block** -- Cordis documents `render` as the *model-facing* projection
  ("Pure Native/model rendering"), so when `imageRef` is present the render returns
  `[{type:'text',...}, {type:'image', attachment: ref}]` beside the numbers; when it is absent, exactly the
  old `[{type:'text', text}]`. The save is done in the async `execute`, not the pure `render`.
- **Probed, not required** -- the store is reached with `ctx.get('attachments')` and never a hard `inject`.
  An `inject: ['attachments']` would be a *required* dependency and would make the plugin refuse to load on
  every host that predates the attachment store, contradicting the `engines.dsh >= 0.1.7` range this plugin
  ships. `ctx.get` returns the service or `undefined`; a rejected byte (over the deployment's own
  `imageLimits`, which `saveImage` enforces for us), a read failure, a non-DSH ctx without `get`, or an
  older host all leave the result as the text-and-numbers it already was. The picture is additive -- it can
  cost an attachment, never the measurements that were the product.
- **`imageRef` added to the public `WpmResult` contract** and pinned by eight new stub assertions in
  `test/plugin-test.mjs` (store accepts → imageRef + a Uint8Array/image/png reached saveImage; store
  absent / no `get` / saveImage throws / non-screenshot → unchanged text, no throw; render with and
  without a ref). No live host was required to check the wiring.

No new actions, no refusal-code change. On a host without an attachment store the native form behaves
exactly as it did before this release.

## 0.18.0 — 2026-12-05

**Promotes the `0.18.0-rc.2` line unchanged.**

One guard on the inline screenshot, closing the only real gap Phase 1 of the wpm four-gap plan found
still open (image inlining itself has shipped since 0.8.0):

- **`WPM_MCP_MAX_IMAGE_BYTES`** caps the base64 image block the MCP stdio form attaches to a screenshot
  result (default 8 MiB of raw PNG bytes — far above any single capture, so normal screenshots are
  untouched). When a capture exceeds it, the picture is left out and the text carries a budget note
  naming the switch and the downsampling knob; every measurement (`screenRect`, `scale`, `imageSize`,
  `captureBackend`, file path) stays. `0` or a non-number disables the cap; `WPM_MCP_NO_IMAGE=1` still
  drops images outright. Declared in `server.json`, documented across the ten READMEs, and pinned by
  `test/mcp-image-cap.mjs`, now part of the always-on `npm run check`.
- **`.gitattributes` pins `skills/** text eol=lf`** — the bundled skill's frontmatter parse breaks on a
  CRLF checkout, and the `windows-latest` release runner converts one; this was failing the gate for
  `0.18.0-rc.1`, `v0.17.2` and `v0.17.2-rc.1`.
- **CHANGELOG drift repaired** — the two 0.17.2 blocks that had been added to the English file alone
  were propagated to all nine translations, restoring the equal-heading invariant.

No new actions, no refusal-code change, no behavioural change to any tool call other than an oversized
screenshot now degrading to text plus numbers instead of riding the whole picture into the request.

## 0.18.0-rc.2 — 2026-12-05 (prerelease)

**A build-only fix: the bundled skill's markdown is now pinned to LF, so the release gate stops failing on a Windows checkout.**

- `.gitattributes` gained `skills/** text eol=lf`. `check-skill` asserts SKILL.md carries zero CRLF
  lines (its frontmatter parse breaks on CRLF), but the file was only saved LF in the blob — on the
  `windows-latest` release runner, where `core.autocrlf=true`, a checkout without that pin converts
  the whole file to CRLF and the gate goes red before any publish. This is the same class of defect the
  0.17.2 `.gitattributes` line fixed for `lib/mcp-server.mjs`'s shebang; the skill markdown was simply
  the next file with an LF-dependent parse and had not been pinned. (The two `v0.17.2` release runs and
  `v0.18.0-rc.1` all failed on this exact step; `v0.17.2` reached npm only because it was published out
  of band.)

No runtime or contract change from `0.18.0-rc.1` — the inline size guard and its test are unchanged.

## 0.18.0-rc.1 — 2026-12-05 (prerelease)

**One guard on the inline picture, so a capture cannot cost the request it was meant to serve.**

- **`WPM_MCP_MAX_IMAGE_BYTES` caps the base64 inline** — `contentBlocks` has attached a screenshot PNG
  as image content since 0.8.0, but with no size ceiling: a pathologically large capture (a huge
  multi-monitor full-screen shot) was inlined whole and could balloon the request. Now, when the raw PNG
  exceeds the cap (default 8 MiB — far above any single screenshot, so a normal capture is never touched),
  the server leaves the picture out and adds one budget note to the text instead. The numbers are the
  product and always survive: `screenRect`, `scale`, `imageSize`, `captureBackend` and the file path stay
  in the first text block. `0` or a non-number disables the cap (attach regardless); the existing
  `WPM_MCP_NO_IMAGE=1` still drops images outright.
- **New wire test `test/mcp-image-cap.mjs`** — spawns the server with a 1-byte cap so any real full-screen
  PNG trips it deterministically, and asserts the picture is gone AND every measurement survived, not just
  that the call answered. It is wired into the always-on `npm run check` process arm.
- **The env is declared, not hidden** — `WPM_MCP_MAX_IMAGE_BYTES` is added to `server.json`, which
  `test/schema-test.mjs` requires in both directions (every switch the server reads must be advertised,
  and every advertised one must be read).

**Docs drift repaired.** `check-i18n` was red on `v0.17.2`: the two 0.17.2 CHANGELOG blocks were added to
the English file alone and never propagated to the nine translations, so the ten files no longer kept the
required equal heading count. They were re-inserted across all ten via `add-changelog.mjs` (the translated
bodies are English by this repo's standing decision, so the block travels verbatim).

No new actions, no refusal-code change, no behavioural change to any tool call other than an oversized
screenshot now degrading to text+numbers instead of riding the whole picture into the request.

## 0.17.2 — 2026-12-04

**Promotes the `0.17.2-rc.1` line unchanged.**

Three fixes, one of which closes a gap the `0.17.1-rc.1` tag left open:

- **star panel v4 in `client.js`** — the outline-pill row (`dsh-star-btn`), the `K_V4` write key
  (`dsh.star.win-parallel.v4.supported`), and the three-action pill (Star / Issue / Supported) are
  now actually rendered. The `v0.17.1-rc.1` tag flipped `STAR_GEN` to `"v4"` and updated the
  header comment, but `render(d)` still branched only to v1/v2/v3; anyone installing that tag saw
  the v3 footer. Contract unchanged per `tests/star-panel.test.*`.
- **`npm run check` no longer drives the live desktop** — three arms (overlay promises, marker
  end-to-end, uia click acts on the point) now `SKIP` unless `WPM_GATE_DESKTOP=1`. Static and
  unit gates still run in full.
- **`.gitattributes` pins `lib/mcp-server.mjs text eol=lf`** — the release GHA runs on
  `windows-latest` with `core.autocrlf=true`; a CR on the shebang line makes `check-pack` fail
  and npm silently drops `bin['wpm-mcp']` from the published manifest.

No new actions, no refusal-code change, no behavioural change to any tool call.

## 0.17.2-rc.1 — 2026-12-04 (prerelease)

**Two structural fixes, one of which closes a gap the 0.17.1-rc.1 tag left open.**

- **star panel v4 actually lands in `client.js`.** The `v0.17.1-rc.1` tag rewrote `STAR_GEN` to
  `"v4"` and updated the header comment, but the `render(d)` function still branched only to
  v1/v2/v3 — anyone who installed that tag saw the v3 footer. This rc adds the missing branch:
  the `dsh-star-btn` outline-pill class, the `K_V4` (`dsh.star.win-parallel.v4.supported`) write
  key that retires v1/v2/v3 without migrating their values, and the three-action pill row
  (Star / Issue / Supported) documented in the 0.17.1-rc.1 commit message. Contract unchanged
  per `tests/star-panel.test.*`.
- **`npm run check` no longer touches the live desktop.** The three desktop-sensitive arms
  (overlay promises, marker end-to-end, uia click acts on the point) drive real pointer/keyboard
  input against real windows. They were worth running, but not as a side effect of every build.
  They now `SKIP` unless `WPM_GATE_DESKTOP=1`. The unit and static gates still run in full.
- **`.gitattributes` pins `lib/mcp-server.mjs text eol=lf`.** The release GHA runs on
  `windows-latest` with `core.autocrlf=true`; a CR on the shebang line makes `check-pack` fail
  and npm silently drops `bin['wpm-mcp']` from the published manifest. This is the fix.

The 0.17.1-rc.1 tag is left in place (it records the release intent, and npm has never carried a
0.17.1-rc.1 tarball). This rc supersedes it on the `rc` dist-tag.

No new actions, no refusal-code change, no behavioural change to any tool call.
## 0.17.0 — 2026-11-30

**Half the per-turn invoice.** Promotes the `0.17.0-rc.1` line unchanged.

The registered tool description and the 30 parameter descriptions ride in the tool list of every
request. Measured before: **12,467 chars ≈ 3,460 tokens** for one tool. After: **6,196 chars ≈
1,721 tokens**.

The rule that decided every cut — a sentence earns its place only if a caller must know it BEFORE
the call to make it correctly, or immediately AFTER to branch on the result:

- cut — **rationale**: why the message door changes no focus, which measurement forced which
  decision, which version introduced what. Engineering history is not actionable to a caller.
- cut — **procedure**: read the frame, bridge client-relative rects through `screenshot.screenRect`,
  click, verify by read-back. That is the bundled `wpm-desktop` skill's job since 0.16.0 — loading it
  on demand costs one read; keeping it in the description cost every turn.
- kept — every action's arguments, all enums, **all six numeric ranges**, the 20 refusal codes, the
  gate names, and the facts that change what a caller does (`readback-verified` is the only strong
  effect claim; `space:"image"` converts for you; a clipboard read reports lengths and never
  contents; requests are queued ahead of you).

**The ranges are load-bearing.** The registered schema cannot carry `minimum`/`maximum` — the host's
value-schema DSL has no such keyword, which is what 0.15.5 was about — so a bound dropped from the
description is a bound the model cannot know before the engine answers `invalid_argument`. Each is
spelled with the number the engine enforces.

- `lib/descriptions.js`: the trimmed text, with the loss budget argued in its header.
- `scripts/check-description-budget.mjs` (wired into `check.mjs`, also `npm run check:desc`):
  measures the REAL registered tool and asserts both directions — a 6,400-char ceiling so re-bloat
  fails, and an inventory of 20 refusal codes + 6 ranges + 11 load-bearing facts so a cut that loses
  one fails. The first version of the gate had only the ceiling; adding the inventory immediately
  caught two things the trim had silently dropped.
- `docs/tool-description-full.txt`: the pre-trim prose, verbatim. Nothing left the record — only the
  invoice.

No new actions, no new refusal codes, no behavioural change to any call.

## 0.17.0-rc.1 — 2026-11-30 (prerelease)

**The per-turn invoice is 50% smaller, and a gate keeps it that way.** The registered tool
description plus the 30 parameter descriptions ride in the tool list of EVERY request. Measured
before this change on this host: description 3,460c + parameter descriptions 7,459c + the schema's own
JSON 1,805c = **12,467 chars ≈ 3,460 tokens**, for one tool. After: **6,196 chars ≈ 1,721 tokens**.

The rule that decided every cut: a sentence earns its place only if a caller must know it BEFORE the
call to make it correctly, or immediately AFTER to branch on the result.

- cut — **rationale**: why the message door changes no focus, which measurement forced which
  decision, which version introduced what. Engineering history is not actionable to a caller.
- cut — **procedure**: read the frame, bridge client-relative rects through `screenshot.screenRect`,
  click, verify by read-back. It is 0.16.0's bundled skill, loaded on demand instead of paid for on
  every turn.
- kept — every action's arguments, all enums, **all six numeric ranges**, the 20 refusal codes, the
  gate names, and the facts that change what a caller does (`readback-verified` is the only strong
  effect claim, `space:"image"` converts for you, a clipboard read reports lengths and never
  contents, requests are queued ahead of you).

**The ranges are load-bearing, not decoration.** The registered schema cannot carry
`minimum`/`maximum` — the host's value-schema DSL has no such keyword (which is what 0.15.5 was
about) — so a bound dropped from the description is a bound the model cannot know before the engine
refuses the call as `invalid_argument`. Every range is spelled with the number the engine enforces.

- `lib/descriptions.js`: the trimmed text, with the loss budget argued in its header comment.
- `scripts/check-description-budget.mjs` (new, wired into `check.mjs`, also `npm run check:desc`):
  measures the REAL registered tool, then asserts both directions — a 6,400-char ceiling so
  re-bloat fails, and an inventory of 20 refusal codes + 6 ranges + 11 load-bearing facts so a cut
  that loses one fails. A cap alone would have let the trim quietly delete `terminal_no_door`.
- `docs/tool-description-full.txt`: the pre-trim text, verbatim, so nothing left the record — only
  the invoice.

No new actions, no new refusal codes, no behavioural change to any call.

## 0.16.0 — 2026-11-30

**The procedure ships with the plugin.** Promotes the `0.16.0-rc.1` line unchanged.

A bundled `wpm-desktop` skill, mounted as its own Cordis row (`dsh-windows-parallel-mcp/skill`) —
the same two-row shape `dsh-browser-cdp` uses for `bcdp-browser`.

The tool description answers "what does this action do". It cannot also answer "in what order, in
which coordinate space, and what proves it worked" — not without being paid for on every turn, and
not without turning a contract into a manual. That procedure is what the skill carries:

- `skills/wpm-desktop/SKILL.md`: the loop (`status` → `windows` → `snapshot` → `screenshot` → act →
  **read the application's own value back**), the three-rectangle coordinate contract (`windows.rect`
  is screen, `snapshot.rect` is client-relative, `screenshot.screenRect` is the bridge), the three
  channel tiers with their measured costs, the refusal table with a next step per code, six traps.
- `skills/wpm-desktop/references/recipes.md`: nine recipes, each marked ✅ measured on a real desktop
  or ○ documented-only. The three worth reading first are the refusals that are NOT failures:
  `restore_failed` arriving after the action already landed, `launch` reporting `action_failed` while
  the process started, and `preview` refusing a point that `click` accepts at the same coordinates.
- `skills/wpm-desktop/references/refusals.md`: the dictionary from the caller's side — code, what to
  change, and whether retrying could ever be right.
- `lib/skill/index.js`: reads SKILL.md on every discovery, so an edit lands on the next turn without
  a reinstall. The frontmatter parser is CRLF-aware: a checkout that converts line endings would
  otherwise hand the model the `---` header as body text.

`scripts/check-skill.mjs` (wired into `check.mjs`) exercises the provider through a stub ctx and
asserts the three ways a bundled skill dies silently — absent from `package.json#files`,
unparseable frontmatter, or a `references/` file the SKILL.md names but the package lacks.
`check-pack.mjs` now requires the skill files in the tarball, because a package that installs
without SKILL.md registers a tool and hands the model no procedure for it.

No new actions, no new refusal codes, no change to any call.

## 0.16.0-rc.1 — 2026-11-30 (prerelease)

**The procedure ships with the plugin.** A bundled `wpm-desktop` skill, registered as its own
Cordis row (`dsh-windows-parallel-mcp/skill`) — the same two-row shape `dsh-browser-cdp` uses for
`bcdp-browser`.

Why a skill and not a longer tool description: the description has to stay a contract (what each of
the eleven actions does, what each refusal code means). The thing that actually costs turns is the
PROCEDURE around it — read the frame, bridge client-relative element rects to screen coordinates
through `screenshot.screenRect`, click in `space:"image"` so the engine does the conversion, then
verify by reading the application's own value instead of trusting `effect=reported-by-pattern`.
That does not fit in a description read on every turn, and rediscovering it per session is exactly
the slow start it removes.

- `skills/wpm-desktop/SKILL.md`: the loop, the three-rectangle coordinate contract, the three
  channel tiers and what each costs, the refusal table with a next step per code, and six traps.
- `skills/wpm-desktop/references/recipes.md`: nine recipes, each marked ✅ measured on this host or
  ○ documented-but-unmeasured. They include the three cases where a refusal is not a failure
  (`restore_failed` after the action landed, `launch` reporting `action_failed` while the process
  started, `preview` refusing a point that `click` accepts).
- `skills/wpm-desktop/references/refusals.md`: the refusal dictionary from the caller's side — code,
  what to change, and whether retrying is ever right.
- `lib/skill/index.js`: the provider. It reads SKILL.md on every discovery, so editing the skill
  takes effect on the next turn without a reinstall; the frontmatter parser is CRLF-aware, because a
  git checkout that converts line endings would otherwise feed the `---` header to the model as body
  text.
- `scripts/check-skill.mjs` (new, wired into `check.mjs`): exercises the provider through a stub
  ctx and asserts that the candidate parses, that `get()` strips the frontmatter, that every
  `references/*.md` the skill names exists, and that `package.json#files`, `exports['./skill']` and
  the bundle patch all agree — the three ways a bundled skill dies silently.
- `check-pack.mjs` now requires the skill files in the tarball: a package that installs without
  SKILL.md registers a tool and hands the model no procedure for it.

No new actions, no new refusal codes, no change to any call.

## 0.15.5 — 2026-11-30

**The tool registers again on a current host, and the artifact is not CRLF.** Promotes the
`0.15.5-rc.1..rc.2` line; the tree that shipped is rc.2's.

- `lib/host-tools.js`: `hostParameterSpec()` projects `PARAMETERS` onto the host's value-schema DSL
  vocabulary. `integer: true` becomes `type: 'integer'`; `minimum` / `maximum` leave the REGISTERED
  schema only. The ranges are not lost as behaviour — `refuseOutOfRange` already answers them in the
  execute path (`takeoverMaxMs`, `maxElements`, `maxWidth`, `waitMs`, `label`) and `clampSettle`
  answers `settleMs`. The local shim keeps receiving the full spec, so the loss is confined to the
  path that cannot express it.
- Why it was needed: from 0.13.0 to 0.15.4, `defineTool()` threw
  `unsupported JSON schema: parameters.x.integer is not supported by the value schema DSL` inside
  `apply()`. `apply()` aborted, no tool registered, and the plugin appeared as 异常 with nothing a
  user could act on. Nothing in this repository could see it — the reproduction needs a HOST version,
  and every unit test imports the plugin directly. Verified against
  `@deepseek-ai/dsh-tools@0.2.2-rc.5`.
- `scripts/check-host-schema.mjs` (new, wired into `check.mjs`): four arms — every registered key is in
  the vocabulary, the integer translation happened, the dropped bounds are still enforced locally, and
  a self-test proves the gate fails on the unprojected spec it was written for.
- `scripts/check-pack.mjs`: the bin check now tests the byte after the interpreter, not the `#!`
  prefix. A CRLF shebang (`#!/usr/bin/env node\r`) makes npm 11 read the interpreter as `node\r`,
  drop `bin['wpm-mcp']` from the tarball, and publish "successfully" with a one-line warning.
  Measured on rc.1: the published tarball carried 350 CRLF lines in `lib/mcp-server.mjs`.
- `scripts/bump-version.mjs` (new): the five places that carry a version — `package.json`,
  `dsh.plugin.json`, `server.json` twice, ten READMEs — move together or not at all. `--check`
  asserts the tree agrees.
- No new actions, no new refusal codes, no semantic change to any call.

## 0.15.5-rc.2 — 2026-11-30 (prerelease)

**The published tree must not be CRLF, and a gate now proves it.** rc.1 was packed from a working
tree that git for Windows had converted on checkout (`core.autocrlf`), so the registry copy carries
CRLF in every file, including the shebang — a dead `wpm-mcp` command on Linux and macOS, invisible on
Windows. The repository's own blobs were LF the whole time; the damage existed only in the artifact.
`core.autocrlf=false` is now pinned in this repository, and `check-pack.mjs` fails on a CRLF shebang.
The CRLF case was run through the gate and its failure read, not assumed.

## 0.15.5-rc.1 — 2026-11-30 (prerelease)

**`apply()` no longer dies on the host's schema vocabulary.** `hostParameterSpec()` and its gate.
Deprecated on npm: this artifact was published from a CRLF checkout (see rc.2). The fix it carries is
the one that matters — the tool registers again.

## 0.13.0-rc.1 — 2026-11-29 (prerelease)

**SendCodePoint: one Unicode code point in, one atomic SendInput batch out.** The existing
`SendChar(char)` emits two events for a BMP unit (unchanged, still exported for callers that
know the plane), but the supplementary-plane path (`cp > 0xFFFF`) -- emoji, CJK ext-B, musical
symbols -- now decomposes into the correct surrogate pair and queues FOUR events in a SINGLE
`SendInput` call (highDown, lowDown, lowUp, highUp). The pair arrives adjacent and atomic: a
strict DirectWrite/Chromium receiver that documents orphaned-surrogate drops gets a well-formed
batch, not two orphans it must stitch (P0-d measured that lenient controls DO stitch, but the
sending side should not rely on receiver tolerance). `scripts/probe-sendinput-unicode.ps1` arm C
drives the real path: BMP=2 events, emoji=4 events, 'ok+U+1F600+fin' round-trips byte-identical
through a WinForms TextBox. The calling loop in `Send-WpmKeyText` stays on `SendChar` until rc.2
switches it to code-point iteration; this rc introduces the primitive and proves it.


## 0.13.0-rc.2 — 2026-11-29 (prerelease)

**`Send-WpmKeyText` iterates code points, not UTF-16 units.** The per-character loop now calls
`SendCodePoint` (rc.1's primitive) and advances by 2 for a surrogate pair. `$chars` counts CODE
POINTS: `"abc"` = 3, `"a\u{1F600}b"` = 3 (was 4 under the old UTF-16-unit iteration). The abort
reason reports "N of M code points". `events` reflects the real count (2 per BMP, 4 per
supplementary). Validated live: `abc` = 6 events (3*2), `a-emoji-b` = 8 events (2+4+2), both
chars=3. The `chars` semantic change is BREAKING for any caller that compared it to `Text.Length`
-- documented in the 0.13.0 promotion changelog.


## 0.14.0-rc.1 — 2026-11-29 (prerelease)

**Launch registry: every started process is recorded, and `status` reports the live count.**
A new `lib/launch-log.js` module maintains `%LOCALAPPDATA%\wpm\launched.jsonl` -- one JSON line
per successful launch `{pid, target, args, ts}`, pruned at 500 entries. On a successful launch,
`lib/index.js` appends the record and stamps `startedBy=wpm` on the result so the caller sees the
provenance without parsing the file. `action=status` now reports `launched=alive/total`, giving
the operator a one-call answer to "what did wpm start and is it still running?". Best-effort
write: a disk failure never turns a running process into a reported error.


## 0.14.0 — 2026-11-29

**Side-effects observable: launch provenance and retention budgets are now visible without
parsing logs.** Promotes the `0.14.0-rc.1..rc.2` line:

- `lib/launch-log.js`: every successful `launch` appends `{pid, target, args, ts}` to
  `%LOCALAPPDATA%\wpm\launched.jsonl` (pruned at 500). The result object carries
  `startedBy=wpm` so callers can tell wpm-spawned processes from pre-existing ones without
  cross-referencing. Addresses the upstream "side-effect outlives the call" class (assist #584).
- `action=status` now reports `launched=alive/total` (via `process.kill(pid,0)` probe),
  `shots=N/keep`, and `auditLines=N/keep` -- the three counters an operator needs to judge
  whether the plugin's footprint is within budget, in one call.
- No new actions, no new refusal codes; purely additive to the result text and the
  filesystem. Existing callers that ignore the new fields are unaffected.


## 0.14.0-rc.2 — 2026-11-29 (prerelease)

**Retention is no longer invisible: `status` reports `shots=N/keep` and `auditLines=N/keep`.**
A screenshot or audit log that hits its pruning threshold mid-session is a silent capacity event
-- the operator learns about it only when a shot is missing or a decision record is gone. Now
`action=status` includes both counters against their configured budgets (`shotsKeep` default 10,
`auditKeep` default 2000), so `status` is the one-call health check that surfaces "you are within
5 shots of pruning" before data disappears. Implementation: `readdirSync` on the shots directory
counts `.png` files; `readFileSync` on audit.log counts non-empty lines; both are already in the
same try/catch as the launch registry so a permission error degrades to -1/0 rather than throwing.


## 0.13.0 — 2026-11-29

**Input semantics: one code point in, one atomic SendInput batch; `chars` is now code points.**
Promotes the `0.13.0-rc.1..rc.3` line, closing defect G6 (surrogate pairs split across two
orphaned SendInput calls) and adding the adaptive throttle (task_20):

- **`SendCodePoint(int cp)`** added to `WpmInject`: a supplementary-plane code point (emoji,
  CJK ext-B, musical symbols) is sent as a well-formed surrogate pair in FOUR events within
  ONE `SendInput` batch. BMP code points keep the existing 2-event path. The receiver no
  longer needs to stitch orphaned surrogates (the lenient EDIT control used to; Chromium /
  DirectWrite stacks do not promise it).
- **`Send-WpmKeyText`** iterates code points, not UTF-16 units: `$chars` counts CPs, `$events`
  is 2 per BMP + 4 per supplementary. The loop advances the index by 2 for a surrogate pair.
- **Adaptive throttle**: first 8 code points no sleep; then 1/2/3 ms scaled by payload length;
  `throttleMs` field returned for wall-time correlation.
- **BREAKING**: `chars` semantics changed. `"a\u{1F600}b"` was 4 (UTF-16 units), now 3 (code
  points). Any external log or assertion comparing `chars` to `Text.Length` must switch to
  `System.Globalization.StringInfo` or count CPs. The `type` action's `injectedChars` field in
  the result text follows the same change.
- `scripts/probe-sendinput-unicode.ps1` arm C validates the round-trip live: BMP=2, emoji=4,
  mixed text lands byte-identical. Honest SKIP if OS accepts <4 events (receiver property per
  findings P0-d).


## 0.13.0-rc.3 — 2026-11-29 (prerelease)

**Adaptive throttle: first 8 code points are zero-cost, then the gap scales.** The fixed 2 ms
per-character `Start-Sleep` meant every 10-char type cost >=20 ms wall -- disproportionate for a
burst that finishes inside a frame. Now: the first 8 code points get NO sleep (short payloads
are <5 ms total), then 1 ms for <=64, 2 ms for <=512, 3 ms beyond. The returned `throttleMs`
field reports what gap was applied, so the caller can correlate wall time without instrumenting
the loop. A 2000-char paste still yields periodically, preventing the UI thread from being
starved by a single burst.


## 0.12.0 — 2026-11-29

**Concurrency: a slow call can no longer murder the calls queued behind it.** Promotes the
`0.12.0-rc.1..rc.3` line, closing defect G4 -- the serial worker plus per-request timers that
started at WRITE time meant every waiting caller owned a loaded gun (`child.kill()`) aimed at
the in-flight call (F5):

- `WorkerClient.request()` goes through a client-side promise FIFO: one request in flight, the
  request deadline starts when the line is really written, `abort` bypasses the queue (the
  cancellation story is unchanged, the latch file remains the second channel).
- `queueTimeoutMs` (default 5000) splits BUSY from BROKEN: waiting past the queue deadline is
  refused with the new `engine_busy` code (20 in the three-source vocabulary) and the request is
  never sent -- no execution, no kill, no restart; `requestTimeoutMs` keeps its old meaning for
  a genuinely silent worker. The tool layer maps the rejection to the code, never to
  `action_failed`.
- `action=status` renders `workerBusy` / `queueDepth` / `lastActionAgeMs` beside the restart
  budget, and the contract (schema description, registered tool description, refusal lists --
  which had drifted: `worker_wedged` was missing from the tool description since 0.11.0) says the
  same thing.
- No breaking API: existing calls behave identically when nothing is concurrent; a call that
  would pre-0.12.0 have killed the worker at its deadline now either waits (and can be observed
  waiting) or gets a retryable refusal. `test/worker-smoke.mjs` §9/§10 drive both shapes against
  injected-slow real workers (P0-e's "desktop cannot produce a 20s action" gap, closed by
  injection); `plugin-test` pins the status rendering, the idle snapshot, and the tool mapping.


## 0.12.0-rc.1 — 2026-11-29 (prerelease)

**Requests are queued on the client, not inside the worker's stdin.** G4/F5: the worker is one
serial loop (`worker.ps1` reads a line, answers, reads the next), yet every request timer started
at its WRITE moment -- a slow action let a QUEUED request run its deadline out and `kill()` the
worker out from under the request actually running. `WorkerClient.request()` now chains through a
promise FIFO: one request is in flight at a time, its deadline starts when its line is really
written, and the wait is observable. `action=status` carries three new client-side facts --
`workerBusy`, `queueDepth`, `lastActionAgeMs` -- because a busy worker cannot answer questions
about its own busyness. `abort` deliberately bypasses the queue (queue-jumping cancellation is
the whole point; the latch file remains the second channel). `test/worker-smoke.mjs` §9 drives a
slow real worker with two concurrent requests (busy/queued observed, both answered by the same
pid, serial wall time, zero restarts); `plugin-test` pins the idle-status rendering. The schema
fields and the `engine_busy` split land with rc.2/rc.3.


## 0.12.0-rc.2 — 2026-11-29 (prerelease)

**Queueing and wedging are different failures, and now they have different deadlines.**
`WorkerClient` takes `queueTimeoutMs` (default 5000): a request that waits that long behind an
in-flight action is refused with the new `engine_busy` code and **never written** -- the worker
survives, and so does the call it is running (pre-0.12.0 the queued request's own timer eventually
fired `child.kill()` and took the in-flight call down: F5/G4). `requestTimeoutMs` keeps its old
meaning, silent-in-flight -> latch, kill, restart. `engine_busy` joins the three-source refusal
vocabulary (20 codes) as a HOST-emitted runtime code -- retry is the right advice here, unlike
`worker_wedged` -- and the tool layer maps the rejection to the code instead of `action_failed`.
`test/worker-smoke.mjs` §10 is the P0-e scenario finally driven for real: a 2.5s injected-slow
worker plus a 600ms queue deadline -> queued caller refused, in-flight call completes, zero
restarts, client still serves afterwards.


## 0.12.0-rc.3 — 2026-11-29 (prerelease)

**The contract says out loud what the code has been returning since rc.1/rc.2.**
`wpm_status`'s schema description now declares the client-side facts it renders -- `workerBusy`,
`queueDepth`, `lastActionAgeMs` next to the `restarts=N/max` budget -- and the registered tool
description names BOTH lifecycle codes with their opposite advice (`engine_busy`: retry, the
worker lives; `worker_wedged`: stop, read the log; the description had been silently missing even
`worker_wedged` since 0.11.0 -- caught by this round's sync, which is exactly the drift class
`plugin-test` now pins with three text assertions). The host half's `action` parameter blurb and
the stale "0.8.0 adds NO refusal code" note (three codes have joined since) were corrected in the
same pass. MCP and DSH channels generate from the same schema, so both move together.


## 0.11.0 — 2026-11-29

**State and recovery: the restart counter has teeth, and a kill cleans up.** Promotes the
`0.11.0-rc.1..rc.3` line, closing defect G3 (a restart counter nobody read) and G7 (a timeout
kill that left the wedge half-cleaned):

- `WorkerClient` takes `maxRestarts` (default 3); past the budget the host refuses to spawn
  another worker and the call comes back `worker_wedged` -- a real refusal code in the
  three-source vocabulary (19 codes now), not a generic `action_failed`. `action=status`
  echoes `restarts=N/max`, so the attempt number is visible before anything wedges.
- The timeout kill now arms the abort latch BEFORE `kill()` (a half-stuck loop still unwinds
  the cursor it holds) and ties the latch file's lifetime to the process -- no orphaned
  `takeover-abort.*` for a recycled pid to trip over. The deliberate plug-pull is recorded
  in the audit as `event=worker_killed` with pid, action, deadline and remaining budget.
- `abortLatchPath` is single-sourced in `lib/engine.js`; `scripts/check-refusals.mjs` scans
  the host half as an emitter, and `test/refusals-test.ps1` pins the code OUTSIDE the
  decision table (host ownership).

No breaking changes: `worker_wedged` is purely additive to the contract, and the wedge only
fires where pre-0.11.0 would have looped forever.
## 0.11.0-rc.3 — 2026-11-29 (prerelease)

**`worker_wedged` is now a first-class refusal code, not just an error the host throws.**
It joins the three-source vocabulary (19 codes): `src/schema/tools.json` declares it on every
worker-reachable tool with a summary that names the next step (read the stderr tail, do not
retry), `docs/refusals.md` carries its row -- the first code owned by the HOST half, since the
engine cannot report its own absence -- and `scripts/check-refusals.mjs` now scans
`lib/engine.js` alongside the PowerShell files so a host-emitted code can no longer drift out
of the table. `test/refusals-test.ps1` gained the structural arm that pins the OTHER direction:
the decision table must NOT claim the code (an engine-side branch for it cannot exist); the
behavioural cap is driven for real in `test/worker-smoke.mjs` section 7.
## 0.11.0-rc.2 — 2026-11-29 (prerelease)

**A timeout kill now cleans up after itself.** Before this, the deadline branch of `request()`
just called `kill()`: a half-stuck engine loop never got its abort signal, and the
`takeover-abort.<pid>` latch file written during host cancellation could outlive the process
whose death it was supposed to help explain. The kill order is now: arm the latch FIRST (a loop
that still polls unwinds the cursor it holds, which `kill()` alone never does), kill, and tie
the latch file's lifetime to the process so no orphan is left for a recycled pid to trip over.
The host records the deliberate plug-pull in the audit as `event=worker_killed` (pid, action,
deadline, restart budget) -- "the worker died" and "this code stopped it on purpose" are now
distinguishable from the log alone. `abortLatchPath` moved to `lib/engine.js` as the single
source of the latch location for both host halves.
## 0.11.0-rc.1 — 2026-11-29 (prerelease)

**The restart counter has teeth now.** `WorkerClient` takes `maxRestarts` (default 3); once a
worker has died past that budget `start()` refuses with a `worker_wedged` error instead of
spawning yet another copy, and the tool layer surfaces it as the `worker_wedged` refusal code
instead of the generic `action_failed`. Pre-0.11.0 this was the G3 shape: an unbounded respawn
loop where every call against a wedging worker paid the full timeout again, invisibly.
`action=status` echoes `restarts=N/max`, so the attempt number is readable before anything
crashes. The schema/docs/refusal-table catch-up lands with rc.3. `test/worker-smoke.mjs` drives
the cap against a deliberately-dying real worker (kill three times, the fourth call refuses);
the mcp-bridge coordinate arm also now tolerates a negative virtual-screen origin (an extended
monitor left of the primary measures `screenRect=-2560,...` and is not a failure).
## 0.10.0 — 2026-11-29

**The coordinate/DPI contract is now enforced by gates, not by correct-but-unguarded code.** This line
adds no behavior to the engine — every rect was already a physical pixel and every capture already
carried `dpiAware` — it closes G5 by making a regression impossible to land silently. The upstream bug
class (#607/#638/#505/#504: a 150% screenshot that is really 2/3 scale, coordinates that go wrong after
a monitor change) is turned into a red here:

- **`check-dpi-contract.mjs`** (static, self-tested) asserts PER_MONITOR_AWARE_V2 is actually set, that
  `dpiAware` is produced→forwarded→printed on both screenshot and status, and that no engine file reads a
  DPI-virtualized coordinate source (`Screen.PrimaryScreen` / `SystemInformation.WorkingArea` /
  `SystemParameters.WorkingArea`). Deleting the awareness line fails the gate.
- **geometry-truth self-consistency** — `imageSize == round(screenRect * scale)` and
  `scale == imageSize.width / screenRect.width`, with a non-vacuity arm that a wrong scale is rejected.
- **mixed-DPI probe** — reports an honest `SKIP` on a uniform desktop rather than a fake green.

No migration needed; the public contract and runtime behavior are unchanged.
## 0.10.0-rc.3 — 2026-11-29 (prerelease)

**A mixed-DPI arm that refuses to fake a green.** `scripts/probe-mixed-dpi.ps1` enumerates every
monitor's effective DPI (`GetDpiForMonitor`, MDT_EFFECTIVE_DPI) under a per-monitor-aware process. When
the desktop is uniform (one distinct DPI value), a per-monitor scale mismatch is NOT observable, so the
probe prints `SKIP` and exits 0 rather than passing a claim it never exercised — the honest skip this
plan demands over a fake green. Only when two monitors genuinely differ does it screenshot a window it
owns on a non-primary monitor and assert `dpiAware=true` plus the self-consistent scale. Read-only.
## 0.10.0-rc.2 — 2026-11-29 (prerelease)

**geometry-truth now asserts the capture is self-consistent, not just labeled right.** The old test
checked `frame=dwm && dpiAware=true` but never that `imageSize`, `screenRect` and `scale` describe the
same rectangle — so a reported scale that disagreed with the actual image size (the half-scale shape the
upstream issues describe) passed. Four new assertions pin the same-shot invariants: `imageSize.width ==
round(screenRect.width * scale)` (and height), `scale == imageSize.width / screenRect.width`, and a
non-vacuity arm that a 1.5x-wrong scale is rejected by the very comparison. Desktop test, runs green on a
real capture (49 passed).
## 0.10.0-rc.1 — 2026-11-29 (prerelease)

**The coordinate/DPI story that was already correct is now a gate.** `scripts/check-dpi-contract.mjs`
enforces three static invariants on the shipped engine, wired into `check.mjs` and self-tested so a
green run means it looked at code that still has the property: (a) `SetThreadDpiAwarenessContext(-4)`
(PER_MONITOR_AWARE_V2) is really called, not merely named in a comment; (b) `dpiAware` is produced on
the capture, forwarded by the engine, and printed for both screenshot and status; (c) no engine file
reaches for a DPI-VIRTUALIZED coordinate source (`Screen.PrimaryScreen` / `SystemInformation.WorkingArea`
/ `SystemParameters.WorkingArea`) that would mix logical pixels with the physical rects. This is the
upstream bug class (#607/#638/#505/#504) turned into a red, not a prose warning. No behavior change --
the implementation was already right; deleting the awareness line now fails the gate instead of shipping
a half-scale system.
## 0.9.0 — 2026-11-29

**Breaking: out-of-range and fractional arguments are now refused, not silently rewritten.** A caller
that acted on a value it never asked for was the whole class of silent-fake-success this line set out to
kill (upstream #635 is the same shape). Four changes land together across the rc's:

- **`validateArguments` enforces the declared bounds** (`0.9.0-rc.1`). The schema always said
  `maxElements∈[1,5000]`, `maxWidth∈[0,7680]`, `waitMs∈[0,30000]`, `takeoverMaxMs∈[500,60000]`, `label`
  an integer ≥ 1 — nothing checked them. Now a wrong typeof, range, or integer is a violation.
- **`clampNumber` split** (`0.9.0-rc.2`): `clampSetting` keeps the tolerant clamp for configuration
  values (a stale setting must not brick the tool), `refuseOutOfRange` guards call arguments.
- **New refusal code `invalid_argument`** (`0.9.0-rc.3`), with three executable engine cases and an
  `<cap>=N applied` echo on snapshot/screenshot so the value that RAN is readable, not assumed.
- **A fractional `label` is refused, not rounded** (`0.9.0-rc.4`): rounding 2.7→3 acted on a different
  element than the one named — the most dangerous rewrite, now a refusal.

**Migration:** any caller relying on the old wide behavior (e.g. passing `maxElements: 99999` and getting
5000 back) must now send a value inside the declared range or handle `invalid_argument`. In-range calls
are unchanged. Settings behavior is unchanged by design.
## 0.9.0-rc.4 — 2026-11-29 (prerelease)

**A fractional `label` is now refused, not rounded.** `Math.round(args.label)` at the click/type/focus
build sites turned `label: 2.7` into `3` and then acted on the element BELOW the one the caller named —
G2, and the worst of the silent rewrites because a rounded label is a different TARGET, not a different
number. The three sites collapse into one `labelField` helper that accepts only a whole number > 0,
forwards nothing when the caller is addressing by coordinates/elementName, and throws `invalid_argument`
naming the sent fraction. validateArguments (rc.1) already rejects a fractional label on the shim path;
this closes the buildRequest path the same way, so both delivery forms refuse identically.
## 0.9.0-rc.3 — 2026-11-29 (prerelease)

**The out-of-range refusal is now a first-class code and the applied cap is echoed.** `invalid_argument`
joins the refusal vocabulary (decide.ps1 table, `src/schema/tools.json`, `docs/refusals.md`) with three
executable engine cases — `snapshot maxElements:0`, `screenshot maxWidth:-5`, `launch waitMs:999999` —
so the gate proves the code fires, not just that it is named. Snapshot and screenshot results now carry
an `...=N applied` segment showing the cap that actually ran, closing the last way a caller could act on
a value it did not send. The layer is `runtime` by this repo's convention (the code physically fires
from `engine.ps1`, the read paths bypass `decide.ps1`), the same shape as the pre-worker `stale_ref`.
## 0.9.0-rc.2 — 2026-11-29 (prerelease)

**`clampNumber` is now two functions with two different promises.** `clampSetting` keeps the tolerant
clamp for configuration values (a stale setting must not brick every tool call — schemastery is the
validation surface, the clamp is only the fallback). `refuseOutOfRange` serves call ARGUMENTS: the
four sites that forward numbers to the worker (`takeoverMaxMs`, `maxElements`, `maxWidth`, `waitMs`)
now refuse with `invalid_argument` naming the value that was actually sent, instead of silently
pressing 99999 into 5000 or -5 into 0. The refusal code is added to the shipped `RefusalCode`
contract; the schema/docs/case-table catch-up lands with rc.3.
## 0.9.0-rc.1 — 2026-11-29 (prerelease)

**Argument validation now enforces the bounds the contract already declared.** `validateArguments`
knew only `typeof` and `enum`, so `maxElements: 0`, `maxElements: 99999`, `maxWidth: -5` and
`label: 2.7` all passed the gate and were silently clamped or rounded downstream — the caller acted
on a value it never asked for and nothing said so. Out-of-range and fractional arguments are
violations now, reported with the got-value. `src/schema/tools.json` carries an explicit
`"integer": true` on every integer field, and the registered host schema mirrors the same
minimum/maximum/integer constraints the model is told about. Also fixes three gate scripts that
mis-reported on CRLF checkouts (self-test literals pinned to `\n`, the README release-line strip).
No runtime behavior change for in-range calls; the actual refusals arrive in the following rc's of
this line.
## 0.8.2 — 2026-11-24

> Published 2026-11-24T04:59:02.972Z (registry `time` for 0.8.2, read from the packument, not from a commit date).

**A refusal that said "no child window sits under that point" when the truth was "something is painted over
it".** Both are refusals and neither verdict changed; what changed is that the second now says so, names the
blocking window class, and gives the only next step that works. The distinction earns its own sentence because
the two have nothing in common: a wrong coordinate is the caller's mistake, and a covered point is a desktop
state the caller can fix by bringing the target forward.

The behaviour behind it was measured rather than assumed. With the owner's browser covering a WinForms target
(target `visible=true`, its own button rectangle holding the point), `WM_LBUTTONDOWN`/`WM_LBUTTONUP` delivered
to that button answered `ok` and the application never ran its handler -- the caption stayed `Press`,
`focusTaken=false`. A message press needs the mouse capture on this toolkit, and a covered window does not get
it. So the first fix attempted here -- accept the point, because "a window message needs no visibility" --
was reverted: it made the product report success for a click that did not happen. `unreachable` stays the code
for both worlds; only the reason now tells them apart.

### Fixed

- The covered-point refusal names the blocker (`blocker class=...`) and points at the next step instead of
  reusing the wrong-coordinate sentence. No new refusal code: the vocabulary is unchanged at seventeen.
- `test/llm-action-battery.mjs` measures THIS repository. It used to load the desktop profile's installed copy
  silently, which sat at 0.2.0 while the repo was 0.8.1 -- the two "baseline failures" recorded in the plan's
  findings were that copy talking, and both disappear against the checkout. It now refuses to run when the
  surface under test is a different version.
- Its foreground arm samples before and after EACH action instead of once at each end. The old shape measured
  who held the foreground at the end, which the fixture's own `Show()`, the OS hand-back, and an app taking
  focus while handling a click all move.
- `scripts/winforms-target.ps1` gains `-Topmost` (default off): Z-order only, no foreground permission. The
  foreground lock refuses a background process's `SetForegroundWindow` -- measured twice here -- so a test
  that needs its own pixels visible cannot get them by asking to be raised.
- The battery disposes its sidecar and has a 240 s hard stop; without them the second consecutive run hung on
  a leaked worker.

Nothing under `lib/` or `src/schema/` changed: eleven actions, seventeen codes, the policy ceiling and the
audit line are byte-identical to 0.8.1.

## 0.8.1 — 2026-11-24

> Published 2026-11-24T01:35:11.785Z (registry `time` for 0.8.1, read from the packument, not from a commit date).

**One shipped file that a registry would have refused.** 0.8.0's `server.json` carried an 800-character
`description`; the Registry's own JSON Schema (2025-12-11) caps that field at 100 characters, and ajv said
so in one line. Nothing about the plugin's behaviour was wrong -- the MCP server, the actions, the gates
and the audit are byte-identical to 0.8.0 -- but the manifest is how a listing finds the package, and a
manifest a registry rejects is a delivery form that exists only in the repository.

### Fixed

- `server.json` `description` is now a 92-character sentence, and the capability prose moved to
  `_meta["io.modelcontextprotocol.registry/publisher-provided"].capabilitySummary`, which is the field the
  Registry actually preserves for it (under its 4 KB limit; this one is ~1.2 KB).
- `test/schema-test.mjs` asserts the Registry's limits rather than remembering them: `description` 1..100,
  `title` 1..100, `name` matching the reverse-DNS pattern within 200 characters, a concrete version rather
  than a range, `_meta` publisher-provided under 4096 bytes, and every declared environment variable
  carrying a name. The pre-existing two-way check (declared == read) stays.
- `package.json` / `dsh.plugin.json` / `server.json` / README release line all now say 0.8.1, and
  `dsh.plugin.json`'s description mentions the second delivery form, which it had been omitting since
  0.8.0 -- a manifest that describes an older release is how a plugin gets judged for something it no
  longer does.

Found the way most of this project's defects are found: by running the check against the real thing. The
Registry schema was fetched for the 0.8.0 release (the plan's R7 says the registry is in preview and its
rules may move before general availability) and validated with the ajv already present in the DSH install
tree, so the claim "`server.json` validates" is a command with an exit code, not an opinion.

## 0.8.0 — 2026-11-24

> Published 2026-11-24T01:21:32.334Z (registry `time` for 0.8.0, read from the packument, not from a commit date).

**One engine, two channels, and the second one is not a second implementation.** The package is now also
an MCP server over stdio (`bin: wpm-mcp`), while the DSH plugin form is untouched: same `apply()`, same
exports, same eleven actions, same seventeen codes, same gates, same audit line. This reverses the
2026-11-19 decision "form = A, no MCP" — on purpose, and in the contract file rather than in a commit
message: `src/schema/tools.json` gained `mcpProjection` beside `hostProjection`, and its `status` line
now says which decision was reversed, when, and for what reason (the Registry accepts MCP servers only,
and DSH can bridge one, so one implementation reaches two channels instead of one). No action and no
refusal code were added. **Zero files under `src/engine/` changed.**

### Added — the stdio form

- **`lib/mcp-server.mjs`** — JSON-RPC 2.0 over stdin/stdout with Node built-ins, **no
  `@modelcontextprotocol/sdk`**: `initialize`, `ping`, `tools/list`, `tools/call`; an unknown method gets
  `-32601` and the process survives it; a non-JSON line gets `-32700` with a null `id` and the loop
  survives it; a notification gets no reply at all; replies are keyed by `id` because the sidecar is
  asynchronous and assuming FIFO would be inventing a second protocol; closing stdin disposes the worker
  and exits 0. `tools/call` forwards into the existing `toRequest()` / `format()`, so refusal codes come
  back verbatim as the first token of the text — this file does not soften, renumber or re-explain a
  refusal. The plugin's logger is handed stderr: `ctx.logger ?? console` would otherwise print warnings
  **into the JSON stream** and corrupt the transport for every client reading it.
- **`tools/list` is generated from `src/schema/tools.json`, not transcribed** — one `oneOf` branch per
  action carrying that action's `properties`, `required` and `additionalProperties` field for field, an
  `action` enum that is the contract's action list, and a description that pairs every action with the
  rung it declares and lists every refusal code with the summary the contract already carries. Nothing
  in the server spells out an action name, a parameter name or a code, which is the only reason the two
  forms cannot drift into disagreeing about what they both promise (risk R6).
- **One tool, not eleven** — `wpm` with an `action` discriminator, because the 0.5.0 token argument
  survives a transport and `tools/call` accepts an arbitrary argument object anyway.
- **Settings come from the environment, never from the call** — the `WPM_*` set is read at start-up and
  only where present, so the defaults stay exactly where they were (`lib/index.js`) instead of being
  copied. A caller that could set its own `policy` or append to `appLaunchAllow` would make the
  authorization model decorative, and over stdio the process owner is the trust boundary that a profile
  is inside DSH.
- **A screenshot returns pixels as well as numbers** — the PNG is attached as base64 `image` content,
  because a file path is meaningless to a caller that is not on this machine; the text block still carries
  `screenRect` / `imageSize` / `scale` / `identity` / `frame` / `captureBackend`, and `WPM_MCP_NO_IMAGE=1`
  opts out of the attachment. Measured across the DSH bridge: a host with no attachment store projects the
  image into an `[image unavailable: …]` diagnostic and keeps every number, so defaulting to "attach"
  cannot cost a caller the information it needed the call for.
- **`server.json`** — the MCP Registry manifest: namespace `io.github.drscrewdriver/dsh-windows-parallel-mcp`,
  one npm package entry pinned to this version (`https://registry.npmjs.org`, which is the only base URL
  the Registry accepts), `transport: stdio`, and **nineteen** documented environment variables — every one
  the server reads and nothing it does not, which `test/schema-test.mjs` now asserts in both directions.

### Changed — the contract and the package, not the behaviour

- `src/schema/tools.json` carries `mcpProjection` (form, decision date, reversal, why, tool, discriminator,
  schema source, implementation source, settings source, image content, transport discipline) beside the
  unchanged `hostProjection`, plus a note that 0.8.0 adds a second transport and no capability.
- `package.json` gained `bin.wpm-mcp`, `exports["./server.json"]` and `server.json` in `files`; the
  `test:mcp` and `mcp` scripts exist so the form is runnable from a checkout.
- `dsh.plugin.json`'s contributed-tool description was stale — it still listed eight actions. It now names
  eleven, names the read-back and the ceiling, and says the engine is also reachable as an MCP stdio
  server. A manifest that describes an older release is how a plugin gets judged for something it no
  longer does.
- `scripts/check-pack.mjs` requires `server.json` and `lib/mcp-server.mjs` in the tarball, and checks every
  `bin` target against the listing: a command npm did not ship, or an entry file without a shebang, both
  install cleanly and fail at run time.

### Fixed

- **An invalid argument was on its way to being reported as a server fault.** `tools/call` with
  `action:'not-an-action'` reaches argument validation, which throws `ToolArgsError`; the first version of
  the MCP handler mapped any thrown error without a refusal `code` to `-32603` — telling a client its own
  request was our internal error. It is now a tool-level error whose text names the argument, and the wire
  test asserts the classification from outside the process.
- **A locator that read as an absence.** Finding the DSH install with `execFileSync('npm', …)` throws
  ENOENT on Windows because `npm` is a `.cmd` — so the bridge test reported "no DSH install" on a machine
  that has one, and a permanent silent SKIP is how an unverified claim slips through.

### Gates and tests

- **Gate 21 → 22: `scripts/check-mcp-schema.mjs`.** It starts the real server over real stdio, reads what a
  client would read, and compares it field by field with the contract file. `--self-test` mutates **both
  sides**: four server-side edits (drop the property spread, stop listing refusal codes, hard-write the
  action enum, freeze every rung) must turn it red, and two contract-side edits (rename a parameter,
  flip one `additionalProperties` in `tools.json`) must stay green **and move** — an arm that only breaks
  the generator cannot distinguish a generated schema from a transcribed one that happens to agree today.
  All six seen.
- **`test/mcp-stdio.mjs` (38 assertions)** — the transport itself: one tool; the action enum equal to the
  contract's; every branch matching its entry field by field; a policy refusal arriving with its code and
  `isError`; `structuredContent` mirroring the DSH result; a screenshot carrying `text` + `image`; `-32602`
  for an unknown tool; a notification producing no line; a garbage line answered with `-32700` and a null
  `id`; two concurrent calls matched by id and not swapped; **not one stdout line that was not JSON**; exit
  0 on stdin close.
- **`test/mcp-bridge.mjs` (17 assertions)** — the bridge with the host's own code: `@modelcontextprotocol/client`
  2.2.0 negotiates with us and accepts our `initialize` and `tools/list` shapes, and
  `createMcpToolDefinition` from `@deepseek-ai/dsh-mcp-client` produces a tool whose parameters survived
  the trip, whose refusal message still starts with `policy_denied`, and whose screenshot keeps its
  mapping when no attachment store is mounted. Then both forms are called in one process and their first
  output lines must be identical. It NAMED-SKIPs where no DSH install exists, because a green that depends
  on a missing tool is a red that has not happened yet.
- `lib/mcp-server.mjs` is under `allowJs + checkJs + strict` — the only reason that happened is that
  `check-jsdoc.mjs` now asserts its own list covers every file in `lib/`, so a new module cannot be added
  outside the type-checking perimeter.
- Full gate **22 arms GATE GREEN ×3**; `check-i18n` PASS with the 0.8.0 entry in all ten CHANGELOGs.

## 0.7.0 — 2026-11-23

> Published 2026-11-23T18:54:04.951Z (registry `time` for 0.7.0, read from the packument, not from a commit date).

**The gap that was "you cannot even start a program" is closed, and the binary permission gate becomes
one ceiling over eleven declared rungs.** Three new actions, one authorization model, an audit trail,
two new refusal codes' worth of vocabulary... in fact exactly three new codes and fourteen unchanged.

### Added — three desktop actions

- **`launch`** — starts a program by name or absolute path, behind **two switches that do not imply each
  other**: `appLaunchAllowed` (the capability) and `appLaunchAllow` (an **exact, case-folded** whitelist,
  empty by default = nothing may launch, no wildcard and no prefix match, so `notepad` never authorises
  `notepad-helper.exe`). Refused with `app_launch_denied` before any worker request — asserted with a
  counted worker, and re-checked inside the engine against the same table, because a permission that
  lives in only one process is a permission that can be reached around by calling the other. A process
  with no window yet answers `ok:true` + `hwnd=""` + `detail=window-not-yet` (measured:
  `MainWindowHandle=0` for 1348 ms on a cold notepad) rather than pretending the start failed or the
  window exists. Arguments are passed through as given and written to the audit log: a whitelist vouches
  for a program, not for what it is told to do.
- **`clipboard`** — read/write, text and image. A text read reports its **length and never the payload**
  (the clipboard may hold a token the owner copied seconds ago), values are capped at 64 KB with
  `truncated` stated, an image write accepts a `shotId` so a screenshot can go straight in, and a
  clipboard holding neither is refused with the format names it did find.
- **`window`** — `minimize`/`restore`/`move`/`resize`/`topmost` on ONE hwnd. Every op is verified by
  reading the window's own state back (`IsIconic`, `GetWindowRect`, `WS_EX_TOPMOST`), not by the
  syscall's return value, and the result carries `foregroundTaken` measured on both sides of that call:
  `restore` activates by definition (SW_RESTORE measured: foreground moved), and saying so is the honest
  answer rather than hiding it or refusing the op that was asked for. No "all windows" op exists.
- The action count is **8 → 11**, kept in step in four places (`ACTIONS`, the discriminator enum,
  `tools.json`, `types/index.d.ts`) with a check-types log line that now READS those counts from the
  contract instead of reciting a literal — the 0.5.0 wording would have had a green gate announcing
  "8 actions" the moment there were eleven.

### Changed — one ceiling instead of one switch per capability

- Every action now declares `requiresTier` (`readonly|quiet|flash|takeover`) — the LOWEST rung it can
  ever need — and the owner sets one `policy` (`readonly|quiet|balanced(default)|full`). Adding a
  capability never means adding a setting, and an **undeclared** action is graded `takeover` rather than
  allowed: silence about a capability must not read as permission for it. `clipboard` is the one action
  whose halves differ, so `requiresTierFor` refines it (`read`=readonly, `write`=flash) and a
  `readonly` owner can still read.
- Validation order is the safety design: `paused → policy → takeoverAllowed/keyInjectAllowed → launch
  gate + whitelist → idle check → the door table`. Each step is tested by making two gates disagree about
  which one spoke, so an order change fails a test instead of silently changing what a refusal means.
- **`takeover:true` now needs `policy:'full'` in addition to `takeoverAllowed` — an intentional
  tightening, and the one breaking consequence of this release.** An existing setup that enabled
  takeover will see `policy_denied` until the ceiling is raised; the refusal names both knobs and which
  one to turn. The same applies to `keyInput:"inject"`.
- **`user_active` instead of a dialog.** When the last physical input is younger than `policyIdleMs`
  (default 3000 ms) a takeover-tier call is refused and NOTHING is interrupted — the upstream design
  opens a 10-second countdown even while the owner is typing, and an interrupt presented as consent is
  just a second disturbance. `forceUserActive:true` overrides it explicitly, bypasses nothing else, and
  is recorded in the audit as `forced:true`.
- New codes `app_launch_denied`, `policy_denied`, `user_active` (14 → **17**), each naming a SETTING as
  its next step — which is what distinguishes them from the fourteen that name a state of the target.
- **Audit log**: one JSONL line per action to `%LOCALAPPDATA%\wpm\audit.log`, for allow AND deny
  (a trail that records only refusals is silent about the times the guard had nothing to do with),
  fields `ts, action, hwnd, tier, policy, decision, code, userActiveAgeMs, effect, latencyMs` plus
  `target`/`args` for launches and `op`/`format`/`chars` for clipboard calls. Content is never recorded.
  `auditKeep` (default 2000) prunes oldest-first; a failed write is reported, not swallowed.

### Fixed

- **`Clipboard.Flush()` does not exist on this engine's runtime.** The first version of the clipboard
  branch threw "Clipboard does not contain a method named 'Flush'" — `Flush` is .NET Core, and the
  platform floor is Windows PowerShell 5.1 (.NET Framework 4.x). Now `SetDataObject($v, $true)`, which
  is also the call that makes the data outlive the process.
- **A refusal handler that read a key its branch never sets.** `Wait-WpmAppWindow` answers three shapes
  (window found / not yet / process gone) and `Invoke-WpmWindowOp` carries `activated` only on one op;
  under `Set-StrictMode 2.0` those reads threw and surfaced as `action_failed` on a call that had
  actually worked. Presence is now tested per branch.
- Booleans in `window` details are lower-cased (`topmost=true`, not `Topmost=True`), matching every
  other field this engine writes.

### Gates and tests

- Gate 21: `scripts/check-policy-table.mjs --self-test` — every action declares a rung, the rung exists
  in the ladder, the ladder in `lib/policy.js` and the one in `src/engine/decide.ps1` are THE SAME LIST
  IN THE SAME ORDER, and every `requiresTierFor` op is an op the tool can actually receive. Five
  mutations, each seen red. The copy is deliberate (host and engine each need the comparison in their own
  process); the check is what makes two copies one rule.
- `scripts/check-jsdoc.mjs` now asserts that `tsconfig.checkjs.json` covers **every** file in `lib/`. The
  hand-kept list had silently left `lib/policy.js` and `lib/audit.js` unchecked while the gate reported
  "7 files, 0 errors" — a new module nobody adds to a list is a module whose annotations are prose.
- `test/desktop-actions.mjs` (new, 42 assertions): the launched program's window is found and read
  through the engine, then verified by a SECOND process that knows nothing about wpm (`IsWindow`,
  `IsIconic`, `GetWindowRect`, the ex-style bit); clipboard text and image round-trips; all five window
  ops with two readings each; and the audit log checked for shape — launch lines carry target+arguments,
  clipboard lines carry no payload, denials carry their code, forced overrides are distinguishable.
- `test/plugin-test.mjs` gains the gate-order arms (policy before the per-tier gates, both launch
  switches, `readonly` still serving reads, an exact whitelist hit forwarded) and counts request
  DELTAS rather than absolute zeros, so a forwarding arm inserted earlier cannot make a gate test pass
  by accident. 98 → 108 assertions.
- Full gate: **21 arms, `GATE GREEN` ×3**; `check-no-cursor-control` unchanged (two whitelisted primitive
  uses, same file list) — adding launch/window did not open a door to `MOUSEEVENTF_*`/`mouse_event`/
  `keybd_event`; `check-frame-single-source` still sees exactly one `CopyFromScreen` call site.
- Zero install dependencies unchanged.

## 0.6.0 — 2026-11-23

> Published 2026-11-23T17:25:44.824Z (registry `time` for 0.6.0, read from the packument, not from a commit date).

**`type` stops reporting the send and starts reporting the field, and the screenshot says which path
painted it.** Four input-reliability additions on the existing `type` path, one capture swap, one gate,
and a shipped defect that only this batch's test found. No refusal code changed anywhere in this
release, deliberately: every new fact is a state of the target or of the read, not an error in the
call, and a caller that branches on codes must keep branching on the same twelve.

### Added — reading the write back

- **`effect=readback-verified`, the fourth value.** After the settle window the engine reads the value
  back — `WM_GETTEXT` on the message door, `Current.Value` on the UIA `value`/`legacy` patterns — and
  grants the value only when the read equals a prediction built from measurements **the control
  itself** reported: the value it held before, its own `WM_GETTEXTLENGTH`, its own `EM_GETSEL` answer
  for where a typed character lands. A field that does not expose its text (measured: `ES_PASSWORD`
  returns an empty string while the length stays real) says `readback=unavailable` and is not upgraded;
  a value that comes back different says `readbackMismatch=true` and is not upgraded — and the call is
  still `ok:true`, because an application that reformats input has not failed.
- **`caretPosition: idle | start | end`** on `type`, message door. `idle` touches nothing; `start` is
  `EM_SETSEL(0,0)`; `end` is `EM_SETSEL(len,len)` with `len` read from the control — **not** the
  documented `-1`, which measured as a no-op on WinForms EDIT (the typed character went to the front).
  The result reports `asked=` and `applied=` separately because on a buffer holding newlines the
  numeric end can land inside the text (`asked=6 applied=4,4`); that is stated, not smoothed over. The
  UIA `value` channel replaces the whole value and has no caret to move, so it answers
  `caretIgnored=value-pattern` instead of pretending.
- **Focus re-measured at the moment of sending**: two `Get-WpmFocusEntry` readings around the door call;
  a difference reports `focusMoved=true`. A warning, never a refusal — refusing here would kill correct
  writes to be safe about a fact the readback already judges better.
- **Disabled-target detection** via `IsWindowEnabled`: `disabled=true` in `detail` and `effect` pinned
  to `unverified`. Measured reason: a disabled window answers every message we send — `WM_SETTEXT` even
  still lands — while Windows throws a click at it away, so the one thing it must not earn is an effect
  claim.
- **`captureBackend=bitblt|gdiplus`** on every screenshot, in the text and the structured result.

### Changed — the capture path

- `Get-WpmScreenshot` now prefers a direct GDI `BitBlt` off the **screen** DC and falls back to
  `Graphics.CopyFromScreen`. Same source semantics on purpose (an occluding window stays visible in the
  picture, the coordinates stay the ones a click uses); `GetWindowDC`/`PrintWindow` would have been a
  different product. Measured on this host: capture 16–21 ms against 22–33 ms for 1920×1080, PNG encode
  37–39 ms in both paths — **the encoder is the bottleneck, not the capture**, which is why JPEG (6 ms,
  and text smears), WIC (158 ms) and 24bpp (7 % smaller) were each measured and each rejected. A
  separate probe established equivalence on a **still** scene rather than by file hash, because two
  captures of a live desktop cannot match by construction: identical size, both non-blank, 0 maximum
  per-channel difference over 17 388 sampled points, byte-identical PNGs — with the reported difference
  that `FromHbitmap` yields `Format32bppRgb` where `CopyFromScreen` yields `Format32bppArgb`.

### Fixed

- **`type` with `replace:true` threw on every target since the message door existed.** The `WM_SETTEXT`
  binding was declared as `SendMessageStrW`, an export `user32.dll` does not have, so the first call
  raised `EntryPointNotFoundException` and surfaced as `action_failed`. No gate could see it — the parse
  gate checks syntax, and no test in the repository drove `replace:true` through the door. The entry
  point is now pinned explicitly and the arm ships in `test/readback-truth.mjs`.
- `scripts/check-types.mjs` reported "all 8 actions, 14 refusal codes" from a hardcoded string; the
  counts are read from `src/schema/tools.json` now, so growing the contract cannot leave a green gate
  reciting an outdated number.

### Gates and tests

- Gate 20: `scripts/check-shot-backend.mjs --self-test` — fast path called, GDI objects released in a
  `finally`, the fallback reachable and guarded, `captureBackend` produced → forwarded → printed. Seven
  mutations, each seen red; the first run of the gate caught two of its own vacuous assertions this way.
- `test/readback-truth.mjs` (new, 36 assertions) grades against the value the **application** wrote
  about itself from inside its own process, never against our own read. Its falsification arm is a
  read-only WinForms edit — which silently refuses `WM_CHAR` while honouring `WM_SETTEXT` — so the run
  contains both a refusal that must not upgrade and, on the same control, a write that must.
  Two other falsification candidates were eliminated by measurement first (a bare `LF` is preserved
  verbatim; WinForms enforces `MaxLength` in its own handler, not through `EM_SETLIMITTEXT`).
- `test/plugin-test.mjs` carries the four-value `effect` list and asserts the host never upgrades an
  engine result on its own. Full gate: **20 arms, `GATE GREEN` ×3**; desktop regression
  hud / takeover / keyinject / signal / overlay / marker all pass.
- Zero install dependencies unchanged: no new package, no network surface, no mouse injection
  (`check-no-cursor-control` still green with the same two whitelisted uses).

## 0.5.0 — 2026-11-23

> Published 2026-11-23T14:19:37.293Z (registry `time` for 0.5.0, read from the packument, not from a commit date).

**The frame becomes something the caller can read, and the coordinate arithmetic leaves the model.**
Three read actions, one new refusal code, and one planned invariant that measurement destroyed — kept
in this entry rather than quietly dropped.

### Added — the read paths

- **`snapshot`**: one `FindAll(Descendants)` + `IsOffscreen` pass, numbered from 1, each row carrying
  control type, name, automation id, screen rect and the UIA patterns it exposes. Measured: 816
  descendants / 71 visible / 291 ms on an Electron window; 626 / 173 / 45 excluded on a browser page.
  `0 element(s)` is reported as a real state and deliberately does **not** reuse `uia_tree_empty`
  (that code means the application has accessibility switched off, and its next step is a relaunch).
- **`label` addressing**: `click`/`type`/`focus` accept `label` + `snapId`. The label is resolved back
  to the UIA **element** by runtime id (measured stable across queries, 71/71), so a labelled action
  keeps the silent pattern path instead of degrading into a coordinate click. A labelled `click` still
  requires its point, and the point must fall inside the labelled element.
- **`screenshot`**: `CopyFromScreen` over the DWM frame, PNG to `%LOCALAPPDATA%\wpm\shots\` (newest
  `shotsKeep` kept, older files deleted), and the mapping returned as DATA — `screenRect`,
  `imageSize`, `scale`, `identity`, `frame`, `dpiAware`. The image itself is not inline: a plugin
  cannot mint an image block without the host's attachment service (measured), so the caller reads
  the file.
- **`space:"image"`**: `click` accepts image pixels plus a `shotId` and the ENGINE converts them
  (`screen = rect.left + round(imageX / scale)`), then runs the unchanged point-ownership assertion,
  proof window and `effect=` reporting. A shotId that was never issued, or already pruned, is
  `stale_ref` — never reinterpreted as screen pixels.
- **`preview`**: draws the marker at a point and reports, as TEXT, the element the OS says is under
  it (name / control type / automation id / rect). A preview writes no input-queue entry, takes no
  focus, produces no proof window, and answers with text so confirming a point never depends on a
  picture.
- **`stale_ref`**, the fourteenth refusal code: a reference to a previous generation of engine output
  (a pruned shotId, a superseded snapId, or `space:"image"` with no shotId, which is refused before
  any worker request). `needs_facts` was not reused: mixing the two would make `check-refusals`'
  case binding a lie.
- Three settings: `snapshotMaxElements` (300), `screenshotMaxWidth` (0 = unscaled), `shotsKeep` (10).

### Corrected — the invariant measurement refuted

The plan proposed a runtime self-check: *every reported element rect must be contained in
`screenRect`*. Measured on eight live windows, it is false for ordinary trees: Chromium/Electron
report virtualized content far outside the viewport (overhangs of 3px, 18px, 287px and **2720px**),
so the rule would refuse whole classes of windows. The deeper reason it cannot work: element rects are
absolute screen pixels; they do not depend on the frame at all, and `GetWindowRect` is *larger* than
the DWM frame, so a wrong frame is still "containing" everything.

What replaced it, with each part tested for non-vacuity:

- elements that do not overlap the capture are **excluded and counted** (`outsideFrame=N`) — a number
  you cannot point at would be a trap;
- the frame is cross-checked against the window rect the accessibility tree itself reports
  (`frameCheck=pass|fail|unknown`, tolerance 2px; measured insets are exactly `0,0,0,0` for borderless
  windows and `8,8,8,8` for shadowed ones), and `frameInset` prints those numbers as data;
- `scripts/check-frame-single-source.mjs` pins the property that *can* be enforced: exactly one
  function decides the capture rectangle, both consumers use it, only one `CopyFromScreen` site
  exists, and the snapshot's self-check is wired to a refusal.

### Added — gates and suites

- `scripts/check-shots.mjs`: retention cannot overflow, and a file named `.png` must actually be a
  PNG (magic + IHDR + non-zero dimensions). Validates the real shots directory and plants its own
  defects under `--self-test`.
- `scripts/check-frame-single-source.mjs`: the single-source property above, with four mutations
  proven red under `--self-test`.
- Full gate count 17 → **19** (the plan said 18; refuting the runtime invariant made a second
  structural gate necessary, because a structural claim with no gate rots).
- `test/geometry-truth.mjs` (45 assertions) and `test/snapshot-test.mjs` (26 assertions), both driven
  by an app-side oracle plus `test/geometry-oracle.ps1`, an independent DWM/PNG measurement that
  shares no code with `src/engine`.

### Fixed

- **`uia_tree_empty` was being reported for windows that plainly have a door.** The diagnosis ran
  whenever the UIA probe found no pattern, including the case where it found no pattern *because the
  caller named an element*: naming one suppresses a WinForms message door (a window message cannot
  address "the control called X"), the scan then finds nothing drivable, and the engine answered
  `uia_tree_empty` — "the application has accessibility switched off; relaunch it with
  `--force-renderer-accessibility`". That advice is wrong about the cause and does not apply to
  WinForms at all: we had measured a real door on that window and shut it ourselves. The diagnosis now
  requires the target to have **no door at all**; a target with a door gets `unreachable` ("nothing
  addressable at that name"), whose next step exists. Non-vacuity was checked in both directions: the
  genuine accessibility-off sample (uTools) still answers `uia_tree_empty` from a click, and the
  WinForms positive control now answers `unreachable`.
- `test/refusals-test.ps1` could not run three documented decision cases: its facts map never learned
  R3's `takeoverRequested` / `keyInjectRequested` / `keyInjectAllowed` / `hudReady` /
  `foregroundIsTarget`, so they threw `unknown facts field` instead of exercising the code. Found by
  running the suite at HEAD, where it was already red.
- **The cursor-drift assertions were flake generators, and one of them was hiding in the gate.**
  "Is the pointer back" is graded from two external reads, and the pointer is shared with the owner.
  Measured with a human at the desk: the same assertion produced drift of 11 px, then 213, then 649,
  while re-running with nobody touching the mouse passed every time — the instrument was reading
  somebody else's motion. `signal-test` and `takeover-test` now grade that assertion only when
  `GetLastInputInfo` shows no physical input inside the measured window, and SKIP with the age and the
  window printed otherwise (the same discipline `overlay-test` already used for its desktop-sensitive
  arms). Both halves were verified: with input present it SKIPs and says why; after a 7-second lull it
  PASSes and actually grades. The interference-free half — the engine's own `cursorAfterX/Y` read-back
  must equal `cursorBeforeX/Y` exactly — stays a hard assertion in both suites.
- `Invoke-WpmAction` no longer makes `-Hwnd` mandatory: PowerShell refuses to bind an empty string to
  a mandatory `[string]`, which turned a legitimate full-screen capture into a binding error. Every
  windowed action still checks liveness and answers `no_hwnd`.

### Notes

- Non-vacuity was proven by injection, not asserted: the rect comparison rejects the `GetWindowRect`
  rect and a +10px shift; a generated all-white PNG reads blank; the frame predicate says yes to the
  measured pair and no to a frame that pokes outside it; every structural mutation turns its gate red.
- The `CHANGELOG.md` **inside the 0.5.0 tarball** still carries the pre-publish "working date" line,
  because the tarball is frozen at publish time and the registry time was written back afterwards.
  This entry (in the repository) carries the real one: `2026-11-23T14:19:37.293Z`. The same
  retroactivity applied to 0.4.0's README, and is recorded there for the same reason.
- Two things this release did **not** fix, stated rather than hidden:
  - This host's `UIAutomationClient` has no `LegacyIAccessiblePattern` type at all (measured:
    `Unable to find type`), so any target that exposes only the MSAA bridge — WinForms among them —
    can never yield a pattern here. The engine already treats a missing pattern type as one missing
    type rather than a dead engine, and the WinForms cases now answer honestly, but the *capability*
    is absent on this machine and the docs do not claim otherwise.
  - `maxElements` truncates in **tree order**, not by relevance. On an Explorer window the first 40
    elements are the status bar, so "the control is not in the frame" can mean merely "the cap was
    low". The next step is printed with the frame (raise `maxElements`, or set
    `interactableOnly:false`); no relevance ranking was invented, because "why is this row ranked
    higher" is a question the tool could not answer with a fact.

## 0.4.1 — 2026-11-23

> Published 2026-11-23T11:07:25.234Z (registry `time` for 0.4.1, read from the packument, not from a commit date).

**A documentation release that exists because the front page was wrong.** No runtime change: `lib/`
and `src/engine/` are untouched, byte for byte, and the tarball's JavaScript is identical to 0.4.0's.

### Fixed
- The README opened with a "what's new in 0.2.0" block. A 0.4.0 package whose first line announced
  0.2.0 is not a cosmetic problem -- it is the front page of the contract stating the wrong contract,
  and it had already survived one release unnoticed because nothing was checking it.
- The README never mentioned the typed surface at all, while `types/index.d.ts` was the headline of
  0.3.0 and got stronger in 0.4.0. New `## Typed surface` section, after Install.

### Added
- The release line at the top of every README names the version that actually ships, and a gate now
  compares it to `package.json`. Staleness is a red gate instead of something a reader has to notice.
- A gate that the nine translated READMEs carry a byte-identical English body under their
  "English canonical text follows" note. That identity is what makes the note true, and it was
  silently breakable: a one-file edit to `README.md` left nine files claiming to reproduce a body
  they no longer matched.
- `check-types.mjs` gained a phase that resolves the package **by name** out of a throwaway
  `node_modules` in the OS temp dir, and requires the compiler to reject a deliberately wrong action
  *by name*. The previous gate imported `../types/index.js` by relative path and never asked
  `package.json` anything -- so deleting the `types` condition from `exports["."]` would have left
  every gate green while every `nodenext` consumer broke with `TS7016`.
- A preflight assertion that both `types` and `exports["."].types` resolve to the shipped file and
  that `files` includes `types/`. Measured: the two fields serve different resolvers and neither is
  removable on the assumption that the other covers it.

### Notes
- Every new check was proven non-vacuous by injecting the fault it exists to catch: a stale release
  line produced ten failures, one drifted line in a translation was reported with its exact line
  number and both versions, a removed `types` condition turned the preflight red, and widening
  `WpmAction` to `| string` silenced the instrument and turned the by-name phase red.
- `CHANGELOG.md` inside the 0.4.0 tarball cannot be changed retroactively; this is why the fixed
  README reaches npm only from this version onward.

## 0.4.0 — 2026-11-23

> Published 2026-11-23T10:47:57.110Z (registry `time` for 0.4.0, read from the packument, not from a commit date).

**Nothing about the plugin changed; everything about proving it did.** 0.4.0 has no runtime change at
all -- the seven files under `lib/` differ from 0.3.0 by comments and JSDoc only, and that is verified
node by node against the previous revision (identical abstract syntax trees, 6739 nodes in `index.js`,
2625 in `engine.js`, 3154 in `proof-window.mjs`), not asserted in a commit message. What it adds is the
machinery that turns "this comment is true" into a gate instead of a promise.

### Added
- `tsconfig.checkjs.json` + `scripts/check-jsdoc.mjs`: the whole of `lib/` is checked under
  `allowJs + checkJs + strict`. 107 errors before the annotations, 0 after. No new dependency: the
  compiler is the workspace's own, and no `@types` path is written into a repo file -- it is derived
  from where the compiler was found, so a machine without one gets a NAMED SKIP, never a red gate that
  really means "this box lacks tsc".
- The hand-written `types/index.d.ts` is now the source of truth for the implementation as well: the
  `lib/` annotations `import()` it, so renaming a field there turns `lib/index.js` red. Verified by
  doing exactly that (2 errors) and reverting.
- `scripts/find-tsc.mjs`: the compiler search that `check-types.mjs` and `check-jsdoc.mjs` share, so the
  two gates can never disagree about which compiler they tested against.
- `lib/peers-tools.js` and `lib/peers-schemastery.js` carry `// @ts-nocheck` with the reason written
  down: they are the host-peer boundary, and a stub type there would assert a shape nobody verified.

### Fixed
- `test/uia-click-target.ps1` wrote an oracle BEFORE `ShowDialog()`, when `ActualWidth` is still 0 and
  `PointToScreen` throws. The catch-all wrote `{-1,-1}` and the reader accepted the first parseable
  snapshot, so on a loaded machine the arm reported four failures that looked like product defects.
  The pre-show write is gone; the reader now only accepts a snapshot whose both centres are real.
- That same target came up with `Topmost="False"`, so it could sit BEHIND whatever held the foreground
  and the engine's element probe correctly found a foreign window:
  `unreachable ... the element under that point does not belong to the target window`. That refusal was
  the product behaving properly -- a covered window SHOULD be refused -- and the harness was asserting
  against a window it had never put on top. Fixed in the harness, not in the engine.

### Verification
- 16 gates, `GATE GREEN` on three consecutive runs.
- Desktop suites: hud 24/24, takeover 25/25, keyinject 11 with one named skip (host-managed terminal),
  signal 6/6, overlay 16/16, marker 10/10.
- `uia-click-truth` 11 consecutive green runs after the two harness fixes; before them, 3 of 5 failed.
- Zero install dependencies unchanged: `dependencies` and `devDependencies` are still absent, and
  `clone && install` still needs no toolchain.

## 0.3.0 — 2026-11-23

> Published 2026-11-23T09:21:29.737Z (registry `time` for 0.3.0, read from the packument, not from a commit date).

**Ten languages, and a typed public surface.** 0.2.0 was the capability release; 0.3.0 is the
reachability release. The documentation now ships in the ten DSH ecosystem languages
(`en zh ja ko fr de it ru es pt`), with a language bar on every document and 中文 as a first-class,
one-click switch beside English. The two install cases are finally stated honestly: `desktop` is
Electron-managed and can only be supplemented by hand with the built-in pnpm (never
`dsh plugin add`), while non-desktop profiles accept both `dsh --profile ... plugin add` and
`pnpm add`. A public `types/index.d.ts` now types every action, all thirteen refusal codes, and
the takeover fields, verified by a strict `tsc --noEmit` consumer gate.

### Added
- 27 translated documents (9 languages × README/CHANGELOG/INSTALL) with a complete 10-language
  language bar; English remains canonical.
- `types/index.d.ts`: `WpmAction`, `WpmArgs`, `WpmResult`, `RefusalCode`, `KeyInputMode`,
  `WpmWindow`, `WpmExec`, `WpmTool`, plus the module exports; `types` field and dual
  `types`/`default` export condition.
- Two gates: `check-i18n.mjs` (structure, not prose) and `check-types.mjs` (strict tsc consumer,
  NAMED SKIP when no compiler is present).

### Documentation
- INSTALL rewritten to exactly two cases; pnpm `minimumReleaseAgeExclude` cooling-window guidance
  added to every language.

## 0.2.0 — 2026-11-23

> Published 2026-11-23T06:26:52Z (registry `time` for 0.2.0, read from the packument, not from a commit
> date).

**The promise changes shape, so the version changes major-minor.** 0.1.x said: no physical input at
all, ever. That was true and cheap to enforce by absence. 0.2.0 keeps it as the DEFAULT and adds an
opt-in tier that can move the cursor and type into the foreground window — which means the old claim
cannot stay as written, and a release that quietly kept the old wording would be the exact failure
mode this project keeps writing gates against.

### Added — the takeover tier (`takeover:true`)

- **A fourth tier.** `quiet` (window messages) and `bounded-flash` (UIA pattern, one reversed flash)
  are unchanged. `takeover` is entered only by an explicit request AND with both settings gates on;
  it places the real cursor on the action point, holds the focus for the duration, and always
  restores. `refuse` is unchanged.
- **The HUD's phase is a colour, not a sentence.** `arming` is amber, `active` red, `done` green —
  encoded twice (whole surface tint + a 5px accent bar) because the owner is looking at the target
  window, not at a 470×104 window in the corner. `test/hud-test.ps1` asserts it from the real pixels
  (C18, five arms: each phase's dominant hue, all three distinct, and the surface tint changing too).
- **A three-phase HUD as a hard precondition.** `arming` (default 800 ms, cancellable) → `active`
  (elapsed/limit clock and injected-character count) → `done`. `WS_EX_TOPMOST|WS_EX_NOACTIVATE`,
  `ShowActivated=false`, measured to leave `GetForegroundWindow()` unchanged. Empty space is
  click-through via a `WNDPROC` subclass returning `HTTRANSPARENT`; the button stays clickable.
  No HUD ⇒ `takeover_unavailable`, never a silent takeover.
- **Three interruption paths, one flag.** HUD stop button, a global abort chord (candidates from
  `Ctrl+Alt+X`; the one that actually registered is displayed and reported as `abortChord=`), and the
  host's cancellation (`exec.signal` → `%LOCALAPPDATA%/wpm/takeover-abort.<pid>` latch file, because
  the worker is single-threaded and cannot read a request mid-action). Interruption returns
  `takeover_aborted` WITH `cursorRestored` and `injectedChars`.
- **Keyboard injection, takeover-only** (`keyInput:"inject"`). `SendInput` + `KEYEVENTF_UNICODE`,
  per character, interruptible every 8 characters or 50 ms. The foreground is asserted to BE the
  target before sending and re-asserted at send time — measured: text sent while another window was
  in front landed in that window. Success reports `effect=reported-by-send`, never "verified".
  No hardware scancode is carried; a scancode-only target would ignore it (documented limitation).
- **New refusals, three copies kept in step:** `takeover_unavailable` and `keyinject_unavailable`
  (decision layer), `takeover_aborted` (runtime layer).
- **New settings:** `takeoverAllowed=false`, `keyInjectAllowed=false`, `takeoverMaxMs=10000`,
  `takeoverArmMs=800`. Both gates default OFF so an upgrade cannot start moving the cursor by itself.
- **New gates:** `check-no-cursor-control.mjs` became a whitelist (`SetCursorPos` only in
  `takeover.ps1`, `SendInput` only in `input-inject.ps1`, mouse events banned everywhere), and a new
  `check-takeover-path.mjs` asserts G1–G5 (file confinement, branch-scoped loading,
  HUD-checked-before-act, move-and-restore in one `try/finally`, keyboard-only events) and proves
  itself non-vacuous by injecting one violation per assertion. `check.mjs` now runs 11 gates.
- **`proof` grew a declared takeover:** cursor motion on this tier is reported as `declared`, but
  `cursorRestored=false` is a hard `proof=fail` with the reason 「借了未还」.

### Withdrawn — the terminal claim was measured false

The plan for this release was to drive a terminal by typing into it. Two probes disagree, on this
host, with everything else held correct: `scripts/probe-console-inject.ps1` sent 242 Unicode events
into a dedicated Windows Terminal window (foreground verified, Enter sent) and the shell executed
nothing; `scripts/probe-console-scan.ps1` repeated it with layout scan codes (262 events) and got the
same result. GUI targets are unaffected — the same code types Chinese text into a WinForms edit
successfully. So `terminal_no_door` stays, its reason now points at what DOES work (a target with a
real door), and the documentation says plainly that the terminal is neither writable nor readable
here. A capability that cannot be demonstrated is not shipped as a promise.

### Fixed / hardened

- **The marker had a white square behind it.** `overlay.ps1` set `AllowsTransparency` but never set
  `Background`, and a WPF `Window`'s default background is `SystemColors.WindowBrush` (white) — so the
  22px marker painted an opaque white tile with the blue ring inside it. Geometry could not see this
  (the rect was correct and click-through still worked), which is why it survived every existing arm.
  Fixed with an explicit `Transparent` background and pinned by a NEW PIXEL ARM in
  `test/overlay-test.ps1`: `PrintWindow(PW_RENDERFULLCONTENT)` the marker and assert the corners are
  unpainted while the centre still carries the ring. Measured before/after with the same probe — corner
  rgb **217,217,217 → 0,0,0**, centre rgb **166,204,217 → 0,38,51**; removing the fix turns the arm red.
- `lib/config.js`: on the Schemastery path, unknown setting keys were silently carried into the
  validated value (a typo looked accepted while doing nothing). They are now rejected, matching the
  shim's rule that the plugin test already pinned.
- `docs/refusals.md`: `terminal_no_door` no longer claims "no child HWND" — the measured truth is
  "three child HWNDs, none writable" (drag bar, DirectComposition target, 0×0 input sink).

### Measured for this release (re-runnable from `scripts/`)

- `SetCursorPos(+40,+20)` read back exactly, restore landed exactly (`probe-setcursor-pos.ps1`).
  The elevated-foreground arm could not be arranged from a non-elevated process — recorded as
  unmeasured, not guessed.
- Injected text goes to the FOREGROUND window, not the intended one (`probe-sendinput-unicode.ps1`, B
  in front ⇒ text in B and nothing in A; A in front with Chinese ⇒ landed in A).
- HUD click-through: `HwndSource` hook receives `WM_NCHITTEST` but cannot change hit-testing; a
  `WNDPROC` subclass works (`probe-hittest-children.ps1`).
- Desktop test arms (manual, because they move the real pointer): `test/hud-test.ps1` 19/19,
  `test/takeover-test.ps1` 22/22, `test/keyinject-test.ps1` 11/11 with one skip (the real-console
  arm, superseded by the two console probes above).
## 0.1.6 — 2026-11-21

Two failures that shared one refusal code are split — because the reader's next step differs.

**The defect.** Everything door-less came back `unreachable`. Two of its causes are opposites: a
tree that was never populated (the application has UI Automation off — measured on this desktop:
uTools walks to zero content elements on three in-place reads spanning 2.2 s and never grows one),
and a probe that threw (the tree could not be measured at all). The probe's own diagnostic was
already being produced and then wasted: `uiaErr` reached the result object only as a reason-string
suffix that nothing branched on — 0.1.5's point-probe work found it as dead data. A caller reading
`unreachable` could not tell "pick another target" from "make the app enable accessibility" from
"read the exception".

**Fixed**
- **`uia_tree_empty`** — the walked tree holds **zero content elements**. The criterion is
  structural, not numeric: Pane/Group/Image/Text/Thumb/Separator/TitleBar are the window's own
  shell; anything else (Button, Edit, Document, Custom) is something an application chose to
  expose. Count alone lies — an a11y-off Chromium window still exposes one
  `Chrome_RenderWidgetHostHWND` shell pane, and the same uTools window measured raw=0 and raw=1
  the same day depending on its own state while content stayed 0 throughout. The reason states
  the observation, not an exclusive cause: a provider that answers nothing (a hung pump) reads as
  empty too, instantly, without throwing — that second cause is documented, not hidden.
- **`uia_probe_failed`** — the probe threw before it could measure; no conclusion about the
  target is licensed. The exception text rides the reason as `[uia: …]`. Measured: WM_CLOSE
  landing 40 ms into the call (between the `IsWindow` check and `FromHandle`) returns this code
  with the original exception text, not `unreachable`. Probe failure outranks tree-empty — a
  measurement that threw cannot also certify emptiness — and a usable door outranks both.
- **The refusal reason carries the probe's context for all three codes**: which point was probed
  and what it found there, plus the exception when one exists. A diagnosis with the evidence
  redacted is not a diagnosis.

**Also**
- The reverse assertion about Chromium's "lazy" accessibility is written where the next reader
  will trip over it (`scripts/chromium-a11y-flag.mjs` conclusion, README's measurement section):
  the same window re-read in place three times (+0/+700/+1500 ms) never grew content, an a11y-on
  tree answers completely on the first query — so the engine does NOT re-query with a deadline
  and no retry exists anywhere. The instrument ships:
  `scripts/uia-tree-content.ps1` reads the same two counters with the same shell-type table the
  engine decides on.

Measured instances behind every claim above: real-window end-to-end refusals for all three codes
(`uia_tree_empty` via both the scan and the point path on uTools; `unreachable` on a tree-alive
window; `uia_probe_failed` on a mid-probe destroy), decision-table arms for each new branch and
its precedence, and `refusals-test` 11 passed with 2 codes still declared uncovered
(`action_failed`, `restore_failed`).

## 0.1.5 — 2026-11-21

A click that acted on the wrong control, and returned `ok:true` while doing it.

**The defect.** The contract (`src/schema/tools.json`) makes `x`/`y` **required** for `click` and says
a point that does not resolve inside the target is refused "instead of being sent somewhere else".
The message tier honours that (`Resolve-WpmChildAtPoint`). The **UIA tier did not read `x`/`y` at
all**: it scanned descendants and invoked the FIRST element carrying any usable pattern, then
reported success. On any target without a message door — WPF, UWP, WinUI3, i.e. most modern
applications — `click` at the coordinates of one control operated on a different one entirely, and
the marker was still drawn at the requested point, so the product's own evidence pointed at a place
it had not acted on. This is worse than a refusal: a refusal is honest, this was a wrong action
wearing a success report.

Measured, not inferred. A two-button WPF target at known coordinates, with the click counters
written by the handlers themselves:
- pre-fix engine, click aimed at **Bravo**: `alpha 0->1`, `bravo 0->0`, `last='alpha'`, result `ok:true`
- fixed engine, same call: `bravo 0->1`, `alpha 0->0`, `last='bravo'`, `channel=uia tier=bounded-flash`

**Fixed**
- The UIA tier resolves the element **at the point** (`Resolve-WpmUiaElementAtPoint`,
  `AutomationElement.FromPoint`), climbs to the nearest ancestor carrying a usable pattern, and
  refuses when the point does not belong to the named window. Naming an element with
  `elementName` still takes the by-name path: there the caller asked for that control.
- **Ancestry is proven before the pattern is looked for.** The first version of this fix searched
  while climbing and returned on the first pattern — which reproduced the original defect one level
  down: a point outside the target climbed into the taskbar, found a patterned button there,
  invoked it and answered `ok:true`. Caught by the "point outside the target" arm of the new test,
  not by review.
- `uiaErr` was produced and read by nobody (`grep` found zero consumers), so a walk that *threw*
  reached the caller as "no message door and no usable UIA pattern" — a factual claim that may be
  false. The probe now also carries `uiaReason`, and a refusal appends what the point probe found,
  so `unreachable` no longer collapses two different worlds into one sentence.

**Added**
- `test/uia-click-target.ps1` — a two-button WPF target that publishes its button centres in
  **physical pixels** (the test that computed them itself was 1.5x off; that DPI lesson is written
  into the file) and writes click counts from the handlers that fired.
- `test/uia-click-truth.mjs` — 12 arms, and a new gate (`scripts/check.mjs`, now 13). It fails in
  both directions: point-at-Bravo must bump Bravo and not Alpha; a point outside the target must be
  refused, must fire neither button, and must say *why*.

**Unchanged** — the refusal-code set, the pure judgment, the message tier, the marker.

## 0.1.4 — 2026-11-21

(Registry time is the authority for the timestamp; same convention as below.)

The source became reachable. Until now the package had **no repository, homepage or bugs field** —
not an oversight at authoring time, but a consequence of the repo not existing: there was no URL to
put there. `git remote -v` was empty through 0.1.0–0.1.3, so every claim in the README pointed at a
tarball and nowhere else. Creating the repository is what unblocks this, and it is the only reason
this release exists.

**Added**
- `repository`, `homepage` and `bugs` in `package.json`, so npmjs.com links to the source and to an
  issue tracker instead of leaving a reader with a download and no way to report a refusal that
  should not have happened.
- README now names the repository in its opening section, next to the non-affiliation notice.

**Unchanged**
- No behaviour. `lib/`, `src/engine/` and the schema are byte-identical to 0.1.3 — this release only
  makes the existing artifact findable. The gate is still green (12 checks), and the profile on the
  authoring machine keeps running 0.1.3 code with an identical `lib` hash.

## 0.1.3 — 2026-11-21

(Registry time `2026-11-21T01:20:58Z` UTC (= `2026-11-21 09:20` Beijing; the date follows the same UTC convention as the entries below — the publish time is the promise.)

0.1.2 shipped a proof that answered "did we disturb you". It never answered "did the thing happen" —
the engine computed `effect` on every action call and the Node half dropped it on the floor, so
`proof=pass` could mean *"clicked, and the app ignored it"*. This release closes that link, and then
closes the hole the missing link was hiding.

**Added**
- `effect=` in every action result's text and `effect` in the structured output, with three values
  that name the SPEAKER rather than the confidence: `unverified` (nobody), `reported-by-send` (the
  message was delivered), `reported-by-pattern` (the UIA call returned). README carries the table;
  the code comment above the branch pins the same three lines. A refusal reports no effect at all —
  no action ran, so nobody can have spoken.
- `lib/proof-window.mjs` gains an effect dimension: `evaluateProof(samples, { effect, actions })`.
  A call whose channel reported nothing is capped at `inconclusive`; a batch caller whose every
  attempt failed gets `fail` regardless of displacement. Both are opt-in — omitting `effect` leaves
  every pre-0.1.3 caller's behaviour untouched, which is why the 32 pre-existing arms did not move.

**Corrected**
- The gate could read a total no-op as a green light: zero cursor displacement, zero foreground
  switches, nothing accomplished => `pass`. The old plan named the case ("50 failed calls, zero
  displacement, FAIL") and never landed it. It is landed now, with the arms that fail in the
  direction that matters: `unverified` + a still desktop is not a pass, and 50 failed attempts is a
  `fail` whose reason says 动作未生效.
- Word boundaries: `reported-by-send` says the message was DELIVERED. It does not say the application
  processed it, and `reported-by-pattern` does not say the interface changed. Single `reported-by-*`
  evidence still passes (it is real, just not independent) and the reason says so out loud: 未独立验证.

**Verified**
- `node test/proof-window-test.mjs` — 40 arms, 0 failed (32 carried over unchanged, 8 new).
- `node test/plugin-test.mjs` — 54 arms, 0 failed, including a real `no_hwnd` refusal carrying no
  effect and the three legal values round-tripping through the shipped projection.
- `node scripts/check.mjs` — 12 gates green, including the marker end-to-end gate, which on this
  machine's real desktop printed
  `proof=pass [cursor=pass fg=pass focus=pass] :: effect=reported-by-send: a channel reported the call
  returned -- 未独立验证`.

## 0.1.2 — 2026-11-20

(Registry time `2026-11-20T17:15:15Z` UTC = `2026-11-21 01:15` Beijing; the date follows the same
UTC convention as the entries below, because the header's rule is "the publish time is the promise".)

The proof chain became real: what started as "the README says the cursor never moves" ended as a
per-call measurement, a build-time guarantee, and — recorded honestly — three judgment designs that
the real desktop rejected before one survived.

**Added**
- Every `click` carries a disturbance proof: `proof=pass|inconclusive|fail|insufficient(…)` in the
  text plus structured `proof` / `proofDimensions`. The engine samples cursor/foreground/focus/
  last-physical-input-age in two windows — a pre-action control (nothing running, by construction)
  and inside the settle wait it already pays; four read-only syscalls, no new process.
- `lib/proof-window.mjs` — the one pure implementation of the judgment. `sampler.mjs` delegates to
  it too: the fleet reachability numbers and the per-action proof cannot drift into two instruments
  sharing one name. 32 synthetic unit arms pin the semantics, including cases that must FAIL —
  a verdict function that only ever says pass is worthless, and the arms check it can say otherwise.
- `scripts/check-no-cursor-control.mjs` — build gate: no shipped engine file may contain
  `SetCursorPos` / `SendInput` / `mouse_event` / `keybd_event`. Verified non-vacuous (injecting
  SetCursorPos turns it red; removing it turns it green, no residue).
- `scripts/idle-baseline.mjs` — re-runnable probe of what the cursor does with NOTHING running.
  Measured answer on the authoring machine: up to 3 unexplained gaps / 11 px. This is why the
  runtime cursor dimension reports and never accuses.
- Marker placement through the shipped plugin is verified end-to-end against an independent oracle:
  a real click puts the marker over the point it hit in physical pixels, and the marker is proven
  (via `EnumWindows`) topmost-over-the-target while `GetForegroundWindow` stays unchanged.

**Corrected**
- The cursor guarantee was MEASURED OUT of the runtime sensor and INTO the build gate. Two runtime
  rules failed on clean clicks (a strict 1 px bar: 3.16 px; a control-window noise floor: 7.07 px,
  the floor itself duration-biased). Positions cannot attribute motion to a cause; the idle baseline
  proves even multi-gap motion is ambient on a live desktop. Tuning the number until reds disappear
  would have been laundering, so the rule changed shape instead: zero unexplained gaps passes,
  anything else is inconclusive with the number surfaced, and the actual promise (no cursor control
  exists in the shipped code) is decidable at build time.
- The disturbance sensor no longer contradicts the product contract: the bounded-flash tier raises
  foreground deliberately and restores it; those switches are reported as `declared`, not failed.
  ("Never KEEP the foreground" is owned by the restore table — `restore_failed` — not by sampling.)
  A pass verdict can no longer print "no switches" while carrying declared ones.
- Overlay cold-start wait raised to 6 s: the runspace JITs WPF past the old 2.5 s budget on a cold
  worker, and the caller read a false "overlay not running".
- Gate philosophy for occluded desktops, applied to a TOCTOU case (a fullscreen video window moving
  over the point between premise-probe and click): the engine's refusal is correct behaviour, so the
  arms re-probe and convert to a NAMED SKIP. Desktop the test doesn't control never reads as red;
  and a silent skip never reads as tested either.
- A real product bug in the marker path, caught by the gate going red intermittently (and fixed at
  the cause, not the symptom): the overlay's readiness handshake **polled one flag and judged
  another**. It waited for `OverlayHwnd` — assigned right after `Show()`, before the ex-style trio
  is applied — but reported `running = OverlayOn`, set only after trio + hotkey + pump. So during
  that window `status` said "not running" about an overlay that was initialising, AND read back a
  half-styled window (`exStyle=0x00080008`, TOPMOST|LAYERED but NO TRANSPARENT — WPF's own bits
  before the explicit trio lands). The Node half's fire-and-forget `markPoint` sequenced placement
  behind the handshake; the handshake rejected; the marker request was skipped for a click that had
  already answered, so nobody ever retried and the marker stayed parked at (-2000,-2000). One
  warning, then silence forever. That was not a flake to be slept past:
  the readiness flag is now the judgment flag (`OverlayOn`), a budget that merely expired reports a
  third state (`starting`) instead of masquerading as a crash, and placement retries on a bounded
  6 s deadline that stops immediately when the start is *provably* dead (a reason + not starting).
  Patience lives where a stop condition can be named — the worker-side sleep cannot.

**Verified for this version**
- 12-arm gate green; live clicks through the SHIPPED plugin: proof=pass across 18–22 sample gaps
  with `[cursor=pass fg=pass focus=pass]`; four-run stability: 3 pass + 1 ambient inconclusive
  surfaced as WARN (anti-vacuity: weaker-than-pass never prints as INFO).
- The independent marker oracle now ANCHORS on the overlay handle the product reports via
  `status` (`overlayHwnd=...`). Matching by title alone could grade a leaked same-titled window from
  an earlier run — certifying a marker we never placed; more than one candidate is now reported as
  ambiguous rather than silently resolved to `$hits[0]`.
- `lib/proof-window.mjs` confirmed inside the tarball (20 entries).



## 0.1.1 — 2026-11-20

The same product as 0.1.0. This version exists to fix the packaging chain, not the behaviour.

**Changed**
- Repository line endings normalised to LF. 0.1.0 was published from a tree where an editing script
  had converted ten files to CRLF, so the registry tarball (sha256 `84196f21…`) and this repository
  no longer hashed the same even though the code was identical. 0.1.1 restores "the repository and
  the published artifact are the same bytes".
- `publishConfig` is now explicit: `{ "access": "public", "tag": "latest" }`. The default was
  already `latest`, but a default is a property of npm while a declaration is a property of this
  package — the difference only shows up the first time someone publishes a prerelease.

**Verified for this version**
- 11 local gates green: PowerShell parse / encoding / static-call, refusal vocabulary, tool schema,
  package contents, host half + sidecar, overlay promises, marker end-to-end, JS syntax.
- The overlay marker is measurably click-through: `exStyle 0x08080028`, foreground unchanged across
  `Show()`, an independent process confirming `WindowFromPoint` at the marker's centre returns the
  window underneath, and the marker covering the clicked point in physical pixels.
- The pause chord is measured, not assumed: `Ctrl+Alt+Q` is a first candidate, and on the machine
  this was built on it was owned by another app (Win32 1409), so the engine walked a candidate list
  and registered `Ctrl+Alt+W`. `status` reports the chord that actually registered.

**Not fixed in this version** (unchanged from 0.1.0, stated rather than implied)
- The settings pill and the four-value switch surface do not exist yet.
- `restore_failed` has no end-to-end test: it needs an elevated window that can be raised, and no
  such window was present at build time. The decision-table branch is covered by unit tests; the
  live path is not.

## 0.1.0 — 2026-11-20

First version with a working plugin in it. Everything before this was a reservation stub.

- One tool, `wpm`, with five actions: `windows`, `status`, `click`, `type`, `focus`.
- A PowerShell sidecar (Windows PowerShell 5.1, nothing to install) driven over a JSON line protocol,
  lazily started so the host's boot path does not pay for a tool nobody called.
- Eight refusal codes as a three-way contract: what fires, what the schema promises, what the docs
  explain. A gate fails when the three disagree.
- A click-through, always-on-top marker placed at the point a click hit, and a global pause chord.
- Measured: window-message tier causes 0 foreground changes in 6/6 rounds with 0 px cursor movement;
  the UI Automation tier's focus takeover returns in 15–95 ms net against a 120 ms budget.

## 0.0.1 — 2026-11-18

Reservation stub. The name was reserved before the measurement was done; installing this version
gives you a README and nothing else. Kept for history, not for use.

## 0.0.0-stage — 2026-11-18

The first reservation, same story as 0.0.1.