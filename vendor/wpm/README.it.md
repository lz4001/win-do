# dsh-windows-parallel-mcp

[English](README.md) · [中文](README.zh.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · **Italiano** · [Español](README.es.md) · [Português](README.pt.md) · [Русский](README.ru.md)

> Un plugin DSH che consente a un agente di pilotare **le proprie** finestre Windows — silenzioso per impostazione predefinita, visibile su richiesta. Quando una finestra accetta un messaggio Windows, il focus non viene mai sottratto. Quando solo UI Automation può raggiungerla, il focus subisce un solo lampo limitato e viene ripristinato automaticamente. Quando richiedi esplicitamente la modalità takeover, il cursore si sposta sul punto di azione e viene sempre ripristinato, con un HUD che offre tre modi per interrompere. In tutti gli altri casi rifiuta con un codice e una ragione.

> **English canonical text follows.** The localized summary above is the orientation; the text below is the authoritative specification (structure, commands and numbers are identical across all 10 languages).
> **Current release: 0.36.0** — this document describes the contract as of that version. What
> changed in it, and in every version before it, is in [CHANGELOG.md](CHANGELOG.md), newest first.

A DSH plugin that lets an agent drive **its own** Windows windows — quietly by default, and visibly
on request. Where a window accepts a window message, you never lose focus at all. Where it only
exposes UI Automation, you lose focus for one bounded flash that is reversed automatically. Where you
explicitly ask for the takeover tier, the cursor moves to the point and is always restored, with a
HUD that can stop it three ways. Everywhere else it refuses, with a code and a reason — never with
silence: every refusal carries a code from a closed set of seventeen and the next step.

**It ships in two forms over one engine, and 0.8.0 did not replace the first one.** Inside DSH it is a
plugin (`apply()` on the host half, PowerShell sidecar underneath). Outside it, the same package is an
MCP server over stdio (`bin: wpm-mcp`), whose tool list is generated from the same contract file — see
"The second form" below.

**The takeover tier defaults off, and that is structural.** The cursor is only ever moved because you
opened `takeoverAllowed` **and** asked for it on the call (`takeover:true`), so an upgrade cannot
start moving your cursor by itself. Keyboard injection lives inside that tier only, only when asked
(`keyInput:"inject"`), and only for targets with no other door — and, measured, it does **not** work
on this host's terminal, so the terminal stays refused rather than becoming a promise.

Source, the measurement scripts behind every number below, and the release history live at
**<https://github.com/drscrewdriver/dsh-windows-parallel-mcp>** — issues are the right place for
"this target refused and I think it should not have".

Not affiliated with `dsh-windows-mcp`. Different plugin, different trade-off: that one is a carrier
bundle with a broad tool surface; this one is a single action tool whose entire design is about
*not* disturbing the desktop.

## What it does

One tool, twenty-one actions:

| action | what it returns |
|---|---|
| `windows` | live windows that can be driven: hwnd, title, class, pid, rect |
| `status` | what currently holds the foreground and the keyboard focus, and whether the engine is paused |
| `click` | click at a screen coordinate inside the named window, or at a snapshot `label` |
| `type` | write text into the target (a classic edit child, a named UIA element, or a `label`) |
| `focus` | move keyboard focus to a named control inside the target, or to a `label` |
| `snapshot` | the accessibility tree as a NUMBERED element table: continuous `label`, control type, name, automation id, screen rect, patterns |
| `screenshot` | the window rect captured to a PNG, plus the coordinate mapping as data (`screenRect`, `imageSize`, `scale`, `identity`, `frame`, `dpiAware`, `overlayExclusion`, `surfaces`) |
| `preview` | the marker drawn at a point, and the element under it reported as TEXT — no picture needed |
| `launch` | start a whitelisted program; reports the pid, and the window only once it really exists |
| `clipboard` | read or write the system clipboard — a read reports lengths and never the payload |
| `window` | minimize / restore / move / resize / topmost ONE named window, verified by reading its state back |
| `scroll` | wheel at a point: the window message first, the UIA Scroll pattern as the fallback |
| `hover` | a pointer report at a point — moves no cursor and presses nothing |
| `key` | a virtual key with modifiers, as press or as a separate down/up |
| `drag` | press, move, release: the message door when the target has one, the real cursor otherwise |
| `mouse` | raw mouse down/up — its own switch, its own file, L1 only |
| `sequence` | a batch of the above, run in order, stopping at the first refusal |

The engine picks the cheapest available door per call:

- **quiet tier** — a classic child window receives the click/text as a window message. Measured:
  0 foreground changes in 6 of 6 rounds, cursor moved 0 px. (Those 6 rounds also read the target
  app's own state to confirm the click landed — that was a *separate* experiment, not the `effect=`
  field, which says only who reported the call returned; see the table below.)
- **bounded-flash tier** — only UI Automation can reach the control, which raises the target. The
  engine records the focus table *before* acting, reverses it **once** afterwards, and never pulls
  focus from a window you chose. Measured net return **15–95 ms** from three independent
  measurements (the 120 ms budget was never approached).

## What you see while it works

After a successful `click` a small marker is placed at the point that was clicked. It is a
click-through, always-on-top window with `WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT`:
measured that `Show()` does not change `GetForegroundWindow`, that `WindowFromPoint` at the marker's
centre returns the window *underneath*, and that a real click through the shipped plugin puts the
marker over the point it hit (physical pixels; the process declares DPI awareness, because using
WPF's device-independent units put the marker at half scale on a 150% display). It hides itself
1.5 s after the last placement. Cost: ~19 ms per placement, fired after the action has already
answered; the first action pays a one-time ~875 ms while the overlay starts.

**The pause key is not a fixed key.** `Ctrl+Alt+Q` is the first candidate, but it can already be
owned by another app — on the machine this was measured on it was (Win32 1409), and seven of the
other eight measured candidates were free. The engine walks a candidate list, registers the first
free chord, and **reports what it actually registered** in `status` as `pauseHotkey=...`. It never
silently claims the documented key works. `overlay=true` in settings controls the marker; the pause
flag itself is engine-side and refuses actions with `paused`.

Refusals are a normal result, not an error: `no_hwnd`, `paused`, `elevated_target`, `unreachable`,
`uia_tree_empty`, `uia_probe_failed`, `terminal_no_door`, `needs_facts`, `takeover_unavailable`,
`keyinject_unavailable`, `action_failed`, `restore_failed`, `takeover_aborted`, `stale_ref`. Each
carries a reason and a next step — see [docs/refusals.md](docs/refusals.md).

## Reading the frame instead of guessing

The three read actions exist so the two halves of a click — *where the thing is* and *where the
picture is* — stop being the caller's arithmetic.

`label` is not a coordinate in disguise. It is resolved back to the UIA **element** by its runtime id
(measured stable across queries, 71 of 71), so `click`/`type`/`focus` with `label` + `snapId` still
take the silent pattern path. A labelled `click` keeps `x`/`y` required, and the point must fall
inside the labelled element's rect — the point stays the contract. A label whose `snapId` was
superseded is refused with `stale_ref`: element numbers only mean something in the frame that printed
them.

Image coordinates are never multiplied by the caller:

```jsonc
{"action":"screenshot","hwnd":"1310720"}
// -> screenRect=0,0,1920,1032 imageSize=1920x1032 scale=1 identity=true frame=dwm captureBackend=bitblt
{"action":"click","hwnd":"1310720","space":"image","shotId":"shot-…","x":350,"y":250}
// the ENGINE converts, then still asserts the point belongs to the target window
```

The picture is not returned inline — a plugin cannot mint an inline image block without the host's
attachment service — so the PNG is written to `%LOCALAPPDATA%\wpm\shots\` (newest `shotsKeep` kept)
and read with the host's image reader. `preview` is the cheaper confirmation: it draws the marker at
the point and answers, as text, which element the OS says is there. Confirming a point therefore
never depends on looking at a picture, and a preview writes no input-queue entry, takes no focus and
produces no proof window.

### The frame rule, and why 8px mattered

One rectangle decides everything: `DwmGetWindowAttribute(EXTENDED_FRAME_BOUNDS)`. Measured here,
`GetWindowRect` is **8px larger on every edge** — the invisible resize shadow — and the accessibility
tree mixes the two spaces: its root element reports the shadow-inclusive rect while its children
report the real one, so arithmetic that mixes them is 8px wrong and *looks right*. Labels and the
captured picture therefore come from the same function. When DWM is unavailable (RDP, Basic theme)
the fallback to `GetWindowRect` is **reported** as `frame=win32` rather than swallowed, and
`frameInset` prints the shadow width as data.

The plan for this release proposed a runtime invariant — "every element rect is inside `screenRect`" —
and measurement refuted it: real Chromium/Electron trees report virtualized content far outside the
viewport (overhangs of 3px, 18px, 287px and 2720px measured here). What replaced it: elements that do
not overlap the capture are **excluded and counted** (`outsideFrame=…`, because a number you cannot
point at would be a trap), the frame is cross-checked against the window rect the tree itself reports
(`frameCheck=pass|fail|unknown`), and a structural gate pins the single-source rule by mutating a copy
of the engine and requiring the corresponding red.

### Which capture path painted the picture

`captureBackend` names the producer: `bitblt` is a direct GDI `BitBlt` off the screen DC, `gdiplus` is
`Graphics.CopyFromScreen` — either the fallback after BitBlt was refused, or nothing else. The cheap
path replaced the old one on measured grounds (16–21 ms against 22–33 ms for a 1920×1080 grab), and the
encoder was deliberately left alone: the PNG encode is the bottleneck (37–39 ms), so JPEG (6 ms, and it
smears text), WIC (158 ms) and 24bpp (7 % smaller) were each measured and each rejected.

Equivalence was established on a **static** scene, not by file hash — two captures of a live desktop
happen at different instants, so their bytes cannot match, and that difference says nothing about the
paths: identical size, both non-blank, **0 maximum per-channel difference over 17 388 sampled points**,
byte-identical PNGs (8940 = 8940), with the comparator's self-check (two reads of one HBITMAP) also at
0. The one difference is reported rather than assumed away: `FromHbitmap` yields `Format32bppRgb` where
`CopyFromScreen` yields `Format32bppArgb`. A gate keeps both halves honest — the fallback reachable and
`captureBackend` produced, forwarded and printed (`scripts/check-shot-backend.mjs`, seven mutations each
seen red).

### What is in the picture, and what this plugin keeps out of it

`screenshot` captures a rectangle out of the screen, which is what makes its coordinates the same system
a click uses and what makes an occluding window appear — honestly, as a user would see it. The cost is
that this plugin's own two top layers (the AI marker and the takeover HUD) would land in the model's
pixels, and the marker lands on exactly the point the model was just discussing.

Both layers now carry `WDA_EXCLUDEFROMCAPTURE` (Windows 10 2004 / build 19041 and later), applied once
at window creation and **read back from the window** rather than trusted from the call's return value.
Every screenshot reports what happened in `overlayExclusion`, in three states:

| `overlayExclusion` | meaning |
| --- | --- |
| `wda-exclude` | every own layer overlapping this rectangle is out of the capture |
| `unsupported-build` | the OS cannot do it, so an overlapping own layer **is** in the picture |
| `none` | no own layer overlapped this rectangle, so there was nothing to exclude |

`surfaces` lists the own layers that were measured over the rectangle, each with the affinity read back
from its window. **Third-party windows are never excluded**: this is a guardrail around this plugin's
own UI, not a privacy filter, and an occluding window still appears exactly as a user would see it.
`status` reports the same facts for the HUD as `hudExcl=capture-excluded|visible-to-capture|not-attempted`
plus the raw readbacks, so the answer is available without taking a picture. Three spellings on purpose:
"never attempted" is not "visible", and collapsing them is how a guardrail reports success while doing
nothing.

### Deciding outside the main context

The expensive habit this replaces is re-reading a 70-row table on every step. Hand the frame to a
clean deciding side and take back one number:

1. `snapshot` with `intent:"close the settings dialog"` — the intent travels with the frame, and is
   written to `%LOCALAPPDATA%\wpm\last-snapshot.json`;
2. give the numbered table and the intent to a clean subagent;
3. it answers with a single `label` — not a selector, not a coordinate;
4. click with that `label` + `snapId`.

`sinceSnapId` serves the same goal: an unchanged tree answers `no changes since <id>` instead of
repeating itself, and a delta names only what actually moved (`added` / `removed` / `changed`, keyed
by runtime id).

**Every real click carries its own disturbance proof.** `click` returns a `proof=pass|inconclusive|…`
verdict plus a `proofDimensions` field (cursor / foreground / focus). Around your call the engine
samples cursor position, foreground window, keyboard focus and last-physical-input age — in a short
pre-action control window (when, by construction, nothing was running) and inside the settle wait it
already pays. The judgment is one pure function (`lib/proof-window.mjs`, unit-tested against 40
synthetic windows whose answers are known by construction). What it honestly can and cannot say:
a switch of foreground on a quiet tier fails — the control shows the desktop was not doing it, so it
is the action's to explain; a cursor jump is *reported*, never accused, because with nothing running
this desktop's cursor showed multi-gap unexplained motion on its own (a re-runnable probe ships:
`scripts/idle-baseline.mjs`). The cursor promise therefore lives where blame is decidable: a build
gate confines `SetCursorPos` to `takeover.ps1` and `SendInput` to `input-inject.ps1`, bans
`MOUSEEVENTF_*`/`mouse_event`/`keybd_event` everywhere, and a second gate asserts the structural
promises around them (the HUD is checked before any primitive runs; the cursor move and its restore
share one `try/finally`). A regression fails at build time with certainty instead of being hunted at
runtime among ambient motion. In the takeover tier the cursor motion is **declared**, so it is
reported rather than accused — but `cursorRestored=false` (borrowed and not returned) is a hard
`proof=fail`.

**And it says who reported the success.** Every action result carries `effect=` in the text and
`effect` in the structured output. The four values are not degrees of confidence in the
application — they name the speaker:

| `effect` | who is speaking | it proves | it does **not** prove |
|---|---|---|---|
| `unverified` | nobody | nothing | anything |
| `reported-by-send` | the window-message channel | the message was **delivered** | that the target app processed it |
| `reported-by-pattern` | the UI Automation pattern call | the call **returned** without throwing | that the interface actually changed |
| `readback-verified` | the control itself, read back | the value now in the field **equals the value predicted from the field's own measurements** | that the app is *happy* — only that its value is what we said |

Since 0.1.3 the effect also enters the judgment, which closes the one honest gap 0.1.2 still had:
a still desktop could outvote a total no-op. A call whose channel reported nothing is capped at
`inconclusive` — never `pass`. A batch caller that passes its per-attempt results (`actions`) gets
`fail` when **no** attempt took effect, however few pixels moved. Displacement proves we did not
disturb you; it never proves we accomplished anything. A single `reported-by-*` stays a `pass` with
the caveat spelled out in the reason field (`未独立验证` — nobody observed the app), because turning
weak-but-real evidence into a red would train its readers to ignore the verdict.

### The fourth value has to be earned (0.6.0)

`readback-verified` is granted only by the engine, and only when a **prediction** matches a **read**.
The prediction is computed from measurements the control itself reported — the value it held before,
its own `WM_GETTEXTLENGTH`, its own `EM_GETSEL` answer for where a typed character lands — and the read
happens *after* the settle window, so an app that commits its text asynchronously is not judged against
a half-written buffer:

```jsonc
{"action":"type","hwnd":"…","text":"XY","caretPosition":"start"}
// -> type ok channel=message tier=quiet effect=readback-verified
//    detail=msg=char|2 child=… caret=start asked=0 applied=0,0 readback=XYabc readbackLen=5 focusMoved=false
```

Three things it refuses to do, each measured rather than assumed:

* **it does not upgrade what it cannot read.** A masked field (`ES_PASSWORD`) returns an empty string
  while `WM_GETTEXTLENGTH` still reports the real length. That is "the control hides its text", not
  "the field is empty": the result says `readback=unavailable`, the effect keeps whatever the write
  earned, and no value is printed anywhere.
* **a mismatch is data, not a failure.** A read-only WinForms edit silently refuses `WM_CHAR` — every
  character is accepted by the API and the value never moves — while honouring `WM_SETTEXT`. On the
  refusal the result is still `ok:true` with `readbackMismatch=true` and no upgrade; on the write that
  lands it is `readback-verified`. No refusal code changed for this batch, on purpose: "the application
  formatted my input" is not an error in the call. `test/readback-truth.mjs` asserts both arms against
  the value the *application* wrote about itself, from inside its own process — a readback test that
  compared our write to our read would be grading homework in our own class, and this repo has already
  been caught doing exactly that.
* **the naive guess is not the model.** Text is not appended: it lands at the caret, and a field that
  never held focus has its caret at 0 (so `abc` + `XY` is `XYabc`). That is why `caretPosition` exists
  and why the result prints `asked=` and `applied=` separately — `EM_SETSEL(-1,-1)` is documented as
  "document end" and measured as a no-op on WinForms EDIT, so `end` is `EM_SETSEL(len,len)` with `len`
  read from the control. On a buffer containing newlines that numeric end can land inside the text
  (`asked=6 applied=4,4`), which is reported instead of hidden; `idle` touches nothing at all. The UIA
  `value` channel replaces the whole value and has no caret to move, so it answers
  `caretIgnored=value-pattern` rather than pretending to honour it.

Two more facts ride in the same `detail`, both warnings and neither a refusal: `focusMoved=true` when
the foreground or the focused control differs between the two measurements taken around the send, and
`disabled=true` for a target window that is greyed out — Windows keeps answering our messages while
throwing the input away, so a disabled target loses the right to an `effect` claim
(`effect=unverified`) without becoming an error.

## The takeover tier (opt-in)

Off by default (`takeoverAllowed=false`, `keyInjectAllowed=false`), because moving someone's pointer
is not something an upgrade should switch on. When you turn it on and pass `takeover:true`:

1. **arming** — **amber** HUD (`#3A2C0C` surface, `#F0AD18` accent bar). Says what is about to be
   borrowed (cursor / keyboard / focus), with the interrupt key that actually registered. Default
   800 ms; this is the cancellation window.
2. **active** — **red** HUD (`#3A1212` / `#E84040`). The cursor is placed on the action point, the
   action runs through the cheapest existing door, and the HUD counts elapsed/limit and characters
   injected.
3. **done** — **green** HUD (`#0E2E1E` / `#34C77B`). The cursor is restored (read-back verified), the
   focus is returned through the same one-shot table, and the HUD says so.

The colour is not decoration: while an agent borrows the pointer the owner is looking at the *target*
window, so the phase is encoded twice — the whole surface tint **and** a 5px accent bar — and
`test/hud-test.ps1` reads the real pixels to assert the three are distinct (C18). Amber = not yet
(cancellable), red = holding something of yours right now, green = returned.

Those tints are **per-pixel alpha on the background brush** (`alpha 238/255`), not window-level
`Opacity`: a window opacity blends the glyphs too, so the text would take on whatever is behind it.
Measured on this machine, the old form left glyph cores at luma 206 against a source of 218.7 — about
thirteen levels of the "text" were the desktop showing through. The fade out at the end of `done` is
the same idea: `FadeOpacity(elapsed, at, duration)` is driven off the pump's own clock, and
`test/fade-test.ps1` asserts the curve (0→1.0, half→0.5, full→0.0) without opening a window.

### The interrupt key is drawn as a key

`中断键 Ctrl+Alt+X 可取消` asked the owner to parse a sentence while an agent was holding their pointer.
The interrupt chord is now a **keycap**: a 24 px block, 5 px radius, white at alpha 34 over the phase
tint with an alpha-64 edge, in `Segoe UI 8.5pt Bold`, with the explanation beside it as plain text — two
channels again, one for the eye and one for the reader.

The cap's **width comes from the real string**, measured with `FormattedText` in the same typeface the
cap renders in plus padding and border. A hardcoded width fits `Ctrl+Alt+X` and clips
`Ctrl+Alt+Shift+X`, and a clipped key label is worse than no cap at all: it names a key nobody can
press. The pump publishes the width it actually assigned (`status` does not show it; the test reads it),
for the same reason it publishes the fade opacity — an assertion about the formula would pass with a
literal in the pump, because the test would never see the number the window got.

Visibility follows the phases rather than decorating them: shown while arming (`可取消`) and active
(`可中断`), collapsed once `done` — a key on screen after the takeover ended invites a press that does
nothing — and collapsed **with the sentence kept** when no chord registered, because a cap drawn around
a key that never registered is exactly the fake-key failure this surface exists to prevent. The message
and the cap sit on their own rows of the same grid, and the layout is measured (`DesiredSize`, not the
arranged size, which a fixed window clips) so "the two rows still fit in 470×104" is an assertion rather
than a hope.

### The HUD speaks the language the process is in

The ten README languages had ten CHANGELOGs but only one HUD language. The words now live in
`src/engine/strings.ps1` — ten tables keyed `armingLine`, `chordCancel`, `activeLine`, `btnCancel` and
so on — and the pump draws every visible word through them; a hardcoded Chinese literal in the body is a
gate failure, not a style question.

`hudLanguage` decides which table: `auto` (default) resolves through **Node's `Intl`** in the host
half, because the host's locale is a CLIENT service this plugin deliberately does not import, and `Intl`
answers the question the setting actually asks. The resolved tag rides the same worker request as
`takeover`, and the engine reports the language it **actually used** as `hudLang=` in `status` — the
same rule as `pauseHotkey`: a setting that asked for Japanese and got English has to be visible, not
inferred. An explicit tag is passed through untouched; clamping it in Node would make `status` report a
language the owner did not choose.

The zh table is the 0.28.0 text **character for character**, so the language that was already shipping
did not drift while nine more were added. Two gates keep the promise honest: `test/strings-test.ps1`
and `test/hud-test.ps1` assert it by running the engine, and `npm run check` asserts the tables as
text (key sets, placeholders, Han script only in `zh`/`ja`, no two tables identical) plus one more arm
that the MCP stdio form inherits the resolution through `apply()` instead of growing a second copy.

**The keys, which are easy to mix up:**

| | key |
|---|---|
| interrupt the running takeover | **`Ctrl+Alt+X`** (the one that registered; candidates `X→Z→C→V→B→N` then `Ctrl+Shift+X`, displayed as `abortChord=`) |
| same thing, no keyboard | the HUD's 取消 / 停止 button (same flag, no priority) |
| pause the whole engine (also aborts a running takeover) | **`Ctrl+Alt+Q`**, here **`Ctrl+Alt+W`** because another app owns Q; `status` reports `pauseHotkey=` |

The abort chord lives only while the HUD exists (its window owns the registration); the pause key is a
permanent server-side switch. Three interruption paths, all writing the same flag/file: HUD button,
abort chord, and the host's cancellation (`exec.signal` → a latch file the engine polls, because the
worker is single-threaded and cannot read a request while an action is running). Interruption returns
`takeover_aborted` **with** `cursorRestored` and `injectedChars` — it is not a fault, it is the feature.

Keyboard injection (`keyInput:"inject"`) exists only inside this tier, because `SendInput` writes to
the **foreground** window: measured, text sent while another window was in front landed in that
window and not in the intended one. The engine therefore asserts `GetForegroundWindow() == target`
before sending, re-asserts at send time, and refuses with `keyinject_unavailable` otherwise. It never
injects mouse events — `MOUSEEVENTF_*` is banned repo-wide, so the module is structurally unable to
click. Success is reported as `effect=reported-by-send`, never as "verified". Unicode injection
carries no hardware scancode, which is why a rare scancode-only target would ignore it — documented,
not a bug.

## The task-level card (opt-in, 0.30.0)

`progressOverlay` (default **off**) draws one small card that says which step of the current task is
running: the step number and its state, what the step is doing in plain words, and how long it has been
going plus how many characters were typed. It exists because the HUD answers "what is being held right
now" for one call, while a task is several calls — and "step 3 of 7" is a different question from "a
takeover is in progress".

**It is not a safety surface and it is not a setting that follows another one.** Turning takeover on does
not turn this on; turning it on authorises nothing. It draws, it reports, it goes away.

The card gets out of your way by default. It is click-through (`WS_EX_TRANSPARENT`, read back from the OS
rather than assumed), so a click meant for the window underneath still lands there. Hover the corner badge
for 400 ms and it unlocks — the bit comes off and the close button appears — and it locks again 1500 ms
after your pointer leaves. Asymmetric on purpose: opening should feel immediate, closing must not happen
because your hand crossed the corner on its way somewhere else.

**A cursor the engine moved is not your hand.** A takeover calls `SetCursorPos`, so an agent that parked
the pointer on the badge would otherwise unlock the card it is not allowed to unlock. The engine records
its own writes and compares them against the live cursor with a 2 px tolerance; a match resets the hover
clock instead of accumulating it. This is a comparison against the only writer that is ours — no global
mouse hook, no extra thread, nothing to unhook if the process dies.

`progressPosition` picks where it sits: `bottom-right` (default), `bottom-left`, `top-right`, `top-left`,
`center`, `custom`. An unknown name falls back to `bottom-right` and `status` reports the preset actually
used, so a typo is visible rather than silently default. `custom` is clamped to the desktop and says so —
a position dragged past the edge comes back instead of disappearing. Placement is arithmetic on the
virtual-screen box, which is what makes a monitor with a negative origin work.

A turn's card stays 20 seconds after the turn ends, on an **absolute** stamp rather than a countdown —
20 s is 20 s, not "20 s since the last thing that happened", which is how a card that was supposed to
leave stays for the session. The next turn **owns** the surface: its key replaces the leftover's and the
takeover is counted, so "did the leftover get replaced, or did two cards stack up" is a number.

The card never appears in this plugin's own screenshots: it applies `WDA_EXCLUDEFROMCAPTURE`, reads the
window back, and reveals its `capture-excluded` label only when the readback says 17. One measured limit,
written down next to the assertion rather than smoothed over: the pixel arm also passes when the WDA call
is replaced by a hardcoded 17, because this card is a layered window and the plugin's own BitBlt backend
does not composite those at all. So the pixel arm proves the promise ("no card in the picture the model
gets") and the readback arm proves the mechanism (affinity 17, read from the window). Both are kept.


## The takeover frame (opt-in, 0.31.0)

During a takeover the screen gets a frame the owner can see and the model cannot. It is opt-in, it only
exists on the takeover tier — the quiet and bounded-flash tiers build **no full-screen layer at all**, which
is asserted structurally rather than promised — and it comes down with the HUD.

The frame is an edge rail per monitor: a 2px core line, a fading band behind it, and a ring count derived
from the window's own DPI (8–192) rather than a guessed constant. Every pixel belongs to exactly one inset
ring, so the band reaches zero at the inner edge instead of plateauing — an alpha floor is the specific
thing the review rejected, and the gate fails on it.

The band breathes while a takeover is working and **stops breathing when it is paused**, because a pulsing
frame on a paused engine would read as "still working". The valley of that breath is the design decision,
not the curve: an earlier reference ran it down to 25 and a reader described it as being about to switch
off, so the band lives in 50..140 and the two ends are asserted as a pure function rather than sampled
from a screenshot.

A capsule at the top of the frame names the state, the action and the chord that would stop it — drawn from
the same ten-language word table as the HUD, with no hardcoded literal. `paused` is one of those states: the
frame keeps the chord visible, so the way out is always on screen.

### What was captured, drawn for a moment

`markRegion` (off by default) outlines the rectangle a `screenshot` actually took, for ~400ms. The region
rule is clamp-then-fall-back: a full-screen capture requests nothing, a window capture is clipped by the
desktop, and a request too thin (short side under 8px) or entirely outside falls back to the whole capture
— which is always meaningful — and **reports** the fallback instead of passing it off as the request.

The envelope is three phases rather than a gradient (80 ms wind-up, 120 ms burst, 200 ms linear fade), and
the window ends itself. Two measured notes from building it. Closing the window is not enough: `Dispatcher.Run()`
is a message loop, not a window-lifetime scope, so a self-ending surface has to shut its own loop down or the
thread outlives the window. And the outline is excluded from the capture it outlines — an outline that
appeared in the picture it was outlining would be a loop.

### One ledger for every layer

Five surfaces can be on screen at once — marker, HUD, rail, card, flash — and `screenshot` reports which of
them the capture overlapped, with each one's exclusion state read back from the window. The enumeration is
asserted against the set of layers the engine can start, so a sixth layer that nobody adds to the ledger is a
red gate.

Building that ledger found a crash worth recording: `[WpmCtl]::Dispatcher` was a single field written by
whichever surface started last, so a stop that could not see its own handle shut down **another** layer's
message loop. Measured here, a bare `Stop-WpmProgress` while the rail was up killed the rail thread and took
the process with it — with no error line at all. Each layer now owns its dispatcher and every stop checks its
own handle first.


## Desktop actions: launch, clipboard, window (0.7.0)

Three capabilities that were missing outright — "you cannot even start a program" was the honest answer
— and none of them is a door action. They choose no channel, cost no tier, and produce no proof window,
so they live beside `Invoke-WpmAction` rather than inside it, and the door discipline (point ownership,
the restore table, the proof window) is not widened by any of them.

**`launch` — two switches, neither of which implies the other.** `appLaunchAllowed` opens the
capability; `appLaunchAllow` lists the exact program names or absolute paths that may run, and an
**empty list means nothing may launch even with the gate on**. Matching is exact and case-folded: there
is no wildcard, and `notepad` does not authorise `notepad-helper.exe` — a whitelist that grows by prefix
is a whitelist that authorises more than it says. A refusal is `app_launch_denied` and is raised before
any worker request, so a refused launch started nothing (asserted with a request counter in
`test/plugin-test.mjs` and re-checked inside the engine against the same table). The engine's own
vocabulary for the window is the interesting part: `Process.Start` returns while the app is still
loading (measured: `MainWindowHandle=0` for 1348 ms on a cold notepad), so a program that has not
published a window yet answers `ok:true` with `hwnd=""` and `detail=window-not-yet` — neither a fake
failure nor a fake readiness. Arguments are passed through as given and written to the audit log,
because listing a program does not vouch for what it is told to do.

**`clipboard` — the most private read in this product.** What is on the clipboard may be a password or
a token the owner copied seconds ago, so a text read reports its **length**, its result text never
contains the payload, the audit line records `op`/`format`/`chars`, and values are capped at 64 KB with
`truncated` stated rather than silently cut. An image write accepts a `shotId`, so a screenshot can go
straight into the clipboard without the caller handling pixels; the read-back compares the size the
clipboard reports against the size the shot recorded. A clipboard holding neither is refused with the
format names it did find — an empty success would be indistinguishable from "the clipboard is empty".

**`window` — one named window, five ops, each verified by reading the window back.** `IsIconic`,
`GetWindowRect`, the `WS_EX_TOPMOST` bit — not `ShowWindow`'s return value, because a syscall's answer
describes the CALL and this product has been burned repeatedly by reporting that as a state. `move` and
`resize` pass `SWP_NOACTIVATE`, and the result carries `foregroundTaken=true|false` measured on both
sides of that specific call: `restore` activates by definition (that is what restoring is), and the
honest answer is to report it, not to hide it or to refuse the op the caller asked for. There is no
"all windows" op and no `#32770` discovery: acting on a window nobody named is not a convenience.

### One ceiling, twenty-one actions

The old shape of this problem was a boolean per capability, which does not scale past the number of
settings anyone will actually read. Instead the two axes are independent:

```
the action declares two levels  (src/schema/tools.json#level and #worstLevel)
the owner sets one ceiling      (settings: policy)

L1 system      real cursor move/click/drag, keyboard or mouse injection
L2 focus       one self-reversing foreground flash (the UIA pattern path)
L3 restore     background window changes: no focus, no cursor
L4 silent      reads, message-door writes, background scroll/hover, clipboard
```

0.25.0 replaced the four-NAME rung ladder with these official numbered levels. The numbers run
**loudest first**, so a ceiling is the loudest level permitted and `policy` is checked against the action's
**`worstLevel`**, not its typical one: a click's usual message door is silent, but its UIA fallback costs
one flash, and a permission that only counted the happy path would authorise the flash the owner
excluded. Each result reports the `level` and `door` that actually ran.

| `policy` | permits | refuses |
|---|---|---|
| `readonly` | L4 only: every read, message-door writes, background scroll/hover, clipboard read | L3, L2, L1 |
| `quiet` | + L3: `window` ops, `clipboard` write | L2, L1 |
| `balanced` *(default)* | + L2: the UIA pattern path, `launch` | L1: `takeover:true`, `keyInput:"inject"`, `key`, `drag` with no door, `mouse` |
| `full` | + L1: the real cursor, keyboard and mouse injection | nothing extra |

One compatibility change is worth naming: `window` was graded `flash` by the old ladder, so `quiet` used
to refuse a minimize. L3 is quieter than L2, so the same setting now permits it.

Above the ceiling a call is refused with **`policy_denied`** and the reason names both numbers (what the
action needed, what the policy allows), because the correct next step is a settings change and the wrong
one is a retry. The gate order is `paused → policy → takeoverAllowed/keyInjectAllowed → launch gate +
whitelist → idle check → the door table`, and every step in it is tested by making two gates disagree
about which one spoke (`test/plugin-test.mjs`). Two consequences are worth stating plainly rather than
leaving to discovery: **`takeover:true` now needs `policy:'full'` as well as `takeoverAllowed`** (0.7.0
raised the bar for the loudest tier on purpose), and `clipboard`'s halves are graded separately
(`requiresTierFor`), so a `readonly` owner can still read.

**Idle instead of a dialog.** When the last *physical* input is younger than `policyIdleMs` (default
3000 ms) and the action needs the takeover tier, it is refused with **`user_active`** and nothing is
clicked — no popup, no countdown. The upstream design asks the owner to consent by interrupting them;
an interrupt presented as consent is just a second disturbance. The escape hatch is explicit
(`forceUserActive:true`), it does not bypass any other gate, and the audit line records `forced:true` so
an interruption caused on purpose stays distinguishable from one caused by accident. An unattended run
is never blocked by this: with nobody typing, the age grows past the window and the call goes through.

### The audit log

Every action appends one JSONL line to `%LOCALAPPDATA%\wpm\audit.log` — allow **and** deny, because a
trail that records only refusals documents the times the guard worked and is silent about the times it
had nothing to do with. Fields: `ts, action, hwnd, tier, policy, decision, code, userActiveAgeMs,
effect, latencyMs`, plus `target`/`args` for a launch and `op`/`format`/`chars` for a clipboard call.
What is deliberately absent is content: no typed text, no clipboard payload — the second copy of a
secret is the one nobody protects. `auditKeep` (default 2000) bounds the file, pruning oldest-first when
a write pushes it past budget. An audit that cannot be written is reported (`auditNote=n write(s)
failed`) rather than swallowed: a log that looks complete and is not is worse than one that admits it
is missing lines. This is the only artifact that survives a call, and it is the one thing that can
answer "what did the agent do to this machine" after the fact.

## The second form: MCP over stdio (0.8.0)

The same plugin is also an MCP server, and it is the same code rather than a re-implementation of it.
`lib/mcp-server.mjs` registers the tool by calling the very `apply()` the DSH host calls, and forwards
`tools/call` into the same `toRequest()` / gate order / `format()` path, so the twenty-one actions, the
seventeen refusal codes, the policy ceiling and the audit line are identical in both forms. That is why
the engine files were not touched to add it: a second implementation of a permission is a permission
that can be reached around by using the other copy.

**One tool, not twenty-one.** `tools/list` exposes `wpm` with an `action` discriminator, generated from
`src/schema/tools.json` — one `oneOf` branch per action, whose `properties`, `required` and
`additionalProperties` are that action's declaration copied field for field. Nothing in the server
spells out an action name, a parameter name or a code, and `scripts/check-mcp-schema.mjs` is the reason
that stays true: it starts the real server, reads what a client would read, and compares it to the file.
Its self-test mutates both sides on purpose — four edits to the generator must turn the gate red, and two
edits to the *contract* (rename a parameter, flip `additionalProperties`) must stay green AND move,
because an arm that only breaks the generator cannot tell a generated schema from a transcribed one that
happens to agree today.

**Settings come from the environment, never from the call.** `WPM_POLICY`, `WPM_TAKEOVER_ALLOWED`,
`WPM_APP_LAUNCH_ALLOWED`, `WPM_APP_LAUNCH_ALLOW` and the rest of the `WPM_*` set are read at start-up
and only if present — the defaults stay in `lib/index.js`, because a second copy of a default is a
default that drifts. A client that could raise its own ceiling or add itself to the launch whitelist
would make the authorization model decorative, which is the same reason the DSH form reads settings
from the profile rather than from the prompt.

**A picture is attached as pixels, because a path is not portable.** The DSH form renders the screenshot
file it wrote; a caller on the other end of a pipe cannot open it, so `tools/call` returns the PNG as
base64 `image` content alongside the text. The text is never replaced by it — `screenRect`, `scale`,
`identity`, `frame` and `captureBackend` stay in the first block, and across the DSH bridge, where a
host that cannot accept image input projects the picture into a text diagnostic, those numbers still
arrive. `WPM_MCP_NO_IMAGE=1` opts out, and a capture larger than `WPM_MCP_MAX_IMAGE_BYTES` (default 8 MiB) is left out with a note in the text -- the numbers are the product and never ride on the picture, so an oversized shot costs tokens, never truth. In the DSH form the picture reaches the model the same way since 0.19.0: `execute` hands the PNG to the host's `attachments` store (probed with `ctx.get`, so a host without one simply keeps the plain text) and `output.render` projects it as an image block beside the numbers -- never a raw path.

**Refusals survive the trip.** A refused call comes back with `isError` and the code as the first token
of the text, unsoftened. Over the DSH bridge the refusal is re-raised as an error whose message is that
text, so `policy_denied` still reads as `policy_denied` at the far end — asserted, not assumed, in
`test/mcp-bridge.mjs`, which drives the SDK and the bridge code the host actually ships.

**The transport is the only new attack surface, and it is a pipe.** JSON-RPC 2.0 over stdin/stdout with
Node built-ins and zero dependencies: one JSON object per line, replies keyed by `id` because the worker
is asynchronous, notifications answered with nothing, a non-JSON line answered with `-32700` and a null
`id` without killing the loop, an unknown method answered `-32601` without killing the loop, and stdin
closing meaning "dispose the sidecar and exit 0". Everything that is not a protocol line goes to stderr
— `console.log` in the plugin half would otherwise print into the JSON stream and corrupt it.

## Elevated targets: the privileged helper (opt-in, 0.22.0 / 0.23.0)

A window started by another user or by an installer runs at a **higher integrity level** than this worker.
Windows then enforces UIPI: synthetic input cannot cross that boundary upward. That is a kernel rule, not a
setting, and no amount of `policy:'full'` or `takeoverAllowed` changes it. What UIPI does **not** block is
reading — UI Automation walks and BitBlt capture work across it — which is why 0.20.0 split the refusal in
two: an elevated target keeps `windows`, `status`, `snapshot`, `screenshot` and `preview`, and every write
comes back **`elevated_target`**.

The only way to write is to run the writer at the target's level. That is what `elevationHelper` does. It is
**off by default**, and it is a separate switch from `takeoverAllowed` on purpose: one authorises moving the
owner's cursor on an ordinary window, the other authorises starting a second process above this one's
integrity level. With the switch off, behaviour is exactly 0.20.0's.

**One consent, one process, four verbs.** The first elevated write asks the owner for **one UAC prompt**,
through the host rather than the worker (a worker parked on a human answer gets killed by its own request
timeout, which would take the helper with it and leave a dialog nobody answered). The helper then serves
`click`, `type`, `focus` and `window` — and nothing else. It starts no process, reads no file, opens no
socket and executes no string it was sent: the vocabularies are closed, and anything outside them answers
`unknown_action` or `unknown_window_op`.

**Three locks on the pipe**, because a High-IL process taking commands over a machine-global object is
exactly the primitive a local attacker wants:

1. an unguessable name (`wpm-elev-<guid>`, from `RandomNumberGenerator`, regenerated on every worker spawn);
2. a DACL built from resolved SIDs — not an `Authenticated Users` SDDL string, which on a single-user
   desktop is not a gate but a welcome;
3. per-connection caller proof — same terminal session, same user SID compared as raw token bytes — plus an
   HMAC-SHA256 over a canonical field-ordered payload (twelve fields; the typed text contributes its
   **length**, never its content).

The HMAC is an integrity bit, not a privilege bit, and it is worth saying so plainly: a process already
running as this user can do everything this helper can. What the token does buy is that a *different logon
session or a service context* cannot reach the pipe name, which the DACL alone would not have covered. The
helper also deliberately does **not** `ImpersonateNamedPipeClient` — asking "is this the same user" while
wearing the caller's token turns the check into a tautology that always passes.

**Window ops are the case that had to be measured, not assumed.** UIPI returns no error for a cross-IL
`ShowWindow` or `SetWindowPos`: the call answers `true` and the window does not move. Before 0.23.0 the only
trace was a read-back that disagreed, which a caller reads as "the window refused" rather than "we were never
allowed to touch it". The target's level is therefore measured before the op is attempted, and the helper
grades its own work with the same read-back the in-process path uses — `IsIconic`, the rect, the
`WS_EX_TOPMOST` bit — so `effect=readback-verified` means one thing whichever process made the call.

**It reports the truth about itself.** The helper reads its own integrity level and prints `il=medium` when
it was not elevated, rather than the banner its design implies; a privileged process that asserts its
privilege on faith is how a declined elevation ends up looking like a working one.

**Lifetime is bounded twice, and both bounds are tested.** The helper exits when the worker pid disappears
*or* after its idle budget, polled on a 200 ms tick because `WaitForConnection` alone cannot notice that its
owner died. 0.23.0 found that the idle half of that sentence was false for one release — PowerShell
variable names are case-insensitive, so the elapsed-time local was writing the budget parameter and
comparing it with itself — and it is now a case in `test/elevation-helper-test.ps1` rather than a line in a
header.

**`status` answers two separate questions.** `elevationHelper=on` is a permission the owner granted once;
`elevHelperOnline=true` means a High-IL process is answering the pipe *right now*. The distance between them
is the on-demand design, so they are printed on two lines, alongside `elevHelperPid`, the last consent
outcome, the audit path and the SHA-256 of the script that was consented to (computed independently by the
worker and by the helper itself — there is no Authenticode on a script, so the digest pair in one log is what
makes "the file changed after the consent" observable).

**What stays refused with the helper running.** `takeover:true` and `keyInput:"inject"` against an elevated
target: the helper holds no `SendInput`, and quietly answering the loudest request with the quietest
primitive would be a lie about what ran. `launch` and a `clipboard` write are not forwarded either, because
the helper holds neither capability. The MCP stdio form has no consent flow at all, so an MCP caller keeps
the 0.20.0 behaviour — that omission is stated in `lib/mcp-server.mjs`, and `scripts/check-elevation.mjs`
fails if the setting ever becomes settable through that half.

Every forwarded command is appended to `%LOCALAPPDATA%\wpm\elevation-audit.log` with a time, the action, the
hwnd, the outcome and lengths. Never the typed text — the same rule the clipboard path follows.

## What it does not do

- **No mouse injection.** `MOUSEEVENTF_*`, `mouse_event` and `keybd_event` are banned in every
  shipped file. The takeover tier moves the cursor instead of clicking synthetically — that is why
  "the agent can type into the foreground" does not become "the agent can click anything".
- **No takeover without the HUD.** `takeover_unavailable` is a refusal, not a warning, and the
  request is never downgraded silently into the quiet tier.
- **No forged-Alt foreground trick.** That route works and other plugins use it, but it injects a
  real key event — a keystroke you make in that window can land in whichever window the trick just
  raised.
- **No OCR / Set-of-Marks / pixel fallback.** Not part of this claim, and already done well elsewhere.
- **No watchdog.** The restore is one-shot and happens inline. A watchdog that keeps chasing the
  foreground would fight you.
- **No HTTP, no SSE, no OAuth, no TLS.** Two forms exist and neither has a network face: in-process for
  DSH, stdio for MCP. "No network surface" is not a hardening claim, it is the absence of one — there is
  nothing to authenticate against, nothing to listen on, and nothing that keeps running when the caller
  goes away.
- **Terminals are still refused** (`terminal_no_door`), and now for a measured reason. The 0.2.0 plan
  was to drive one by typing into it; two probes say otherwise on this host: 242 `KEYEVENTF_UNICODE`
  events with the terminal in the foreground and Enter sent produced nothing, and a scan-code arm
  (262 events, layout-correct) produced nothing either. Their text surface also exposes no writable
  child and no `Document` element. The code stays, the reason names what does work (a target with a
  real door), and the claim is withdrawn rather than shipped as a promise.

## Install

```bash
dsh plugin --profile <profile> add dsh-windows-parallel-mcp
```

Requires Windows with Windows PowerShell 5.1 (it ships with Windows) — **no Python, no uv, no MSVC
runtime, no native module**. The engine is a PowerShell sidecar started lazily on the first tool
call, not at plugin load.

`engines.dsh` is an explicit two-sided range. There is no runtime version probing and no silent
degradation.

Since 0.8.0 the same package is also an MCP server, and nothing about the install above changes — the
two forms are parallel entries, not a migration:

```bash
# stdio, configured by the environment of whoever starts it
WPM_POLICY=balanced npx dsh-windows-parallel-mcp # via bin: wpm-mcp
# or, from a checkout
node lib/mcp-server.mjs
```

Point any MCP client at that command; `server.json` (shipped in the tarball) is the MCP Registry
manifest for it, with the namespace `io.github.drscrewdriver/dsh-windows-parallel-mcp` and the npm
package as its ownership proof. A DSH profile can bridge it instead of loading the plugin directly
(`@deepseek-ai/dsh-mcp-client`, stdio transport), which registers the tool as `mcp__<serverName>__wpm`;
`test/mcp-bridge.mjs` drives that bridge with the host's own client SDK and tool-definition code.

**The manifest is validated, not guessed.** `server.json` is checked against the Registry's own JSON
Schema (2025-12-11) and `test/schema-test.mjs` keeps the limits in the gate: `description` at most 100
characters, `title` at most 100, a reverse-DNS `name`, one concrete version rather than a range,
`_meta` under 4 KB, and every environment variable declared that the server actually reads. The reason
those lines exist is that 0.8.0 shipped an 800-character `description` and the validator refused it: a
manifest a registry rejects is a form nobody can install from a listing, and 0.8.1 is that correction.

## Typed surface

`types/index.d.ts` is written by hand, not emitted from an implementation. It covers the whole
contract: the twenty-one actions, every argument including the takeover fields, the image-space / label
surface, 0.6.0's `caretPosition` and 0.7.0's `target`/`op`/`format`/`forceUserActive`, all seventeen
refusal codes as a closed union, and `effect` as its own four-value union (`WpmEffect`) beside
`WpmCaptureBackend`, `WpmClipboardOp`, `WpmWindowOp`, `WpmPolicy` and `WpmFrameSource`.

Its wiring is measured in both resolution modes a consumer can use, rather than assumed from the
presence of a file:

- a `nodenext` consumer resolves it through the `types` condition inside `exports`. That condition is
  load-bearing: delete it and the same consumer fails with `TS7016`, because once `exports` exists it
  is the only entry point and the legacy field below is never consulted;
- a classic resolver falls back to the top-level `types` field. Delete `exports` entirely and the
  consumer still type-checks.

Neither field is decoration, so neither is removable on the assumption that the other covers it.

The declarations are also checked against the implementation, in the direction that catches drift:
`lib/` is type-checked under `allowJs + checkJs + strict` **against those same declarations**, so
renaming a field in one without the other fails a repo gate instead of a user's build. This stays
inside the package's zero-install-dependency promise — the compiler is borrowed from the workspace
when one is present, and the gate reports a named SKIP rather than a red when one is not.

## Settings

| key | default | effect |
|---|---|---|
| `enabled` | `true` | server-side gate: when off, every action refuses with `paused` before the engine is reached |
| `settleMs` | `350` | how long the app gets to commit state before the effect is judged |
| `requestTimeoutMs` | `20000` | a worker that stops answering is killed and restarted on the next call |
| `powershellPath` | `""` | override the interpreter (pwsh accepted) |
| `logWorkerStderr` | `false` | forward worker diagnostics to the host log |
| `takeoverAllowed` | `false` | allow `takeover:true`: cursor may move (always restored), focus held, HUD mandatory |
| `keyInjectAllowed` | `false` | allow `keyInput:"inject"` inside the takeover tier (keyboard only, foreground asserted) |
| `elevationHelper` | `false` | allow writes to a window running ABOVE this process's integrity level, by forwarding them to a helper started with one UAC consent. Independent of `takeoverAllowed` for the same reason that gate is independent of `appLaunchAllowed`: enabling a visible feature must not enable an invisible one. With it off — the default — an elevated target keeps 0.20.0's behaviour exactly: reads served, every write refused with `elevated_target`. See *Elevated targets* above |
| `takeoverMaxMs` | `10000` | hard ceiling for one takeover action (500–60000); the HUD shows the clock |
| `takeoverArmMs` | `800` | length of the arming phase: the window in which you can cancel before anything moves |
| `snapshotMaxElements` | `300` | cap on elements per snapshot (1–5000); a tighter cap is a smaller frame for a deciding subagent |
| `screenshotMaxWidth` | `0` | downscale captures to this width; `0` means no scaling and `scale=1` — a resized image is a different coordinate system, so it is never chosen silently |
| `shotsKeep` | `10` | how many PNGs stay in `%LOCALAPPDATA%\wpm\shots`; older files are deleted after each capture |
| `policy` | `balanced` | the ceiling over all twenty-one actions: `readonly` < `quiet` < `balanced` < `full`. Above it a call is refused with `policy_denied`, whose next step is to raise THIS setting and not to retry. An unrecognizable value falls back to `balanced`, never to `full` |
| `policyIdleMs` | `3000` | how recently a physical input counts as "the owner is here". A takeover-tier call then refuses with `user_active` and opens no dialog; `0` disables the check |
| `appLaunchAllowed` | `false` | allow `action=launch` at all. Independent of `takeoverAllowed`: being allowed to move a pointer is not being allowed to start a program |
| `appLaunchAllow` | `[]` | the launch whitelist — exact names or absolute paths, matched case-insensitively and in full. Empty means nothing may launch even with the gate on; no wildcard, no prefix |
| `hudLanguage` | `auto` | the language the takeover HUD speaks: `auto` follows this process's locale, or pin one of `en` `zh` `ja` `ko` `fr` `de` `it` `es` `pt` `ru`. A tag the engine does not ship does not fail — it falls back to English and `status` reports the language it **actually used** as `hudLang=`, so a typo is visible instead of silently English |
| `progressOverlay` | `false` | draw the task-level card (step number, elapsed time, characters typed) while a task runs. Off by default; independent of every other switch, because it is a convenience and not a safety surface. Click-through until you hover its corner badge for 400ms, re-locked 1500ms after your pointer leaves, and a cursor the engine moved itself never unlocks it. It stays 20s after a turn ends and the next turn replaces it, and it does not appear in this plugin's own screenshots |
| `progressPosition` | `bottom-right` | where that card sits: `bottom-right` `bottom-left` `top-right` `top-left` `center` `custom`. An unknown name falls back to `bottom-right` and `status` reports the preset actually used; `custom` is the last dragged position, clamped to the desktop |
| `auditKeep` | `2000` | how many lines `%LOCALAPPDATA%\wpm\audit.log` holds before the oldest are pruned |

## What measurement established

The hard gate was run on a real Windows desktop before any of this shipped, and part of the original
goal statement did not survive it. Kept here rather than quietly dropped:

- **Cursor: true.** Every channel tested produced 0 px of cursor displacement across 24 action
  rounds, against a control arm that made no call.
- **"Keyboard focus never changes": false as a general property.** UIA pattern actions raised their
  own target in 12/12 and 6/6 rounds with no mouse button down, no modifier key down and the cursor
  outside the target rect; a no-call control arm raised 0/6 in the same conditions.
- **Window messages: true but narrow.** 6/6 effective, 0/6 raising. But a message needs an
  *address*: only 17 of 57 live windows here have one, and the two largest families (UWP/WinUI,
  Chromium/Electron) have none.
- **The complementary-exclusive catch:** on the toolkit where messages work (WinForms/classic),
  UIA exposes no patterns at all; on the toolkits where UIA works (WPF/UWP/Chromium), there is no
  message door. The identifiable door and the quiet door are never on the same window.
- **Restoration is measured, not assumed.** After a raise, the widget that held focus came back
  6/6 and 6/6 in two independent runs, and internal focus (not just the window) returned 4/4.
- **The engine is often quieter than the budget suggests.** Under its real operating condition,
  UIA `Invoke` was foreground-neutral in 0 of 12 rounds — the earlier 6/6 and 12/12 were measured
  under a construction that first took the foreground away. The flash tier is a fuse, not a promise
  of disturbance.
- **An empty accessibility tree is a switch, not a delay.** The alternative reading — Chromium
  activates renderer accessibility on demand, so the tree might be merely slow — was tested, not
  assumed away: the same window was re-read in place three times (+0/+700/+1500 ms,
  `scripts/uia-tree-content.ps1`). uTools read **0/0/0** descendants, zero interactive content
  elements every time (one earlier peek the same day saw a single `Chrome Legacy Window` shell
  pane appear, content still 0); DSH on the same desktop read a real tree on the **first** query
  (514 at census time, 1019 raw / 85 content on re-read). Nothing ever trickled in. So the
  engine refuses with `uia_tree_empty` and does **not** poll — there is nothing to wait for — and
  the actual switch is a launch-time state (`--force-renderer-accessibility`) the engine cannot
  impose on a browser the user already has open. `unreachable` is the other world: the tree is
  alive and offers nothing at the named point or element.

`elevated_target` is measured live: the engine compares the target's integrity RID against its own
and refuses before acting (verified on an elevated Task Manager; 19 medium windows, zero
misrefusals). The **restore-failure path on an elevated target** (`restore_failed`) remains
unmeasured end-to-end and is stated as such in [docs/refusals.md](docs/refusals.md).

### 0.2.0's four new measurements (all re-runnable from `scripts/`)

- **The cursor can be placed exactly and put back** — `scripts/probe-setcursor-pos.ps1`:
  `SetCursorPos(+40,+20)` read back as exactly the requested point and the restore landed on the
  original point. The elevated-foreground arm could not be arranged (a non-elevated process cannot
  raise Task Manager), so it is recorded as unmeasured rather than guessed — the decision table
  refuses elevated targets before this primitive anyway.
- **Injected characters go to the FOREGROUND window, not to the window you meant** —
  `scripts/probe-sendinput-unicode.ps1`: with window B in front, the text landed in B and window A
  received nothing; the reverse arm (A in front, including Chinese characters) landed in A. That is
  the measurement S1 rests on.
- **The terminal cannot be typed into from here** — `scripts/probe-console-inject.ps1` and
  `scripts/probe-console-scan.ps1`: Unicode and scan-code arms both accepted by `SendInput`, both
  with the terminal in the foreground, neither executed. This is why the terminal claim is withdrawn.
- **A WPF window can be click-through on empty space while its button stays clickable** —
  `scripts/probe-hittest-children.ps1`: the naive `HwndSource` hook received `WM_NCHITTEST` but its
  return value did not reach hit-testing (empty point still answered `HTCLIENT`); a `WNDPROC`
  subclass returning `HTTRANSPARENT` outside the button rect works — measured `-1` on empty space,
  `WindowFromPoint` no longer returning the HUD, and `HTCLIENT` on the button. That is what
  `hud.ps1` ships.

### 0.6.0's measurements (all re-runnable, probe scripts under `.tmp/` in the repository)

- **The read-back exists and is truthful** — three window classes (`Edit`,
  `WindowsForms10.EDIT.app.*`, `WindowsForms10.RichEdit20W.app.*`) all return the written value through
  `WM_GETTEXT` cross-process, and in four cases the value equals what the *application* reported about
  itself from inside its own process (168–241 ms to observe, on the app's 400 ms timer).
- **A password field reports a length but no text** — `ES_PASSWORD`: `WM_GETTEXT` returns the empty
  string while `WM_GETTEXTLENGTH` returns the real length. Hence `readback=unavailable`, never "empty".
- **`EM_SETSEL(-1,-1)` does not mean "the end" on WinForms EDIT** — the selection stayed `0,0` and the
  typed character went to the front; `EM_SETSEL(len,len)` gave `abcY`. On a buffer holding `CRLF` the
  numeric end landed at `4,4` for a reported length of `6` — measured, therefore reported as
  `asked=`/`applied=` rather than papered over. A plain Win32 `EDIT` that never held focus accepts every
  `WM_CHAR` and changes nothing, even with `ES_NOHIDESEL`: the case the old `reported-by-send` was
  laundering, and the reason this batch exists.
- **A read-only edit refuses `WM_CHAR` and honours `WM_SETTEXT`** — the falsification arm of
  `test/readback-truth.mjs`, chosen over two candidates that measurement eliminated (a bare `LF` is
  preserved verbatim, so it agrees; WinForms enforces `MaxLength` in its own `WM_CHAR` handler, so a
  programmatic `WM_SETTEXT` bypasses it, as does `EM_SETLIMITTEXT` set from outside).
- **BitBlt halves the capture and leaves the bottleneck where it is** — 16–21 ms against 22–33 ms for a
  1920×1080 grab, PNG encode 37–39 ms in both paths, capture+encode 12–16 ms on a 642×432 window. JPEG
  (6 ms) and WIC (158 ms) measured and rejected, 24bpp measured at 7 % of the size and rejected.
- **`replace:true` threw on every target until 0.6.0** — the `WM_SETTEXT` binding was declared as
  `SendMessageStrW`, an export `user32.dll` does not have: the call raised
  `EntryPointNotFoundException` on first use and surfaced as `action_failed`. No test in the repository
  exercised `replace:true` through the message door, which is why the fix ships with an arm that does
  (`test/readback-truth.mjs` A1). Found by running the import instead of trusting its name.

### 0.7.0's measurements

- **A cold `Process.Start` has no window for over a second** — notepad: pid present,
  `MainWindowHandle=0`, **1348 ms**, and the window only reachable by polling the pid. Hence
  `waitMs`/`window-not-yet` rather than an hwnd claim at return time.
- **The STA clipboard works in the worker and is not instant** — text write+read identical, first call
  **138 ms**; `SetDataObject`/`GetDataObject` for images (40×20 verified). `Clipboard.Flush()` does NOT
  exist on Windows PowerShell 5.1's runtime (.NET Framework): the first version of this branch threw
  "Clipboard does not contain a method named 'Flush'", which is a method present in the documentation
  people read and absent from the platform the product targets. `SetDataObject($v, $true)` is the
  supported way to make the data outlive the process.
- **`SW_RESTORE` activates.** Measured around a restore on a real notepad window:
  `foregroundBefore=<other> foregroundAfter=<target>`. Reported as `foregroundTaken=true` on that call
  instead of being attributed to something else; `move`/`resize`/`topmost` measured
  `foregroundTaken=false` with `SWP_NOACTIVATE`.
- **The whitelist is only a whitelist if it is exact.** `notepad` against `notepad-helper.exe`: a
  prefix or substring rule authorises the second one, so membership is a case-folded full-string test
  and `test/plugin-test.mjs` asserts the refusal for an unlisted name while the gate is on.
- **The refusal vocabulary is unchanged in shape by `requiresTier`** — a rung comparison is arithmetic
  over one ordered list, so the cost of an action's classification is one number, not one new code per
  action. Three codes were added for the whole batch (`app_launch_denied`, `policy_denied`,
  `user_active`), each naming a setting rather than a symptom.
- `Check-no-cursor-control` is still green with the same two whitelisted primitive uses and an
  unchanged whitelist file list: adding `launch`/`window` did not open a door to `MOUSEEVENTF_*`,
  `mouse_event` or `keybd_event`.

### 0.8.0's measurements

- **A hand-written JSON-RPC loop over stdio is enough** (the 0.8.0 prerequisite probe): `initialize`,
  `tools/list` and `tools/call` all answer, an unknown method returns `-32601` and the process survives
  it, a notification produces no reply line, two requests in flight are matchable by id, a non-JSON line
  does not kill the transport, and closing stdin exits 0. Fifteen assertions, zero dependencies —
  `@modelcontextprotocol/sdk` is not needed and is not used.
- **The host's SDK is the stricter judge than our own harness.** `test/mcp-bridge.mjs` connects
  `@modelcontextprotocol/client` 2.2.0 (the version the DSH install ships) to our server and validates
  the shapes we emit. Its negotiation throws when the server answers with a protocol revision the
  client does not list, which is why `PROTOCOL_VERSIONS` in `lib/mcp-server.mjs` is checked against that
  SDK's constants (latest `2025-11-25`) rather than guessed from a document.
- **A picture the host cannot display still delivers its numbers.** Across the bridge with no attachment
  store mounted, a `screenshot` call does not throw: the bridge projects the image block into an
  `[image unavailable: …]` text diagnostic and the `screenRect` / `scale` / `identity` / `frame` /
  `captureBackend` line arrives regardless. Attaching pixels by default is safe because of that
  measurement, not in spite of it.
- **`tools/list` follows the contract file, in both directions.** Renaming `caretPosition` in
  `src/schema/tools.json` changes what the running server reports, and flipping one
  `additionalProperties` changes it too — both are gate arms (`scripts/check-mcp-schema.mjs --self-test`),
  so the claim "generated, not copied" is exercised rather than asserted in prose.
- **The install artifact is what was tested.** The 0.7.0 release was smoked from the unpacked tarball
  (`npm pack` → unpack → drive the policy ceiling, both launch gates, the clipboard length-not-payload
  rule and the audit rows: 17 assertions) and that run found two things the working tree could not show:
  the `clipboard` headline does not name which op ran, and the launch gate is only observable once the
  ceiling lets the call reach it. Both are recorded rather than papered over.

## Verifying the copy you actually installed

Every test above imports the repository checkout, so a package that installs to the wrong place or ships
a stale `lib/` would still pass all of them. `node test/smoke-installed.mjs <path-to-installed-package>`
drives the **installed** copy: it lists a real window, runs a takeover click, asserts
`takeover=on cursorRestored=true abortChord=…`, and checks that the HUD is torn down afterwards. Run once
against the desktop profile after installing, as the last step of a release.

The stdio form has the same discipline: unpack the tarball and start `lib/mcp-server.mjs` from the
unpacked directory (not from the checkout). `scripts/check-mcp-schema.mjs` and `test/mcp-bridge.mjs` both
spawn the server by path, so pointing them at the unpacked copy is the whole procedure. The 0.7.0 tag
was pushed after that run; a release that skips it is asserting that the shipped bytes work by
showing that the source does.

## The sibling project — how the two halves compare (对标)

This plugin drives the **desktop**; [`dsh-browser-cdp`](../dsh-browser-cdp) drives the **browser**. They
are separate packages on purpose — different failure modes, different permission surfaces — and they meet
in exactly three places, each of which is written down:

| What they share | Where it is defined | What it promises |
| --- | --- | --- |
| A hand-operation lease (one owner, a TTL, an advisory on channels that cannot take input) | `docs/handoff-contract.md` | while a person holds the machine, an agent call is refused with `USER_CONTROLLING`, never queued |
| The audit vocabulary (one JSONL row per action, no content) | `docs/handoff-contract.md` §5 + `docs/refusals.md` | two files, two writers, one set of field names |
| A cross-layer fence (a write is refused when the other half acted inside a 1.2s window) | `lib/cross-layer.mjs` here, `src/support/cross-layer.ts` there | the same rule on both sides, each reading the other's audit-log tail |

The comparison that produced all of this — a 31 × 19 capability matrix, the gap register, and the
three-way hand-operation table (a11y / pixels / messages) — lives in `docs/capability-matrix.md`,
`docs/gap-register.md` and their `.zh.md` counterparts. The desktop side's answer to "what is at this
point?" (`wpm_preview`) is field-by-field comparable with the browser side's pick result; the parity
table is the same table in both repositories (`docs/pick-contract.md` there, §7 of
`docs/handoff-contract.md` here).

## License

MIT
