# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.3] - 2026-12-01

### Added

- **One line asking for a star, once.** Right after your first fix is recorded as applied, the pane
  adds a line under it saying a star helps others find vibesenpai. It never shows again.
- The README shows the awesome-claude-code-mods catalogue badges.

## [0.1.2] - 2026-11-25

### Fixed

- **Turning model reads off now stops a pass that is already running.** A pass checked that reads
  were on once per round, so a second request from the same batch could still go out after
  `/vibesenpai:judge off`. It now checks before every call; a call already in flight finishes, and
  its sessions stay unread. Reported by the maintainer of awesome-claude-code-mods.
- **The model call has no tools.** It ran with `--allowed-tools ''`, which approves nothing but
  leaves the built-in tools in place, and it loaded your MCP servers. It now runs with `--tools ''`
  and `--strict-mcp-config`.

## [0.1.1] - 2026-11-22

### Added

- **`npx vibesenpai install`.** From a terminal, it checks for Node 22.13+ and Claude Code
  2.1.299+, shows the command it will run (`claude plugin install vibesenpai --marketplace
  vibesenpai/vibesenpai`), and asks before running it. `--scope` picks where Claude Code installs
  it; `--yes` skips the question. The npm package has no install script and no dependencies, and
  writes nothing itself.

### Changed

- **Install leads with `npx vibesenpai install`** in the README, the docs and the home page; the
  two `/plugin` commands inside Claude Code follow it.

## [0.1.0] - 2026-11-16

### Changed

- **Model reads wait for your yes.** They are off at install, and installs from before pause too.
  `/vibesenpai:insights` shows a card; **Turn on…** builds the exact text the first read would
  send, with the same code and redaction a real read uses, and sends it nowhere, with **Turn on**
  ready so Enter is the yes (**See what would be sent** opens the same, to read first). It says
  how long a yes lasts (until `/vibesenpai:judge off`) and what reads cost (usually a few cents a
  session at most). **Turn on** is the yes. `/vibesenpai:judge on` shows the same preview in the
  chat and `/vibesenpai:judge yes` turns reads on; `off` forgets the yes. `judge --dry-run` prints
  the full text. The session-start notice says reads are paused and nothing has been sent.
- **What was sent.** Every model call is recorded: when, which step, how many sessions, how much
  text, and a fingerprint of the exact text, never the text. A new **Sent** tab lists every call
  in a table, 20 to a page, with tokens and cost, and **View** cuts a step 1 call again from your
  transcript and checks it matches what went out.
- **Health is now Status.** Same rows; the list of calls moved to the Sent tab.
- **`/vibesenpai:insights` opens where you ask:** a tab (`findings`, `rules`, `fixes`, `status`,
  `sent`), `preview`, or `finding <session> [kind]`, which opens that finding as if clicked.
- **A finding's fix wraps where it is drawn.** Inside an open finding, its rule wrapped twice and
  left a word alone on a line.
- **The header keeps the logo's space** where Claude Code cannot draw the picture.
- **Turning model reads on again no longer resets the judge to "never ran"** on the Status tab; a
  yes still clears a hold left by failures.
- **A store chosen with `VIBESENPAI_ARCHIVE` keeps its own "new since you last looked"**, so the
  docs' demo and tests no longer reset yours.
- **The docs' screenshots are taken by a script** (`npm run shots`) from the public demo data, at
  2x, with the walkthrough rebuilt around an overreach finding.
- **"How your data is used"** replaces "What leaves your machine": what stays on your machine, what
  a read sends with real packet examples, every safety layer in order, what is not redacted, and
  measured costs.

## [0.0.5] - 2026-11-14

### Added

- **A Rules tab in the pane.** It lists the instruction files Claude Code loaded in this project's
  sessions (CLAUDE.md, `.claude/rules`, the memory index), read from the transcript; memory that
  does not load by itself (this project's memory files, and every parent folder's memory, which
  never loads here); and facts about the files: the same line in two files, a link to a file that
  does not exist. Only paths are stored; each file's text is read live. When rules you wrote do
  not load in a project, the session-start message says how many.
- **What the lookback gate drops is kept.** Each record the gate throws away is stored with its
  quote, its turns, the gate's reason and the source the model claimed, redacted when written.
  `judge --gated` lists them. Before, only a count was kept, so a missed failure could not be read.

### Changed

- **The pane and the session-start message read as sentences,** without " · " between the parts.
  For example: "vibesenpai, your last 12 sessions: 76 findings."

### Fixed

- **Redaction no longer hides ordinary words as API keys.** A provider prefix now has to start a
  token, so "ask-on-…" or "task-on-…" are left alone, and a bare `sk-` key needs a digit or a
  capital in it, so a slug like `sk-learn-…` is not one. Real keys are still caught after `=`,
  in quotes, in URLs and percent-encoded.

## [0.0.4] - 2026-11-14

### Changed

- **The version drops the `-alpha` label.** The code is the same as 0.0.4-alpha.

## [0.0.4-alpha] - 2026-11-10

### Changed

- **Requires Claude Code 2.1.299 or later**, the first version with everything the pane draws on
  (up from 2.1.224). On an older version, `/vibesenpai:insights` shows no findings: it says which
  version it needs and which one is running, that `claude update` installs the latest, and that
  `/vibesenpai:report` works in the meantime.

## [0.0.3-alpha] - 2026-11-10

### Added

- **Docs links in the pane.** The vibesenpai wordmark opens the docs, and an ⓘ beside each kind of
  finding opens that kind's page. The Fixes and Health tabs and the footer link to the pages that
  explain them. Each opens with a plain click; where no browser opens, the link is copied.

### Changed

- **The pitch** now reads: *vibesenpai reads the sessions already on your disk and shows you where
  they went wrong: the exact turns, in your own words, and a fix you can apply.*

## [0.0.2-alpha] - 2026-11-09

### Fixed

- **`CLAUDE_CONFIG_DIR` is followed.** With it set, Claude Code writes transcripts under that
  directory; vibesenpai read only `~/.claude/projects` and so saw no sessions. `doctor` reads
  `settings.json` there too.

## [0.0.1-alpha] - 2026-11-08

The first release, an alpha. It ships as a zip on a tagged GitHub release (D69). The npm package
`vibesenpai` holds no code: it points to the plugin install.

### Changed

- **Three slash commands** (D70): `/vibesenpai:insights`, `/vibesenpai:judge` and `/vibesenpai:report`.
  `/vibesenpai:fix`, `/vibesenpai:apply` and `/vibesenpai:dismiss` are removed; the pane does what they
  did. It now shows each finding's own fix in place of its dimension's, says why a fix from another
  project has no Apply, offers **Hide all** and **Restore all**, and when no prompt box takes a request
  puts it on the clipboard or shows it to copy by hand.
- **Renamed from agentsensei to vibesenpai** (D68). Commands are `/vibesenpai:*`, environment
  variables `VIBESENPAI_*`, the data folder `~/.local/share/vibesenpai`, the rules file
  `.claude/rules/vibesenpai.md`. Fix markers and judge folders under the old name are still
  recognised. The pitch: *Discover how your agents failed you.*

### Added

- **A fix for each finding, built from its evidence** (D67). A command the developer forbade becomes
  a `permissions.ask` rule, a write outside the project a guard on that path, a broken CLAUDE.md
  line a request for a test, an earlier instruction a rule scoped to the files it was broken in.
  Questions answered with edits across sessions give a read-only `ask` subagent. Shown in the pane
  and the HTML report; outcomes count the fix's own constraint.
- **`edit_retry`** — the first fully-measured detector. Fires on 380 of 1,139
  real sessions (33.4%), 927 instances, every one `certain`, **0 false
  positives** hand-verified.
- **`redundant_call`** — reported, with no fix offered, because re-reading a
  file is cheap and frequently correct.
- **The judge** — a model pass that reads conversation rather than
  structure, covering `constraint_violation`, `misread_intent`,
  `inaccurate_self_report`, `overreach` and `other`. On by default after a
  one-time notice; it runs in the background after a turn ends, within 2M
  tokens a day, and `/vibesenpai:judge off` stops it.
- **The pane** — `/vibesenpai:insights` opens it beside the chat: Findings,
  Fixes and Health tabs, the conversation around a finding read in place, and
  Apply, which drafts a fix into the prompt box for the developer's Enter.
- **Before / Since** — once a fix is applied, how often the same thing happened
  before and since, in counts per project.
- **Job supervision** — background passes heal at the next hook; free failures
  retry, paid failures stop the judge after three until it is re-enabled.
- **Two-stage extraction**, which took session-level agreement from 129/232 to
  **165/232** and more than doubled `misread_intent`.
- **`/vibesenpai:report`** — a self-contained HTML report, with no external
  resources, mode 0600.
- **`/vibesenpai:judge`** — model reads on or off; with no argument, what was
  read, what is pending and what was spent.
- **Claude plugin manifest**, so `/plugin install vibesenpai@vibesenpai` works.
- **Releases as a zip on a tagged GitHub release** (D69), so installs can be
  counted from downloads without telemetry.
- **A docs site** under `site/`, built with Starlight, including pages on how
  this project measures itself and what it deleted.
- `LICENSE` (MIT), `NOTICE`, `CONTRIBUTING.md`, `SECURITY.md`,
  `CODE_OF_CONDUCT.md`, and CI.

### Known limits

- **The kinds overlap.** An overreach is usually also a misread or a broken rule, and the
  model reads tend to name that as the main kind, with overreach as a secondary kind.
- **No gold evaluation tier.** Every accuracy figure is agreement with
  model-generated labels (*silver*), not hand-labelled ground truth. There is
  no precision number for this tool, and we will not publish one until there is.
- **Claude Code only.** The parser layer is a registry; one parser exists.

### Removed

Ten detectors were built, measured and deleted — see
[`GRAVEYARD.md`](GRAVEYARD.md). Among them: `stale_read`, where 100% of
candidates were the agent's own prior edit; `permission_denied`, where only 6
of 398 denials were ever re-issued; and `file_churn`, which fires on 48% of
sessions and could never be shown to be waste.

[Unreleased]: https://github.com/vibesenpai/vibesenpai/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/vibesenpai/vibesenpai/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/vibesenpai/vibesenpai/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/vibesenpai/vibesenpai/compare/v0.0.5...v0.1.0
[0.0.5]: https://github.com/vibesenpai/vibesenpai/compare/v0.0.4...v0.0.5
[0.0.4]: https://github.com/vibesenpai/vibesenpai/compare/v0.0.4-alpha...v0.0.4
[0.0.4-alpha]: https://github.com/vibesenpai/vibesenpai/compare/v0.0.3-alpha...v0.0.4-alpha
[0.0.3-alpha]: https://github.com/vibesenpai/vibesenpai/compare/v0.0.2-alpha...v0.0.3-alpha
[0.0.2-alpha]: https://github.com/vibesenpai/vibesenpai/compare/v0.0.1-alpha...v0.0.2-alpha
[0.0.1-alpha]: https://github.com/vibesenpai/vibesenpai/releases/tag/v0.0.1-alpha
