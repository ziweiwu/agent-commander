# Queued work

Picked up by whoever is next, in any order — these are independent.

Each entry is written to be executable cold: what the change is, why it is worth
doing *here* rather than in general, the exact call sites as they stood when it
was written, and what "done" is checked against. Read `AGENTS.md` first; the
gates named below are the ones it lists.

**Where these came from.** A review of `INVARIANTS.md` asked whether 16 numbered
properties were better served by a formal specification language. The conclusion
was that they are five different kinds of claim and no one language covers them
— and that the four invariants with the most leverage (INV-11, 13, 14, 15, the
"never assert more than you know" family) are not formally modellable at all and
should stay prose. What *is* worth mechanising is below, ordered by how much it
removes rather than how much it adds. **Two of these delete an invariant instead
of watching it, which is why they are first: an invariant that no longer exists
cannot rot, and INV-10 has already demonstrated what rot looks like here.**

---

## Tier 1 — remove the invariant rather than test it

### 1. Make illegal states unrepresentable, starting with INV-9

Turn runtime-checked properties into ones the compiler enforces. This is the
only technique here that costs nothing at runtime and cannot drift, and Rust is
already the language of the half that needs it.

All three candidates are done. **INV-9** — `browse::WithinRoot` is
constructible only by `resolve_inside_root`, the parent computation lost its
second containment check and the label lost its outside-the-root form.
**INV-6** — `control::SendableKey` is what `PaneApi::key` takes; `check_key`
is the only constructor for a client's key and `server_composed` (a `&'static
str`, which wire data cannot be) the only one for the server's own chords and
digits. **INV-2** — `pane::Prepared` is the route chosen before a byte is
sent, `Panes::send` consumes it, and what is left after a failure is a
`pane::Failed` that can tidy up and cannot send; `exec_write` and the two
`after_failed_*` functions are gone. Each invariant's section in
`INVARIANTS.md` describes its type.

### 2. Generate the wire contract instead of mirroring it — done

`src/shared/wire.ts` is rendered from `rust/src/types.rs` by `npm run gen:types`
(ts-rs, `cfg_attr(test)`, dev-dependency only), values included, and
`types::tests::the_checked_in_wire_contract_is_current` fails `npm test` on a
stale checkout. `src/shared/types.ts` re-exports it and adds `ModelAlias` and
`PermissionMode`. The remaining hand-held pair is `agent-kinds`, which
`ARCHITECTURE.md` §"What moved" now names as such.

---

## Tier 2 — model the thing that is genuinely a protocol

### 3. Stateful property tests for INV-2's write path — done

`rust/src/pane_props.rs`, `cfg(test)` only: `proptest-state-machine` over the
real `Panes` with a tmux in miniature whose single buffer table is reachable
down both paths. 96 cases of up to 10 steps run in well under a second, so it
rides in `npm test`; reverting the per-paste buffer name fails it on the
historical two-pane overlap, shrunk to exactly that. `INVARIANTS.md` INV-2
lists it.

### 4. Kani proofs for the pure predicates — attempted 2026-09-02, deferred

Tried, measured, and taken back out. `cargo-kani` 0.67 (`cargo install
--locked kani-verifier && cargo kani setup`, ~10 minutes) was pointed at five
`#[kani::proof]` harnesses: `is_inside` reflexive and the `/a`-vs-`/ab`
sibling case, `is_loopback_name` against an independently written byte
automaton for the regex it replaced, `is_self_name(h, &[])` equal to
`is_loopback_name(h)`, and `is_allowed_name` matching whole. Symbolic
`&str`s built from `kani::any::<u8>()` over a small alphabet, `str::from_utf8`,
`--default-unwind 18`.

**Cost, on an M-series Mac:** at 15-byte hostnames and 4-byte paths, five
harnesses in parallel (`-j`) had not finished *one* after 3h 30m. A single
harness alone, `is_allowed_name` at a 6-byte bound with `--default-unwind 9`,
generated 225,393 verification conditions (138,224 after simplification) and
was still in the SAT solver at 15 minutes. The expense is not the predicates,
it is the std code under them — `Path::components`, `str::split`, UTF-8
validation — each unrolled symbolically per byte. A run that takes hours is
not a habit, and it is nothing a Stop hook could hold.

**If it is picked up again**, two things would change the arithmetic: prove
byte-level re-implementations that the real functions are then tested equal
to on examples (cheap, but it is no longer a proof of the shipped code), or
model the inputs as component lists rather than strings so `Path` never runs
symbolically. Neither is obviously worth it against `browse::inv9_*` and
`routes::tests`, which already pin every branch by example. The harness text
is in this session's history if wanted; nothing of it is in the tree.

## Tier 3 — the surface that is hardest to read

### 5. The attach view: make it bigger, and make it re-fit when the window moves — done

All four causes addressed. `PaneTerm.mount` observes the terminal root's
*parent* — the detail panel's pane or the full-screen body, both bounded by the
layout — and coalesces a resize drag into one measurement at a time. The
height budget is that box less everything else in it (`heightBudget` in
`term.ts`: padding, the key bar, a dead pane's notice and caption), so an
enlarged pane can no longer push the Enter / Esc / Ctrl-C row out of the panel.
Enlarging re-renders xterm at a bigger whole-pixel font with a residual
transform, so glyphs stay crisp; shrinking stays a transform. The ceilings are
font sizes (`FULLSCREEN_MAX_FONT` 32px, `PANEL_MAX_FONT` 26px) rather than
multipliers. Tests: `test/term-scale.test.ts` (the budget),
`test/ui/term-resize.test.tsx` (resize without a frame, coalescing, disconnect,
font-based enlarge), `e2e/attach.spec.ts` "re-fits the capture when the window
changes shape". `npm run verify:inv1` is the check that `cols`/`rows` still
never travel back to tmux; run it against a real pane before a release.

## Tier 4 — fixtures the QA pass could not reach

### 6. Two blocked shapes and a dead pane, in the mock fleet — done

`mock-plan` (`ExitPlanMode`), `mock-permission` (a `Bash` permission request)
and `mock-gone` (pane `%84`, which `MockPanes::meta` alone reports dead) are in
`rust/src/mock.rs`, in `e2e/helpers.ts`'s `AGENT` map, and driven by
`e2e/blocked-shapes.spec.ts`. The goldens were regenerated with
`GOLDEN_WRITE=1 cargo test recorded`, which is now how a fixture change is
recorded: the Node server they were captured from is gone, so a golden pins
the wire shape against unintended change and is rewritten, and reviewed, on
purpose.

The dead-pane fixture earned its place on arrival: the server had been sending
the pane-exited error with no `kind`, so the browser never marked a session
exited and the notice, the caption and the disabled key bar were unreachable
outside unit tests. `routes::a_dead_pane_ends_the_terminal_and_not_the_conversation`
now asserts the kind.

## Tier 5 — what INV-17 left open

### 7. The parity list is written twice, by hand — done

`src/shared/surfaces.ts` exports `AGENT_SCREEN_ACTIONS`, and both
`test/ui/inv17-parity.test.tsx` and `e2e/responsive.spec.ts` import it. Adding
an action is one edit; the two lists can no longer disagree, because there is
one.

The "watch for" was answered rather than waived. The list is still **declared**
— a discovered one would shrink with the control it is meant to catch, and the
two shape-comparing tests would agree with themselves and say nothing. What is
derived is the other direction: `test/surfaces.test.ts` parses the component
source for a `data-testid` on an interactive element and fails on a declared id
that names nothing, which catches the rename and the typo without ever asking
what a render looks like. A source string cannot agree with itself the way a
render can.

`test/ui/one-place.test.tsx` is the third leg and was already there: it
enumerates the controls on the agent screen and fails on one nobody wrote
down, which is what caught the picture button (§14) on the way in.

### 8. The composer's growth cap is a desktop number applied to a phone — done

**Filed 2026-09-13, from a user report: "chat box too big" on mobile. Done.**
The cap is `min(180px, calc(var(--vvh, 100dvh) * 0.35))` and the `Math.min` is
gone from the grow handler, so the number is stated once and the stylesheet owns
it. Measured on a 390x844 phone with the visible rectangle at 400px: the
composer went from 180px (45% of what a reader can see) to 140px (35%), with the
last message still on screen. `e2e/responsive.spec.ts`'s keyboard group holds it,
and was verified by reverting the cap and watching it go red.

The original triage, kept because the reasoning is the useful part:

The message box grows with what you type and stops at **180px**. That number is
written twice and the two must agree: `Chat.module.css`'s `.input { max-height:
180px }` and `Chat.tsx`'s `e.target.style.height = `${Math.min(
e.target.scrollHeight, 180)}px`` in the composer's `onInput`.

180px is a reasonable eighth of a desktop. Measured on a 390x844 phone it is
21% of the viewport — and the viewport is not what the composer is competing
with. With an on-screen keyboard up, iOS leaves roughly 400px of *visual*
viewport, so a grown composer takes about **45% of everything the reader can
see**, pushing the conversation it is a reply to off the screen. That is the
exact failure INV-17's keyboard clause exists for: `--vvh` is the visible
rectangle and the sheet, the full-screen overlay, the new-agent dialog and the
toast all lay out from it. The composer's cap does not.

**The shape of the fix:** cap against the visible rectangle rather than a
constant — `max-height: min(180px, calc(var(--vvh, 100dvh) * 0.35))` — and stop
repeating the number in JS by reading the computed `max-height` (or a shared
token) instead of the literal `180`. Two places holding one number is how they
drift, and here the JS one wins silently because it sets an inline style.

**Watch for:** INV-17's own reason for the box growing at all — "see what landed
before running it" — is about the *Attach* tab's paste line, and the same
argument applies here: a cap low enough to hide a pasted three-line command
trades one failure for another. The cap should shrink with the keyboard, not
with the screen.

**Done when:** on a 390x844 phone with the keyboard up, a composer full of text
leaves the last message visible; `npm run audit:workspace` does not regress; and
the number appears once.

### 9. Tune the palette against real theme gradients, not synthetic ramps

**Filed 2026-09-13, requested. Done.** Five source palettes — Dracula,
Monokai, Nord, Solarized, One Dark — were measured in OKLCH from canonical
sources and reconciled against the generator.

The headline is not the one this entry expected. **Most hues should not change**,
and the measurement is what proves it rather than taste: the canonical values
*fail* this file's own `MIN_SEPARATION` gate. Dracula's real yellow (112.8) puts
waiting within 0.105 of accent against a 0.10 floor; Monokai's canonical yellow
gives 0.088; Solarized's real green gives 0.097. The values already in the file
are deliberate compromises, and they are now measured compromises. Only Nord
moved — waiting to nord13's 84 and danger to nord11's 15 as measured, accent to
140 rather than nord14's 131, because 131 sits 1% over the gate where rounding
can flip it.

What did change is chroma. A single constant per mode was applied to all four
statuses, and no source palette is flat: the narrowest spread is 1.43x and the
widest 1.94x. The rank order is identical in all five — danger loudest, waiting
quietest — so one `CHROMA_SCALE` expresses it, with a Dracula override where its
green outranks its red. All 16 palettes still report ok, `audit:contrast` is
still 0 failing pairs, and no non-status token moved.

One correction to this entry's own premise, kept because it relocates the bug:
the constant was only flat in **dark** mode. In light mode the gamut walk
already varied delivered chroma 0.084-0.150 unasked, because amber at L 0.41
caps at 0.084.

The original reasoning, kept because the constraint still holds:

`gen-themes.py` derives every colour in OKLCH from the contrast its role
requires: pick a hue, pick a chroma, then solve lightness against the surfaces.
That is why the palettes pass their gates, and it is also why they can feel
mechanical — the hues are chosen per scheme and everything else falls out of an
equation, so the *relationships* between colours are whatever the solver
produced rather than anything anyone tuned.

Sixteen of these palettes are named after real themes (dracula, monokai, solar,
ember and the rest) and those originals have gradients a person shaped: a
particular walk of hue and chroma across the ramp, which is most of what makes
them recognisable. This app currently borrows their names and their approximate
hues and none of their gradient.

**The work:** take the real source palettes, measure the hue/chroma trajectory
each one actually walks across its ramp, and use that as the input the solver
shapes rather than a per-scheme constant. The gates stay exactly where they are
— every result still has to clear `audit-contrast.py` — so this is about which
of the many passing colours gets chosen, not about lowering the bar.

**Watch for:** the solver's whole design is "closest to the surface that still
clears the requirement", which is what stops a dark theme going pure-white on
pure-black. A gradient fitted from a source palette must be an input to that
search, never a replacement for it. And a real palette's own contrast is
frequently *below* AA, which is the reason this app generates rather than
copies; the fit has to be of the shape, not the values.

**Done when:** `npm run audit:contrast` is still 0 failing pairs across 16
palettes, `scheme.test.ts` still reproduces `tokens.css`, and the schemes are
recognisably their namesakes side by side with the originals.

### 10. Redesign the icon set with a fan-out, then pick one

**Filed 2026-09-13, requested. Done in `8f65488`.** Five complete sets were
drawn — strict-geometric, humanist, heavy, solid, duotone — and rasterised
together at a true 11px, which is where four of them came apart while looking
fine at 16. The heavy set was the only one where all sixteen survived, and it
also fixed a defect in the set it replaced: a gear whose spokes started outside
its rim and rasterised as a sunburst. The brief that produced them, kept because
it is reusable:

**The work:** five independent designs of the same sixteen icons, each a full
set of SVG path data on the declared grid so they can be rendered side by side
rather than described, then a critique that picks one and says why. Each should
commit to a distinct direction (weight, corner treatment, geometric versus
humanist, filled versus stroked, optical size) rather than five variations on
the current one.

**What makes this cheap to try:** the set is generated. Swapping a direction is
editing `ICONS` in `scripts/gen-ui-icons.py` and re-running it; nothing in the
app changes, because every call site names an icon rather than a shape.

**Watch for:** `test/icons.test.ts` holds the grid, the stroke and the
no-hard-coded-colour rule, so a candidate that sets its own fill fails rather
than being merged. And the keycap exclusion stands — the terminal key bar and
the help sheet depict physical keys and are not part of this set.

**Done when:** five sets rendered together, one recommended with its reasoning,
and the generator carrying whichever won.

### 11. A multi-select fixture in the mock fleet — done

**Done in `feat/research-top-six`** as `mock-set`, a two-question fixture whose
second question is the multi-select, with a pane that moves under the keys the
answer path sends; `e2e/question-set.spec.ts` walks it to the end. Kept below
as filed.

**Filed 2026-09-18, alongside the change that made multi-select answerable.**
`AnswerCard` now labels the rows of a `multiSelect` `AskUserQuestion` and sends
a digit per press — it used to discard the labels and send the user to the
terminal — but `rust/src/mock.rs` has no `multi_select` fixture anywhere in it,
so the path has unit coverage (`test/ui/answer-card.test.tsx`) and no e2e
coverage at all. It was verified by hand against `--mock` with
`question_with_options()` temporarily flipped, which is exactly the check a
fixture would make repeatable.

**Why it was not done with the change:** the mock fleet is read by 399
Playwright tests and by `rust/tests/golden/agents.json`. A fifteenth agent moves
the fleet counts several specs assert and forces a golden rewrite, which
`AGENTS.md` says is a reviewed act rather than a side effect — too much churn to
carry in on the back of a card change.

**The shape of the fix:** a fourth blocked fixture beside `mock-plan`,
`mock-permission` and `mock-waiting` — its own pid and pane constants, an arm in
`MockTail::blocked_on`, a `MockPanes` frame drawing a picker with two rows
ticked (so the "which rows are ticked" claim has something to be checked
against), an entry in `e2e/helpers.ts`'s `AGENT` map, and the counts in
`e2e/fleet.spec.ts` and friends moved in the same commit. Regenerate the goldens
with `GOLDEN_WRITE=1 cargo test recorded` and read the diff.

**Watch for:** the fixture's pane must actually draw the numbered rows, or it
proves less than it looks — the value of the plan and permission fixtures is
that their frames draw the dialog their labels claim, which is what makes the
pane check in `answer_keystroke` a real gate rather than a formality.

**Done when:** `npm run e2e` drives a multi-select from the Chat tab, ticking
two rows and committing with Enter, and reverting the "stays open across
several ticks" behaviour fails it.

### 12. Read the drawn choices off the pane instead of keeping a table of them — done

**Done in `feat/research-top-six`**: `transcript::resolve_on_pane` reads the
numbered rows wherever the pane draws two or more and marks them
`options_read`; the table is the fallback. Kept below as filed.

**Filed 2026-09-18, after the table drifted in the field.** `drawn_choices`
(`transcript.rs`) holds Claude Code's own dialog wording for the two shapes that
write no options down — a plan approval and a tool permission. It was verified
against 2.1.260/2.1.261. Against **2.1.269** two of the three permission rows no
longer matched: row 3 is now just `No` where the table says `No, and tell Claude
what to do differently`, and row 2 writes `don’t` with U+2019 where the table
has an ASCII apostrophe. `drawn_row_matches` was a one-way `starts_with`, so
**only option 1 was answerable, on every permission prompt**, with nothing but a
refusal toast to say why.

That is patched — punctuation is folded, the prefix goes both ways, and the row
is found from the bottom of the pane — and the patch does not remove the cause.
This is a hand-kept copy of another program's interface strings, and the only
thing holding it honest is a check against that same program's output.

**The change:** when a prompt is `options_drawn`, have the server read the
numbered rows out of the pane it is already capturing and use *those* as the
options, falling back to the table only when it cannot read any. The card's
caption becomes "read from the terminal" rather than "how Claude Code draws
this dialog", which is a stronger claim honestly made — and `drawn_row_matches`
then compares the pane against labels that came from the pane, so it cannot
drift at all.

**Call sites as they stand:** `transcript::drawn_choices` builds the list;
`transcript::pending_prompt` attaches it; `routes::pump_timeline` broadcasts the
prompt and is where a capture would go; `routes::answer_keystroke` re-reads the
pane and is already doing exactly this capture on the answer path;
`transcript::numbered_row` already parses a row. `mock.rs` reads `drawn_choices`
so the fixture cannot show a list the server would not — it would need the same
treatment or an explicit fixture pane.

**Watch for:** the fingerprint covers option labels (`types.rs`), so labels that
come from a live capture make the prompt id move whenever the pane text moves —
a wrapped or repainted row must not retire the card under the reader's finger.
Normalise before fingerprinting, or fingerprint on the transcript-derived parts
only. And INV-4: the capture is free while the card's pane peek is mounted and
is not free otherwise, so it belongs where a frame is already being read.

**Done when:** the card labels a permission prompt with the rows the terminal is
drawing, on a CLI whose wording no test anticipated, and `drawn_choices` is
reachable only as a fallback.

### 13. The four edge cases a transcript survey found and this pass did not close — done

**Done in `feat/research-top-six`**: (a) the set is walked off the pane, with
(b) each question's own `multiSelect`; (c) `summarize_tool` reads `url`,
`query`, `function`, `key`, `text`; (d) the whole command, the description
apart from it, and `sandbox_off`. INV-16 records the measurement. Kept below
as filed.

**Filed 2026-09-18**, from a survey of every `tool_use` in `~/.claude/projects`
— 714 files, 229,909 records, 47,919 tool calls. Counts are from that corpus,
so they are how often each actually happens to this user rather than a guess.
The two biggest gaps it found are fixed (`header`, `preview`); these four are
not.

**a. A multi-question set latches the card after the first answer — 72 of 157
`AskUserQuestion` calls (45.9%).** All the questions in a set share one
`tool_use`, so `PendingPrompt::fingerprint` is byte-identical for question 2 as
for question 1, `prompt_changed` never fires, and `AnswerCard`'s reset effect —
keyed on `prompt?.id/question/tool/detail` — never runs. After one press the
card sits disabled saying "1 more question" with no way to answer it. **This is
the single widest gap left**, and it is not fixable from the transcript alone:
nothing on disk records *which* question the terminal is currently showing. The
pane does — the dialog draws a tab per question — so the fix has the shape
INV-16 already uses for drawn choices: read the pane, match it against
`questions[i].question`, and offer that one. `fill_from_questions` would carry
every question rather than only the first, and the fingerprint would take the
matched index.

**b. `multiSelect` is read off `questions[0]` only — 4 calls.** Falls out of
(a): a set whose *second* question is the multi-select is mislabelled and
mis-latched by a card reading the first question's flag.

**c. 4,948 of 47,919 tool calls (10.3%) give `summarize_tool` nothing to say**,
so a permission card for them shows the bare tool name. The miss is structural
rather than per-tool: the `WebFetch | WebSearch` arm already reads `url` and
`query`, but it is keyed on the tool *name*, so an MCP tool whose input is
literally `{url: …}` falls to the generic arm and comes back empty. Worst
offenders: `mcp__chrome-devtools__evaluate_script` 1,259, `navigate_page` 553,
`ToolSearch` 435. The fix is to make the generic arm try `url`, `query`,
`function`, `key`, `text` before giving up.

**d. A multi-line `Bash` command is shown as its first line.** 32,636 `Bash`
calls, 14,028 of them multi-line (43%), median 243 characters and up to 49,509;
3,988 carry no `description`, so `summarize_tool` falls back to
`first_line(command)`. A heredoc or an `&&` chain is approved on its first line
with the rest unseen. Worse, `dangerouslyDisableSandbox` is set on 174 calls
and never surfaced at all — a sandbox-escape prompt is a materially different
decision and the card cannot say it is one.

**Also found and deliberately not acted on:** `drawn_choices` offers the
permission triple for ~15 tool names that never raise a dialog (`ToolSearch`,
`StructuredOutput`, `SendMessage`, the `Task*` family — about 2,000 calls),
which is the same over-claim the `Task` exclusion exists to prevent; and
`ExitPlanMode` carries the whole plan inline as `detail` (median 11.3 KB, max
26.7 KB) while `planFilePath`, present on 30 of 30, goes unused.

**Watch for:** (a) is the only one that needs a new source of truth. The other
three are string handling and an exclusion list, and none of them changes what
may be *sent* — only what the reader is told before sending it.

**Done when:** a two-question `AskUserQuestion` can be answered to the end from
the Chat tab, and the fixture that proves it is in `mock.rs`.

### 14. Send a picture to a session — done

Asked for directly, 2026-09-20, and shipped the same day.

`POST /api/agents/<id>/picture` takes the raw bytes beside the socket rather
than on it, and answers with a path. `rust/src/pictures.rs` owns the file:
the format is sniffed from the magic bytes (PNG, JPEG, GIF, WebP — a RIFF that
is a WAV is refused), the directory is the session id held to `usage::safe_id`'s
rule, the name is the digest of the bytes, and the cap is its own
`MAX_PICTURE_BYTES` (10MB) rather than a share of `MAX_PASTE`. `PictureStore`
is `PictureStore::retain`, run from the enricher's existing pass beside
`UsageReader::retain` and wired only when `--mock` is off.

The three questions the entry raised were answered in the order it listed them:
the bytes go under `~/.claude/agent-commander/pictures/<session_id>/` with the
retention rule written before the first write; nothing in the path comes off the
wire; and the module's own doc says where the limit is — this works because the
server and the agent share a filesystem, and an agent elsewhere would need the
bytes themselves to travel.

The browser's half is deliberately small: the button is offered on exactly the
condition the composer is (`attachable`), and the path it gets back is
**appended to the draft, not sent**. What to do with the picture is a sentence
only the user can write (INV-11), and sending one nobody typed is INV-2's one
prohibition.

**Walked end to end, 2026-09-21**, which is what this entry's "done when"
asked for: two screenshots from a phone's camera roll, uploaded from the
dashboard on that phone, appended to the draft as paths, submitted, and read by
a live session. Two defects only that walk could find are fixed and recorded in
INV-2 — the `Enter` Claude Code swallows when it rides along with a picture
paste, and the reconcile that compared the path and the `[Image #n]` in the
order each side happened to write them.

## Not doing

**TLA+ for the invariant set.** Evaluated and rejected. Of the 16, one (INV-2)
is genuinely protocol-shaped; four are epistemic and unmodellable; two are claims
about *tmux's* behaviour that no model can check and that `npm run verify:inv1`
already checks empirically against tmux's own report; six are straight-line
predicates that item 4 covers better; one is about cost. A spec would be a third
artifact to keep in sync, it would prove nothing about the Rust, and it is a
format agents write poorly — against a document whose whole value is that it is
greppable and readable by an agent with no memory of the bugs it records.
