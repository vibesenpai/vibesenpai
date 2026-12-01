// The insights pane: findings, rules, the fixes for them, status, and what was sent, in tabs beside the chat.
// Opens only when asked (`/vibesenpai:insights`); never on its own (CLAUDE.md, Principle One).

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PaneData, PaneExcerpt, PaneExcerptEntry, PaneFixState, PaneMemory, PanePreview, PaneRuleFile, PaneSent, PaneSentPage } from '../types'
import { BLOCK_SHOWN, SPINNER, aboutTime, barRuns, blockCount, clip, clock, costNote, dimensionDocs, docs, finishDay, fixKind, fixOrigin, fixQuote, loadsLater, outcomeText, shortDay, spendText, wrapLines, fixWhere, fixWords, fixesView, human, memoryName, ruleMeta, rulesView, tabStrip, timesIn, view, when, windowText, words, type Item } from './shape.ts'
import { applyRequest, olderThan } from '../src/harness/claude-code.ts'
import { MARK_PNG, MARK_SVG } from './logo.ts'

const PANE = 'insights'

const snapshot = atom({ plugin: 'vibesenpai', key: 'snapshot' } as const, null, { shape: 'report-json-1' })
const loadedAt = atom({ plugin: 'vibesenpai', key: 'loadedAt' } as const, '', { shape: 'iso-1' })
const stamp = atom({ plugin: 'vibesenpai', key: 'stamp' } as const, '', { shape: 'stamp-1' })
const since = atom({ plugin: 'vibesenpai', key: 'since' } as const, '', { shape: 'iso-1' })
const tab = atom({ plugin: 'vibesenpai', key: 'tab' } as const, 'findings', { shape: 'tab-1' })
const picked = atom({ plugin: 'vibesenpai', key: 'picked' } as const, [], { shape: 'picked-1' })
const open = atom({ plugin: 'vibesenpai', key: 'open' } as const, [], { shape: 'open-1' })
const ticked = atom({ plugin: 'vibesenpai', key: 'ticked' } as const, 0, { shape: 'ticked-1' })
const busy = atom({ plugin: 'vibesenpai', key: 'busy' } as const, false, { shape: 'busy-1' })
const answered = atom({ plugin: 'vibesenpai', key: 'answered' } as const, {}, { shape: 'answered-1' })
const applied = atom({ plugin: 'vibesenpai', key: 'applied' } as const, {}, { shape: 'applied-1' })
const drafted = atom({ plugin: 'vibesenpai', key: 'drafted' } as const, [], { shape: 'drafted-1' })
const pictures = atom({ plugin: 'vibesenpai', key: 'pictures' } as const, false, { shape: 'pictures-1' })
const note = atom({ plugin: 'vibesenpai', key: 'note' } as const, '', { shape: 'note-1' })
const excerpts = atom({ plugin: 'vibesenpai', key: 'excerpts' } as const, {}, { shape: 'excerpts-1' })
const frame = atom({ plugin: 'vibesenpai', key: 'frame' } as const, 0, { shape: 'frame-1' })
const preview = atom({ plugin: 'vibesenpai', key: 'preview' } as const, null, { shape: 'preview-1' })
const readsCardHidden = atom({ plugin: 'vibesenpai', key: 'readsCardHidden' } as const, false, { shape: 'reads-card-1' })
const sentPage = atom({ plugin: 'vibesenpai', key: 'sentPage' } as const, null, { shape: 'sent-page-1' })

/** When the person last looked: what "new" is measured from, kept across sessions. */
const SEEN_KEY = 'lastSeen'
const ENV = { NODE_NO_WARNINGS: '1' }

function cli($: EngineInterface, args: string[]): string[] {
  return ['node', '--experimental-strip-types', `${$.plugin.root}/src/cli.ts`].concat(args)
}

/** A cheap fingerprint of the files a background pass rewrites: a change means there is something new to read. */
async function fingerprint($: EngineInterface, archive: string): Promise<string> {
  const parts: string[] = []
  for (const f of ['jobs/judge.json', 'jobs/standing.json', 'standing.json']) {
    try {
      parts.push(String((await $.fs.stat(`${archive}/${f}`)).mtimeMs))
    } catch {
      parts.push('-')
    }
  }
  return parts.join(':')
}

async function load($: EngineInterface): Promise<void> {
  const r = await $.process.run(cli($, ['report', '--json']), { env: ENV, timeoutMs: 120_000 })
  if (r.exitCode !== 0) {
    await update($, note, () => `could not read the analysis: ${r.stderr.trim().split('\n').at(-1) ?? 'unknown error'}`)
    return
  }
  let data: PaneData
  try {
    data = JSON.parse(r.stdout) as PaneData
  } catch {
    await update($, note, () => (r.isStdoutTruncated ? 'The analysis was too large to read.' : 'Could not read the analysis.'))
    return
  }
  await update($, snapshot, () => data)
  animate($, readingNow(data))
  await update($, loadedAt, () => new Date().toISOString())
  const fp = await fingerprint($, data.archive)
  await update($, stamp, () => fp)
  await update($, note, () => '')
}

/** Re-reads the analysis, saying so meanwhile; answers given here are now in the data, so they are dropped. */
/** Opens a docs page in the browser: a plain click, where a terminal link needs ⌘-click. Copied when no opener runs. */
async function openDocs($: EngineInterface, url: string): Promise<void> {
  for (const opener of ['open', 'xdg-open']) {
    const r = await $.process.run([opener, url], { timeoutMs: 10_000 }).catch(() => undefined)
    if (r !== undefined && r.exitCode === 0) return
  }
  const copied = await $.ui.copy({ text: url }).then((c) => c.isCopied).catch(() => false)
  await update($, note, () => (copied ? `No browser opened; the link is copied: ${url}` : `No browser opened. The page is ${url}`))
}

async function refresh($: EngineInterface): Promise<void> {
  await update($, busy, () => true)
  try {
    await load($)
    await update($, answered, () => ({}))
  } finally {
    await update($, busy, () => false)
  }
}

/** Set when a prompt carrying a fix marker is sent; the turn that makes the change records it when it ends. */
let fixSent = false
const FIX_SENT = /\(vibesenpai fix [0-9a-f]{6}/
/** Long enough for the transcript to hold the whole turn before the history pass reads it. */
const RECORD_DELAY_MS = 3_000
const RECORDING = 'Recording the fix you applied…'
const STAR_ASKED = 'star-asked'
const STAR_LINE = 'Found something real? A ★ helps others find vibesenpai: github.com/vibesenpai/vibesenpai'

/** Records an applied fix now rather than at the next history pass, and says how it went in the note bar. */
async function recordApplied($: EngineInterface): Promise<void> {
  try {
    const r = await $.process.run(cli($, ['standing', '--refresh']), { env: ENV, timeoutMs: 120_000 })
    await load($)
    const data = (await read($, snapshot)) as PaneData | null
    const recent = (data?.fixes ?? []).filter((f) => f.applied !== undefined && Date.now() - Date.parse(f.applied.at) < 15 * 60_000)
    const n = recent.length
    const ok = r.exitCode === 0 && n > 0
    // One star ask, ever, right after the first fix is recorded: the moment vibesenpai has done something.
    const star = ok && (await $.store.get(STAR_ASKED)) === undefined
    if (star) await $.store.set(STAR_ASKED, new Date().toISOString())
    await update($, note, () =>
      !ok
        ? 'The fix is not recorded yet. ↻ checks again.'
        : `✓ ${n === 1 ? 'Fix' : `${n} fixes`} recorded as applied.${recent.some((f) => f.inEffect === false) ? ' Rules take effect in your next session, or after /compact.' : ''}${star ? `\n${STAR_LINE}` : ''}`)
  } finally {
    await update($, busy, () => false)
  }
}

async function toggle($: EngineInterface, key: string): Promise<void> {
  await update($, open, (keys) => (keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]))
}

/** Messages either side of a cited turn, first asked for and then per "more". */
const AROUND = 3

/** Reads the conversation around a finding from its transcript; held in session state, never stored. */
async function fetchExcerpt($: EngineInterface, i: Item, around: number): Promise<void> {
  if (i.turns.length === 0) return
  await update($, excerpts, (m) => ({ ...m, [i.key]: { ...m[i.key], around } }))
  const r = await $.process.run(cli($, ['excerpt', i.sessionId, '--turns', i.turns.join(','), '--around', String(around)]), { env: ENV })
  let excerpt: PaneExcerpt = { kept: false }
  try {
    if (r.exitCode === 0) excerpt = JSON.parse(r.stdout) as PaneExcerpt
  } catch {
    return
  }
  await update($, excerpts, (m) => ({ ...m, [i.key]: { around, excerpt } }))
}

/** Opens a finding, reading its conversation the first time. */
async function openItem($: EngineInterface, key: string, i: Item): Promise<void> {
  const opening = !((await read($, open)) as string[]).includes(key)
  await toggle($, key)
  if (opening && ((await read($, excerpts)) as Record<string, unknown>)[i.key] === undefined) await fetchExcerpt($, i, AROUND)
}

/** An answer given in this pane, shown at once; the CLI records it behind. `hidden` is Hide. */
type Answer = 'mistake' | 'suggestion' | 'wrong' | 'hidden'

async function dismiss($: EngineInterface, i: Item): Promise<void> {
  if (i.dismissId === undefined) return
  const id = i.dismissId
  await update($, answered, (m) => ({ ...m, [id]: 'hidden' as const }))
  const r = await $.process.run(cli($, ['dismiss', id]), { env: ENV })
  if (r.exitCode !== 0) await update($, answered, (m) => { const { [id]: _, ...rest } = m; return rest })
}

/** Rules files are read when a session starts or compacts; no command reloads them (checked 2026-10-29). */
const LOADS = 'Rules load when a session starts, so it takes effect in your next session, or after /compact.'

/** What an answer did, said where the buttons were (and in the note, once a hidden finding is gone). */
const SAID: Record<Answer, string> = {
  mistake: 'You said: a real mistake. It counts toward the fix below.',
  suggestion: "Hidden. It doesn't count against the agent.",
  wrong: 'Hidden. Noted as a wrong finding.',
  hidden: 'Hidden. It still counts.',
}

async function labelAs($: EngineInterface, i: Item, verdict: 'mistake' | 'suggestion' | 'wrong'): Promise<void> {
  if (i.dismissId === undefined) return
  const id = i.dismissId
  // Shown first, recorded after: the CLI takes about a second, and the finding stays in place until the next read.
  await update($, answered, (m) => ({ ...m, [id]: verdict }))
  const r = await $.process.run(cli($, ['label', id, verdict]), { env: ENV })
  if (r.exitCode !== 0) {
    await update($, answered, (m) => { const { [id]: _, ...rest } = m; return rest })
    await update($, note, () => 'Could not save the answer.')
  }
}

/** Takes an answer or a Hide back, then re-reads so the finding is counted again. */
async function undo($: EngineInterface, i: Item, was: Answer): Promise<void> {
  if (i.dismissId === undefined) return
  const id = i.dismissId
  await update($, answered, (m) => { const { [id]: _, ...rest } = m; return rest })
  await $.process.run(cli($, was === 'hidden' ? ['dismiss', '--undo', id] : ['label', id, '--undo']), { env: ENV })
  await load($)
}

/**
 * Drafts the request into the prompt box; the person's Enter is the yes. Never over a draft they typed,
 * never sent from here: the agent makes the change with the harness's own permission prompt.
 */
async function apply($: EngineInterface, fixes: PaneFixState[]): Promise<void> {
  if (fixes.length === 0) return
  const ids = fixes.map((f) => f.fixId)
  // Said beside the button that was pressed: a note at the top of the pane is off screen down here.
  const say = (text: string) => update($, applied, (m) => ({ ...m, ...Object.fromEntries(ids.map((id) => [id, text])) }))
  try {
    const box = await $.prompt.read()
    if (box.text.trim() !== '') {
      await say('Your prompt box has a draft. Clear it, then press Apply again.')
      return
    }
    const text = applyRequest(fixes)
    const r = await $.prompt.fill({ text, mode: 'replace' })
    if (r.isFilled) {
      await update($, drafted, (d) => [...new Set([...d, ...ids])])
      await say('')
    } else {
      // No prompt box, or the pane holds the keyboard after a click: the clipboard still gets it there.
      const c = await $.ui.copy({ text })
      await say(c.isCopied
        ? `${r.refusal === 'no_composer' ? 'There is no prompt box here' : 'The prompt box would not take it'}, so it is on your clipboard. Paste it into your prompt and press Enter.`
        : `${BY_HAND}\n${text}`)
    }
  } catch (err) {
    await say(`Apply failed: ${err instanceof Error ? err.message : String(err)}.`)
  }
  await update($, picked, () => [])
}

/** Said when neither the prompt box nor the clipboard took the request; the request follows it. */
const BY_HAND = 'The prompt box and the clipboard both refused it. Copy this into your prompt:'

/** Hides every finding; each still counts, and Restore all on Status brings them back. The count is the CLI's own. */
async function hideAll($: EngineInterface): Promise<void> {
  const r = await $.process.run(cli($, ['dismiss', '--all']), { env: ENV, timeoutMs: BULK_TIMEOUT_MS })
  const n = /Cleared (\d+) finding/.exec(r.stdout)?.[1]
  const what = n === undefined ? 'Findings hidden.' : `${n} finding${n === '1' ? '' : 's'} hidden.`
  await update($, applied, (m) => ({ ...m, [BULK]: r.exitCode === 0 ? `${what} They still count. Restore all is on Status.` : 'Could not hide them.' }))
  await load($)
}

async function restoreAll($: EngineInterface): Promise<void> {
  const r = await $.process.run(cli($, ['dismiss', '--undo', 'all']), { env: ENV, timeoutMs: BULK_TIMEOUT_MS })
  await update($, applied, (m) => ({ ...m, [BULK]: r.exitCode === 0 ? 'Every hidden finding is back.' : 'Could not restore them.' }))
  await load($)
}

/** Build what the next model read would send and show it; nothing is sent (src/judge/preview.ts, D72). */
/** "Turn on…": the preview first, as the yes must follow it (D72), with Turn on holding the focus, so Enter is the yes. */
async function turnOnFromCard($: EngineInterface): Promise<void> {
  await showPreview($)
  if ((await read($, preview)) !== null) await $.ui.focus({ requestId: PANE, key: 'reads-turn-on' }).catch(() => undefined)
}

async function showPreview($: EngineInterface): Promise<void> {
  await update($, busy, () => true)
  try {
    const r = await $.process.run(cli($, ['judge', '--preview', '--json']), { env: ENV, timeoutMs: 120_000 })
    if (r.exitCode !== 0) {
      await update($, note, () => 'Could not build the preview. Try again in a moment.')
      return
    }
    await update($, preview, () => JSON.parse(r.stdout) as PanePreview)
  } catch {
    await update($, note, () => 'Could not build the preview. Try again in a moment.')
  } finally {
    await update($, busy, () => false)
  }
}

const SENT_PAGE = 20

/** One page of the Sent tab, from the store's record of calls. */
async function loadSent($: EngineInterface, offset: number): Promise<void> {
  const r = await $.process.run(cli($, ['judge', '--sent', '--json', '--limit', String(SENT_PAGE), '--offset', String(offset)]), { env: ENV, timeoutMs: 30_000 }).catch(() => undefined)
  const got = r !== undefined && r.exitCode === 0 ? (JSON.parse(r.stdout) as { total: number; rows: PaneSent[] }) : { total: 0, rows: [] }
  await update($, sentPage, () => ({ rows: got.rows, total: got.total, offset }))
}

/** A call already made, rebuilt from its transcript and checked against what was sent (D73). */
async function viewSent($: EngineInterface, id: number): Promise<void> {
  const r = await $.process.run(cli($, ['judge', '--sent-view', String(id), '--json']), { env: ENV, timeoutMs: 120_000 }).catch(() => undefined)
  if (r === undefined || r.exitCode !== 0) {
    await update($, note, () => 'Could not rebuild that call.')
    return
  }
  const { row, back } = JSON.parse(r.stdout) as { row: { at: string; model: string; sha256: string }; back: { ok: true; text: string; matched: boolean; note?: string; sessions: { sessionId: string; turns: number; chars: number }[] } | { ok: false; reason: string } }
  const view: PanePreview = back.ok
    ? { first: [{ text: back.text, tokens: Math.round((back.text.length / 4) * 1.9), sessions: back.sessions }], then: { sessions: 0, tokens: 0 }, model: row.model, dailyTokens: 0, catchUp: 0, hash: row.sha256, sent: { at: row.at, matched: back.matched, ...(back.note === undefined ? {} : { note: back.note }) } }
    : { first: [], then: { sessions: 0, tokens: 0 }, model: row.model, dailyTokens: 0, catchUp: 0, hash: row.sha256, sent: { at: row.at, matched: false, reason: back.reason } }
  await update($, preview, () => view)
}

/** The person's yes, pressed after the preview; the CLI refuses it without a recent preview. */
async function turnReadsOn($: EngineInterface): Promise<void> {
  const r = await $.process.run(cli($, ['judge', '--yes', '--apply']), { env: ENV, timeoutMs: 30_000 })
  await update($, applied, (m) => ({ ...m, [BULK]: r.exitCode === 0 ? 'Model reads are on. They run after each turn ends, until /vibesenpai:judge off.' : 'Model reads stay off: the preview has to be opened again.' }))
  await update($, preview, () => null)
  await load($)
}

/** Where Hide all and Restore all say what they did, in the same map as Apply's messages. */
const BULK = 'bulk'
/** Both recompute the standing in the foreground. */
const BULK_TIMEOUT_MS = 120_000

/** Terminals that draw pictures (kitty's or iTerm2's protocol); tmux passes neither through. */
function drawsPictures(program: string | undefined, term: string | undefined, tmux: string | undefined): boolean {
  if (tmux !== undefined && tmux !== '') return false
  return ['iTerm.app', 'ghostty', 'WezTerm'].includes(program ?? '') || /kitty|ghostty/.test(term ?? '')
}

/** How often an open pane checks whether a background pass wrote something new. Three file stats, no CLI. */
const AUTO_REFRESH_MS = 30_000
const FRAME_MS = 120

let animator: { cancel: () => void } | undefined
/** When the first read began, for the elapsed time on the first-open screen. */
let loadStarted = 0

/** The model reads are running now. */
function readingNow(data: PaneData): boolean {
  return data.health.some((h) => h.job === 'judge' && h.state === 'running')
}

/** Ticks the spinner and the bar's glint, only while there is something to watch. */
function animate($: EngineInterface, on: boolean): void {
  try {
    if (on && animator === undefined) {
      animator = $.clock.every(FRAME_MS, async () => {
        try { await update($, frame, (n) => n + 1) } catch { /* the next tick redraws */ }
      })
    } else if (!on && animator !== undefined) {
      animator.cancel()
      animator = undefined
    }
  } catch {
    // No clock: the spinner holds still; everything else works.
  }
}

let ticker: { cancel: () => void } | undefined

/** Re-reads only when the passes' files changed; otherwise just moves "updated Xm ago" on. */
function autoRefresh($: EngineInterface): void {
  if (ticker !== undefined) return
  ticker = $.clock.every(AUTO_REFRESH_MS, async () => {
    try {
      const data = (await read($, snapshot)) as PaneData | null
      if (data !== null && !((await read($, busy)) as boolean) && (await fingerprint($, data.archive)) !== ((await read($, stamp)) as string)) {
        await refresh($)
      }
      await update($, ticked, (n) => n + 1)
    } catch {
      // A missed check is caught by the next one.
    }
  })
}

/** Opens the pane, reading the analysis the first time. `since` is the previous visit, so "new" means new to you. */
async function show($: EngineInterface, where = ''): Promise<boolean> {
  const opened = await $.ui.open({ id: PANE, title: 'vibesenpai' })
  if (!opened.isPlaced) return false
  // A guess about the terminal must never keep the pane from opening.
  const draws = await Promise.all([$.env.get('TERM_PROGRAM'), $.env.get('TERM'), $.env.get('TMUX')])
    .then(([program, term, tmux]) => drawsPictures(program, term, tmux))
    .catch(() => false)
  await update($, pictures, () => draws)
  // Opening the pane starts on the tabs, never on a preview left open last time.
  await update($, preview, () => null)
  // A store chosen by VIBESENPAI_ARCHIVE (the docs' demo, a test) keeps its own "last looked", apart from yours.
  const chosen = await $.env.get('VIBESENPAI_ARCHIVE').catch(() => undefined)
  const seenKey = chosen === undefined || chosen === '' ? SEEN_KEY : `${SEEN_KEY}:${chosen}`
  const previous = (await $.store.get(seenKey)) as string | undefined
  await update($, since, () => previous ?? '')
  await $.store.set(seenKey, new Date().toISOString())
  loadStarted = Date.now()
  if ((await read($, snapshot)) === null) animate($, true)
  await load($)
  if (where.trim() !== '') await goTo($, where)
  autoRefresh($)
  return true
}

const TAB_NAMES = ['findings', 'rules', 'fixes', 'status', 'sent']

/**
 * `/vibesenpai:insights <tab>` opens that tab; `preview`, what the next model read would send; `finding <session> [kind]` opens the finding from that session
 * (of that kind, e.g. `misread`), as if clicked. What it cannot find is said in the pane, never an error.
 */
async function goTo($: EngineInterface, where: string): Promise<void> {
  const [what = '', arg = '', only = ''] = where.trim().toLowerCase().split(/\s+/)
  if (what === 'preview') {
    await showPreview($)
    return
  }
  if (TAB_NAMES.includes(what)) {
    await update($, tab, () => what)
    if (what === 'sent') await loadSent($, 0)
    return
  }
  const data = (await read($, snapshot)) as PaneData | null
  if (what !== 'finding' || arg === '' || data === null) {
    await update($, note, () => `Opens a tab (${TAB_NAMES.join(', ')}), the preview, or a finding: finding <session> [kind].`)
    return
  }
  const blocks = view(data, undefined).blocks
  for (const [n, b] of blocks.entries()) {
    if (!b.dimension.startsWith(only.replace(/-/g, '_'))) continue
    const i = b.items.find((x) => x.sessionId.startsWith(arg))
    if (i === undefined) continue
    // The first kind starts open, so its key records closing it; the others record opening.
    const kind = n === 0 ? `closed:${b.dimension}` : `block:${b.dimension}`
    const extra = b.items.indexOf(i) > BLOCK_SHOWN ? [`all:${b.dimension}`] : []
    await update($, tab, () => 'findings')
    // The first kind starts open; it is closed when the finding is elsewhere, so the finding is in view.
    const first = blocks[0] === undefined || n === 0 ? [] : [`closed:${blocks[0].dimension}`]
    await update($, open, (keys) => {
      const shown = n === 0 ? keys.filter((k) => k !== kind) : keys.includes(kind) ? keys : [...keys, kind]
      return [...shown, ...[`list:${b.dimension}`, ...extra, ...first].filter((k) => !shown.includes(k))]
    })
    const key = `item:${b.dimension}:${i.key}`
    if (!((await read($, open)) as string[]).includes(key)) await openItem($, key, i)
    return
  }
  await update($, note, () => `No finding from a session starting ${arg}.`)
}

export const register: Register = on => {
  // The plugin's own command: open the pane where a surface draws one, else fall through to the text version.
  // Too old a Claude Code falls through to the text version, which says what to update (MIN_CLAUDE_CODE).
  on('command.run', { command: 'vibesenpai:insights' }, async ($, e, next) => {
    const engine = await $.session.version().catch(() => undefined)
    if (olderThan(engine?.base ?? engine?.version)) return next(e)
    return (await show($, e.args)) ? { text: 'Insights opened beside the chat.' } : next(e)
  })

  // After each turn, re-read only if a background pass changed something.
  // Only notes that a fix request was sent; the prompt passes on unchanged.
  on('prompt.submit', async ($, e, next) => {
    const result = await next(e)
    if (FIX_SENT.test(e.text)) fixSent = true
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const data = (await read($, snapshot)) as PaneData | null
    if (data !== null && fixSent) {
      fixSent = false
      // Said at once, with the spinner, so the wait before the pass is visibly work.
      await update($, note, () => RECORDING)
      await update($, busy, () => true)
      animate($, true)
      $.clock.after(RECORD_DELAY_MS, async () => {
        try {
          await recordApplied($)
        } catch {
          // The next history pass records it; the note and the spinner must not stay.
          await update($, note, () => 'The fix is not recorded yet. ↻ checks again.').catch(() => {})
          animate($, false)
        }
      })
    } else if (data !== null && (await fingerprint($, data.archive)) !== ((await read($, stamp)) as string)) {
      await load($)
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    // Docs links are buttons, so a plain click opens them; `at` keeps keys unique where a page is linked twice.
    const info = (href: string, at: string) => (
      <Box marginLeft={1} flexShrink={0}><Button key={`docs:${at}`} plain label="About this" onPress={() => openDocs($, href)}><Text color="suggestion"> ⓘ </Text></Button></Box>
    )
    const wordmark = (at: string) => (
      <Button key={`docs:${at}`} plain label="vibesenpai docs" onPress={() => openDocs($, docs())}><Text weight="bold" color="claude">vibesenpai</Text></Button>
    )
    const docsLink = (at: string, label: string, href: string) => (
      <Button key={`docs:${at}`} plain label={label} onPress={() => openDocs($, href)}><Text dimColor underline>{label}</Text></Button>
    )
    const data = (await read($, snapshot)) as PaneData | null
    const message = (await read($, note)) as string
    const tick = (await read($, frame)) as number
    const spin = SPINNER[tick % SPINNER.length]
    if (data === null) {
      // The first open: the mark, a spinner with the time so far, and what happens next.
      const secs = Math.max(0, Math.round((Date.now() - loadStarted) / 1000))
      return (
        <Box flexDirection="column" alignItems="center" paddingY={2} gap={1}>
          {wordmark('loading')}
          {message === ''
            ? <Text><Text color="claude">{spin}</Text> Reading your history <Text dimColor>({secs}s)</Text></Text>
            : <Text>{message}</Text>}
          <Text dimColor>The free checks come first.</Text>
        </Box>
      )
    }

    const width = Math.max(30, (e.props as { bodyColumns?: number }).bodyColumns ?? 60)
    // A pane left on the old Health tab opens on Status.
    const stored = (await read($, tab)) as string
    const active = stored === 'health' ? 'status' : stored
    const opened = (await read($, open)) as string[]
    const looking = (await read($, preview)) as PanePreview | null
    const cardHidden = (await read($, readsCardHidden)) as boolean
    // Model reads wait for a yes given after a preview (DECISIONS.md D72); the free checks run regardless.
    const readsOff = data.spend !== undefined && !data.spend.enabled
    const picks = (await read($, picked)) as string[]
    const seen = (await read($, since)) as string
    const now = new Date()
    const failing = data.health.filter((h) => h.state === 'retrying' || h.state === 'held')
    const updated = (await read($, loadedAt)) as string
    const refreshing = (await read($, busy)) as boolean
    // Read so the clock's tick redraws the age of the data.
    await read($, ticked)
    const mins = updated === '' ? 0 : Math.max(0, Math.round((now.getTime() - Date.parse(updated)) / 60_000))

    const isOpen = (key: string): boolean => opened.includes(key)
    const caret = (key: string): string => (isOpen(key) ? '▾' : '▸')
    const title = (d: string): string => { const w = words(d); return w.charAt(0).toUpperCase() + w.slice(1) }
    const day = shortDay
    const flat = (s: string): string => s.replace(/\s+/g, ' ').trim()
    const field = (label: string, value: string) => (
      <Text><Text weight="bold">{label}: </Text>{value}</Text>
    )
    // Anything someone typed or will send, drawn as a prompt: the prompt box's border colour as a bar, then italic text.
    // Wrapped here so the bar starts every line; `room` is the columns left after the indents around it.
    const prompt = (text: string, room: number) => (
      <Box flexDirection="column" marginY={1}>
        {wrapLines(text, Math.max(16, room - 2)).map((l) => (
          <Text><Text color="promptBorder">▎ </Text><Text italic mono color="suggestion">{l}</Text></Text>
        ))}
      </Box>
    )
    // The model reads' progress: a card above the findings until the first model finding, then a line in the header.
    const progress = data.progress
    const reading = readingNow(data)
    const target = progress?.target ?? data.total
    const behind = (data.spend?.enabled ?? true) && data.read < target
    const modelFound = data.sessions.some((x) => x.judged.length > 0)
    const bar = (cells: number) => barRuns(data.read, target, cells, tick, reading).map((r) => (
      <Text {...(r.tone === 'done' ? { color: 'claude' } : r.tone === 'glint' ? { color: 'text', weight: 'bold' as const } : { color: 'subtle' })}>{r.text}</Text>
    ))
    const limitReached = data.spend?.today !== undefined && data.spend.today.tokens >= data.spend.today.limit
    const readsLine = reading
      ? `Reading now, ${progress?.seconds !== undefined ? aboutTime(progress.seconds) : 'measuring the pace'}.`
      : data.read === 0 ? 'Begins when this turn ends.'
        : limitReached ? "Today's limit is reached; it continues tomorrow."
          : 'Continues in the background when a turn ends.'
    const readsCard = () => (
      <Box flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1}>
        <Box flexDirection="row" gap={2}>
          <Text weight="bold">Model reads</Text>
          <Text>{bar(Math.max(10, Math.min(32, width - 34)))}</Text>
          <Text dimColor>{data.read} of {target}</Text>
        </Box>
        <Text>{reading && <Text color="claude">{spin} </Text>}<Text dimColor>{readsLine}</Text></Text>
        {progress?.finishOn !== undefined && data.spend?.today !== undefined && (
          <Text dimColor>At {human(data.spend.today.limit)} tokens a day, the rest finish {finishDay(progress.finishOn, now)}.</Text>
        )}
      </Box>
    )
    const showCard = behind && !modelFound && !readsOff
    // While reads are off: what they would do, and a way to see exactly what they would send.
    const consentCard = () => (
      <Box flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1}>
        <Text weight="bold">Model reads are off</Text>
        <Text dimColor>The free checks see structure only. Misread intent, broken rules and false claims are found only by the model reads. They send redacted session text to Claude Haiku on your own Claude Code account, and only after you say yes.</Text>
        <Box flexDirection="row" gap={1} marginTop={1}>
          {primary('reads-turn-on-card', 'Turn on…', () => turnOnFromCard($))}
          {secondary('see-preview', 'See what would be sent', () => showPreview($))}
          {secondary('reads-not-now', 'Not now', () => update($, readsCardHidden, () => true))}
        </Box>
      </Box>
    )
    // The exact text the first read would send, in sections; a long one shows its start and says how much more.
    const PREVIEW_LINES = 300
    // Sessions listed before "… N more" when a read holds many.
    const SESSIONS_SHOWN = 5
    const previewView = (p: PanePreview) => {
      const sections = p.first.flatMap((pk, n) => {
        const [head, ...rest] = pk.text.split(/\n(?==== SESSION )/)
        return [
          ...(n === 0 ? [{ key: 'instructions', title: 'The instructions vibesenpai gives the model', text: head ?? '', session: false }] : []),
          ...rest.map((t, i) => {
            const s = pk.sessions[i]
            const title = s === undefined ? 'A session' : `Session ${s.sessionId.slice(0, 8)}: ${s.turns} turn${s.turns === 1 ? '' : 's'}, ${s.chars.toLocaleString('en-US')} characters`
            return { key: `${n}:${i}`, title, text: t, session: true }
          }),
        ]
      })
      if (p.terms !== undefined) {
        sections.push({ key: 'second', title: 'What the second step adds', text: "The model's own notes on the first step, not the session again.\nUp to 8 lines of your CLAUDE.md, rules and memory.\nYour earlier prompts in the session, 300 characters each.", session: false })
      }
      // A bold label column, so the facts scan down the left edge; an optional dim note under the value.
      const labelRow = (label: string, value: string, note?: string) => (
        <Box flexDirection="row">
          <Box width={12} flexShrink={0}><Text weight="bold">{label}</Text></Box>
          <Box flexDirection="column" flexShrink={1}>
            <Text {...(label === 'Costs' ? {} : { dimColor: true })}>{value}</Text>
            {note !== undefined && <Text dimColor>{note}</Text>}
          </Box>
        </Box>
      )
      const total = p.first.reduce((x, pk) => x + pk.tokens, 0)
      const sessions = p.first.reduce((x, pk) => x + pk.sessions.length, 0)
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" justifyContent="space-between">
            <Text weight="bold">{p.sent !== undefined ? `What was sent on ${day(p.sent.at)} at ${clock(p.sent.at)}` : 'What the first model read would send'}</Text>
            {tertiary('close-preview', 'Close', () => update($, preview, () => null))}
          </Box>
          {p.sent !== undefined && (p.sent.reason !== undefined
            ? <Text>Not shown: {p.sent.reason}.</Text>
            : <Text {...(p.sent.matched ? { color: 'success' } : {})}>{p.sent.matched ? 'Exactly what was sent: rebuilt from your transcript, it matches the record of the call.' : (p.sent.note ?? 'This differs from what was sent.')}</Text>)}
          {p.terms !== undefined && (
            <Box flexDirection="column">
              {labelRow('To', p.terms.to)}
              {labelRow('First read', p.first.length === 0 ? 'nothing is waiting to be read right now' : `${sessions} session${sessions === 1 ? '' : 's'}, about ${total.toLocaleString('en-US')} tokens`)}
              {p.then.sessions > sessions && labelRow('Then', `${p.then.sessions - sessions} more session${p.then.sessions - sessions === 1 ? '' : 's'} waiting, about ${human(p.then.tokens)} tokens`)}
              {labelRow('Costs', p.terms.costs, p.terms.costsNote)}
            </Box>
          )}
          {p.terms !== undefined && (
            <Box flexDirection="column">
              <Text dimColor>{p.terms.redaction}</Text>
              <Text>{p.terms.lasts}</Text>
            </Box>
          )}
          <Box flexDirection="column">
            {(() => {
              const section = (x: (typeof sections)[number], indent: number) => {
                const k = `preview:${x.key}`
                const lines = x.text.split('\n')
                return (
                  <Box key={k} flexDirection="column" paddingLeft={indent}>
                    <Button key={k} plain label={`${caret(k)} ${x.title}`} onPress={() => toggle($, k)}>
                      <Text>{caret(k)} {x.title}</Text>
                    </Button>
                    {isOpen(k) && (
                      <Box flexDirection="column" paddingLeft={4}>
                        {lines.slice(0, PREVIEW_LINES).map((l) => <Text dimColor>{l.trim() === '' ? ' ' : clip(l, width - 6 - indent)}</Text>)}
                        {lines.length > PREVIEW_LINES && <Text dimColor>{lines.length - PREVIEW_LINES} more lines not shown.</Text>}
                      </Box>
                    )}
                  </Box>
                )
              }
              // Many sessions fold into one row that opens to the first few, so a long first read stays short.
              const sessionRows = sections.filter((x) => x.session)
              const group = 'preview:sessions'
              const all = isOpen(`${group}:all`)
              const groupTitle = `The ${sessionRows.length} sessions ${p.sent !== undefined ? 'in this call' : 'it reads first'}`
              const grouped = sessionRows.length > 1 && (
                <Box key={group} flexDirection="column">
                  <Button key={group} plain label={`${caret(group)} ${groupTitle}`} onPress={() => toggle($, group)}>
                    <Text>{caret(group)} {groupTitle}</Text>
                  </Button>
                  {isOpen(group) && (all ? sessionRows : sessionRows.slice(0, SESSIONS_SHOWN)).map((x) => section(x, 4))}
                  {isOpen(group) && !all && sessionRows.length > SESSIONS_SHOWN && (
                    <Box paddingLeft={4}>{tertiary(`${group}:all`, `… ${sessionRows.length - SESSIONS_SHOWN} more`, () => toggle($, `${group}:all`))}</Box>
                  )}
                </Box>
              )
              return [
                ...sections.filter((x) => x.key === 'instructions').map((x) => section(x, 0)),
                ...(sessionRows.length === 1 ? sessionRows.map((x) => section(x, 0)) : [grouped]),
                ...sections.filter((x) => x.key === 'second').map((x) => section(x, 0)),
              ]
            })()}
          </Box>
          {p.terms !== undefined && (
            <Box flexDirection="row" gap={1}>
              {primary('reads-turn-on', 'Turn on', () => turnReadsOn($))}
              {secondary('reads-not-now-preview', 'Not now', async () => { await update($, preview, () => null); await update($, readsCardHidden, () => true) })}
            </Box>
          )}
        </Box>
      )
    }

    // Actions are solid. Primary, in the accent colour, is the one action to take, at most one per section;
    // secondary, neutral, is every other action. A dim link only opens or shows something.
    const primary = (key: string, label: string, onPress: () => void, hotkey?: string) => (
      <Button key={key} plain label={label} {...(hotkey !== undefined ? { hotkey } : {})} onPress={onPress}>
        <Text backgroundColor="claude" color="inverseText" weight="bold"> {label} </Text>
      </Button>
    )
    const secondary = (key: string, label: string, onPress: () => void) => (
      <Button key={key} plain label={label} onPress={onPress}>
        <Text backgroundColor="subtle" color="text"> {label} </Text>
      </Button>
    )
    const tertiary = (key: string, label: string, onPress: () => void) => (
      <Button key={key} plain label={label} onPress={onPress}><Text dimColor underline>{label}</Text></Button>
    )
    // A label column, so a wrapped value keeps its indent.
    const labelled = (label: string, color: string | undefined, body: unknown) => (
      <Box flexDirection="row">
        <Box width={6} flexShrink={0}><Text weight="bold" {...(color !== undefined ? { color } : {})}>{label}</Text></Box>
        <Box flexDirection="column" flexShrink={1}>{body as never}</Box>
      </Box>
    )

    const answers = (await read($, answered)) as Record<string, Answer>
    const answerOf = (i: Item): Answer | undefined => (i.dismissId === undefined ? undefined : answers[i.dismissId] ?? data.labels?.[i.dismissId])
    // A finding's own fix first (D67); its dimension's is the fallback.
    const ownFix = (i: Item) => (i.dismissId !== undefined ? data.fixes?.find((f) => f.findingIds?.includes(i.dismissId as string)) : undefined)
    const kindFix = (i: Item) => data.fixes?.find((f) => f.dimension === i.dimension && f.findingIds === undefined)
    // A finding's own fix first (D67) when it is this project's; else its kind's fix, which fits anywhere;
    // else the own fix, from another project or printed only, saying which.
    const fixFor = (i: Item) => {
      const own = ownFix(i)
      return own !== undefined && own.refusal === undefined && own.elsewhere === undefined ? own : kindFix(i) ?? own
    }
    // What an answer did, in place, with Undo. A finding marked a mistake keeps its fix.
    const answerResult = (i: Item, a: Answer) => {
      const fix = fixFor(i)
      return (
        <Box flexDirection="column">
          <Text color="success">✓ {SAID[a]}</Text>
          {a === 'mistake' && fix !== undefined && <Box marginTop={1}>{fixSection(fix, `${i.key}:`, FINDING_DEPTH)}</Box>}
          <Box marginTop={1}>
            {secondary(`undo:${i.key}`, 'Undo', () => undo($, i, a))}
          </Box>
        </Box>
      )
    }

    const shown = (await read($, excerpts)) as Record<string, { around: number; excerpt?: PaneExcerpt }>
    // Markdown marks read as noise in a pane.
    const plain = (t: string): string => flat(t.replace(/\*\*|__|`/g, '').replace(/^#+\s*/gm, ''))
    const toolCount = (m: PaneExcerptEntry): string => {
      if (m.tools.length === 0) return ''
      const failed = m.tools.filter((t) => t.endsWith(' · failed')).length
      return `${m.tools.length} tool call${m.tools.length === 1 ? '' : 's'}${failed > 0 ? `, ${failed} failed` : ''}`
    }
    // Who, when and ▶ in fixed columns; the pane wraps or cuts the text, never us.
    const turnLine = (m: PaneExcerptEntry, k: string, full: boolean) => {
      const mine = m.role === 'developer'
      const text = plain(m.text)
      const body = full ? clip(text, m.cited ? 480 : 200) : text
      const content = mine
        ? <Text italic mono color="suggestion" wrap={full ? 'wrap' : 'truncate-end'}>{full ? body : `▎ ${body}`}</Text>
        : <Text wrap={full ? 'wrap' : 'truncate-end'}>{body}</Text>
      const tools = toolCount(m)
      return (
        <Box key={k} flexDirection="row">
          <Box width={2} flexShrink={0}><Text color="claude">{m.cited ? '▶' : ' '}</Text></Box>
          <Box width={6} flexShrink={0}><Text weight="bold">{mine ? 'You' : 'Agent'}</Text></Box>
          <Box width={9} flexShrink={0}><Text dimColor>{m.at !== undefined ? clock(m.at) : ''}</Text></Box>
          {full
            ? (
              <Box flexDirection="column" flexShrink={1}>
                {text !== '' && content}
                {tools !== '' && <Text dimColor>{tools}</Text>}
              </Box>
            )
            : (
              <Box flexDirection="row" flexShrink={1}>
                <Box flexShrink={1}>{text !== '' ? content : <Text dimColor>{tools}</Text>}</Box>
                {text !== '' && tools !== '' && <Box flexShrink={0}><Text dimColor> ({tools})</Text></Box>}
              </Box>
            )}
        </Box>
      )
    }
    // Collapsed: each cited message and its neighbours, a line each. Expanded: the whole excerpt.
    const conversation = (i: Item, x: { around: number; excerpt: PaneExcerpt & { kept: true } }) => {
      const key = `conv:${i.key}`
      const full = isOpen(key)
      const parts = full ? x.excerpt.parts : x.excerpt.parts.map((part) => part.filter((_, n) => part.slice(Math.max(0, n - 1), n + 2).some((m) => m.cited)))
      return (
        <Box flexDirection="column" gap={full ? 1 : 0}>
          {parts.map((part, p) => (
            <Box key={`part:${i.key}:${p}`} flexDirection="column" gap={full ? 1 : 0}>
              {p > 0 && <Text dimColor>  ···</Text>}
              {part.map((m, n) => turnLine(m, `msg:${i.key}:${p}:${n}`, full))}
            </Box>
          ))}
          <Box flexDirection="row" gap={2} marginTop={full ? 0 : 1}>
            {full && (x.excerpt.moreBefore || x.excerpt.moreAfter) && (
              tertiary(`more:${i.key}`, 'More around this', () => fetchExcerpt($, i, x.around + AROUND))
            )}
            <Button key={key} plain label={full ? 'Hide conversation' : 'Show conversation'} onPress={() => toggle($, key)}>
              <Text dimColor underline>{full ? 'Hide conversation' : 'Show conversation ▸'}</Text>
            </Button>
          </Box>
        </Box>
      )
    }
    // Until the conversation is read, and once the harness has deleted it: the words we keep.
    const kept = (i: Item) => (
      <Box flexDirection="column" gap={1}>
        {!headline(i).asked && i.asked !== undefined && flat(i.asked) !== flat(i.quote ?? '') && (
          <Box flexDirection="column"><Text weight="bold">You asked:</Text>{prompt(clip(i.asked, width * 3), width - 10)}</Box>
        )}
        {headline(i).asked && i.quote !== undefined && (
          <Box flexDirection="column">
            <Text weight="bold">{i.quoteBy === 'agent' ? 'The agent said:' : 'Quoted:'}</Text>
            <Text>“{clip(i.quote, width * 3)}”</Text>
          </Box>
        )}
        {shown[i.key]?.excerpt?.kept === false && <Text dimColor>Claude Code no longer keeps this session's transcript.</Text>}
      </Box>
    )

    const detail = (i: Item) => {
      const x = shown[i.key]
      return (
      <Box flexDirection="column" paddingLeft={2} marginTop={1} gap={1}>
        {x?.excerpt?.kept === true ? conversation(i, { around: x.around, excerpt: x.excerpt }) : kept(i)}
        {i.rows.length > 0 && <Box flexDirection="column">{i.rows.slice(0, 4).map((r) => field(r.ts !== undefined ? clock(r.ts) : `Turn ${r.turn}`, `${r.what}${r.detail === '' ? '' : `: ${clip(r.detail, width - 24)}`}`))}</Box>}
        {i.established !== undefined && field('Established', clip(i.established, width * 2))}
        {i.why !== undefined && field('Why', i.why)}
        {i.reasons.length > 0 && field('Reasons', i.reasons.join(', '))}
        {i.method === 'rule' && i.written > 0 && field('Cost', `${human(i.written)}+ tokens written and discarded`)}
        {i.dismissId !== undefined && (answerOf(i) !== undefined
          ? answerResult(i, answerOf(i) as Answer)
          : (
            // No answer means the finding stands, so its fix shows. "Not the agent's fault" only when the quote is the developer's.
            <Box flexDirection="column" gap={1}>
              {fixFor(i) !== undefined && fixSection(fixFor(i)!, `${i.key}:`, FINDING_DEPTH)}
              <Box flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
                {secondary(`wrong:${i.key}`, 'Finding is wrong', () => labelAs($, i, 'wrong'))}
                {i.quote !== undefined && i.quoteBy === 'developer' && (
                  secondary(`suggestion:${i.key}`, "Not the agent's fault", () => labelAs($, i, 'suggestion'))
                )}
                <Box marginLeft={2}>
                  {secondary(`dismiss:${i.key}`, 'Hide', () => dismiss($, i))}
                </Box>
              </Box>
            </Box>
          ))}
      </Box>
      )
    }

    // A time the developer can place, where the transcript gives one; else the turn numbers.
    const where = (i: Item, withSession: boolean): string =>
      `${when(i.turnAt ?? i.at, now)}${withSession ? `, session ${i.sessionId.slice(0, 8)}` : ''}, ${i.turnAt !== undefined ? clock(i.turnAt) : `turn${i.turns.length === 1 ? '' : 's'} ${i.turns.slice(0, 3).join(', ')}`}`
    // The row's headline is the developer's own words: their quote, else the prompt the turn answered.
    // The agent's words are never drawn as a prompt.
    const headline = (i: Item): { text: string; mine: boolean; asked: boolean } =>
      i.quote !== undefined && i.quoteBy === 'developer' ? { text: i.quote, mine: true, asked: false }
        : i.asked !== undefined ? { text: i.asked, mine: true, asked: true }
          : { text: i.quote ?? i.subject ?? '', mine: false, asked: false }
    const said = (i: Item): string => { const h = headline(i); return h.mine || i.quote !== undefined ? `“${clip(h.text, width - 8)}”` : clip(h.text, width - 6) }

    const row = (i: Item, prefix: string, isNew: boolean) => {
      const key = `item:${prefix}:${i.key}`
      const label = answerOf(i)
      return (
        <Box key={`${prefix}:${i.key}`} flexDirection="column" marginTop={1}>
          <Button key={key} plain label={`${caret(key)} ${said(i)}`} onPress={() => openItem($, key, i)}>
            <Text>{caret(key)} {headline(i).mine ? <Text italic mono color="suggestion">{said(i)}</Text> : said(i)}</Text>
          </Button>
          <Text>
            {'  '}
            {isNew && <Text color="claude">{title(i.dimension)}: </Text>}
            {i.secondaryDimensions !== undefined && <Text color="claude">also {i.secondaryDimensions.map(words).join(', ')}: </Text>}
            <Text dimColor>{where(i, !isNew)}</Text>
            {label !== undefined && <Text color="success">. {label === 'mistake' ? 'You said: real mistake' : label === 'hidden' ? 'Hidden' : `Hidden: ${label === 'wrong' ? 'wrong finding' : "not the agent's fault"}`}</Text>}
          </Text>
          {isOpen(key) && detail(i)}
        </Box>
      )
    }

    const draftedIds = (await read($, drafted)) as string[]
    const outcome = (await read($, applied)) as Record<string, string>
    // A message, or the request itself to copy by hand: its first line said, the rest drawn as a prompt.
    const sayLines = (k: string, room: number) => {
      const m = outcome[k]
      if (m === undefined || m === '') return null
      const [first, ...rest] = m.split('\n')
      // Line by line, so the request keeps its line breaks when copied.
      const bars = rest.flatMap((l) => (l.trim() === '' ? [''] : wrapLines(l, Math.max(16, room - 2))))
      return (
        <Box flexDirection="column">
          <Text color="suggestion">{first}</Text>
          {bars.map((l) => <Text><Text color="promptBorder">▎ </Text><Text italic mono color="suggestion">{l}</Text></Text>)}
        </Box>
      )
    }
    const outcomeLine = (f: PaneFixState) => sayLines(f.fixId, width - 10)
    // Once pressed, a fix folds to one line saying how far it got: drafted, requested, applied.
    const fixDone = (f: PaneFixState): string | undefined =>
      f.applied !== undefined && f.inEffect !== false ? `Fix applied ${day(f.applied.at)}`
        : f.applied !== undefined ? `Fix requested ${day(f.applied.at)}. Not in effect yet: rules load in a new session, or after /compact.`
          : draftedIds.includes(f.fixId) ? 'Fix drafted in your prompt box. Press Enter to apply it.'
            : undefined
    // `scope` keeps keys unique when a finding repeats its dimension's fix.
    // `depth`: columns it sits deeper than a kind's own fix, so the rule wraps before Claude Code wraps it again.
    // A finding's details sit two paddings (4 columns) deeper than its kind's fix.
    const FINDING_DEPTH = 4
    const fixSection = (f: PaneFixState, scope = '', depth = 0) => {
      const done = fixDone(f)
      if (done !== undefined) {
        return (
          <Box flexDirection="column">
            <Text color="success">✓ {done}</Text>
            {f.applied === undefined && loadsLater(f) && <Text dimColor>{LOADS}</Text>}
            {/* Requested but never loaded may have been declined, so it can be asked for again. */}
            {f.applied !== undefined && f.inEffect === false && (
              secondary(`apply:${scope}${f.fixId}`, 'Apply again', () => apply($, [f]))
            )}
          </Box>
        )
      }
      return labelled('Fix', 'suggestion', [
        <Text dimColor>{fixKind(f)}</Text>,
        prompt(fixWords(f), width - 10 - depth),
        ...(f.refusal !== undefined
          ? [<Text dimColor>{f.refusal}</Text>]
          : [
            <Text dimColor>{fixWhere(f)}</Text>,
            ...(f.elsewhere !== undefined ? [<Text dimColor>Built from a session in {f.elsewhere}. Apply adds it to this project.</Text>] : []),
            <Box marginTop={1}>{primary(`apply:${scope}${f.fixId}`, 'Apply', () => apply($, [f]))}</Box>,
            outcomeLine(f),
          ]),
      ])
    }

    const findingsTab = () => {
      const v = view(data, seen === '' ? undefined : seen)
      return (
        <Box flexDirection="column" gap={1}>
          {showCard && readsCard()}
          {readsOff && !cardHidden && consentCard()}
          {v.newItems.length > 0 && (
            <Box flexDirection="column">
              <Text weight="bold">New since you last looked</Text>
              {v.newItems.map((i) => row(i, 'new', true))}
            </Box>
          )}
          {v.blocks.length === 0 && <Text dimColor>Nothing flagged in {data.read} sessions read.</Text>}
          {v.blocks.length > 0 && <Text weight="bold">What went wrong, by kind</Text>}
          {v.blocks.map((b) => {
            // The first block starts open; every block, the first included, toggles.
            const first = b === v.blocks[0]
            const key = first ? `closed:${b.dimension}` : `block:${b.dimension}`
            const shown = first ? !isOpen(key) : isOpen(key)
            const list = `list:${b.dimension}`
            const all = isOpen(`all:${b.dimension}`)
            const items = all ? b.items : b.items.slice(0, BLOCK_SHOWN + 1)
            return (
              <Box key={`block:${b.dimension}`} flexDirection="column" marginTop={1}>
                <Box flexDirection="row">
                  <Button key={`block:${b.dimension}`} plain label={`${shown ? '▾' : '▸'} ${title(b.dimension)}`} onPress={() => toggle($, key)}>
                    <Text weight="bold" color="claude">{shown ? '▾' : '▸'} {title(b.dimension)}</Text>
                  </Button>
                  {info(dimensionDocs(b.dimension), `block:${b.dimension}`)}
                </Box>
                <Text dimColor>  {timesIn(blockCount(b), b.sessions)}</Text>
                {shown && (
                  <Box flexDirection="column" paddingLeft={2} marginTop={1}>
                    <Button key={list} plain label={`${caret(list)} ${b.items.length} finding${b.items.length === 1 ? '' : 's'}`} onPress={() => toggle($, list)}>
                      <Text dimColor>{caret(list)} {b.items.length} finding{b.items.length === 1 ? '' : 's'}</Text>
                    </Button>
                    {isOpen(list) && <Box flexDirection="column" paddingLeft={2}>{items.map((i) => row(i, b.dimension, false))}</Box>}
                    {isOpen(list) && !all && b.items.length > items.length && (
                      <Button key={`all:${b.dimension}`} plain label={`    … ${b.items.length - items.length} more`} onPress={() => toggle($, `all:${b.dimension}`)} />
                    )}
                  </Box>
                )}
                {shown && b.fix !== undefined && (
                  <Box paddingLeft={2} marginTop={1}>{fixSection(b.fix)}</Box>
                )}
              </Box>
            )
          })}
          {v.cache.count > 0 && (
            <Box flexDirection="column" marginTop={1}>
              <Box flexDirection="row">
                <Button key="block:cache" plain label={`${caret('block:cache')} Cache rebuilds`} onPress={() => toggle($, 'block:cache')}>
                  <Text weight="bold" color="claude">{caret('block:cache')} Cache rebuilds</Text>
                </Button>
                {info(dimensionDocs('cache_rebuilds'), 'cache')}
              </Box>
              <Text dimColor>  {v.cache.count} time{v.cache.count === 1 ? '' : 's'}, {human(v.cache.tokens)} tokens written again</Text>
              {isOpen('block:cache') && v.cache.largest.map((r) => (
                <Text dimColor>    Turn {r.seq} in session {r.sessionId.slice(0, 8)}{r.gapMinutes !== undefined ? `, ${Math.round(r.gapMinutes)} min after the previous request` : ''}: {r.tokens.toLocaleString('en-US')} tokens written</Text>
              ))}
            </Box>
          )}
          <Box flexDirection="row" gap={1} marginTop={1}>
            {secondary('report', 'Open full report', async () => { await $.process.run(cli($, ['report', '--html', '--open']), { env: ENV, timeoutMs: 120_000 }) })}
            {v.blocks.length > 0 && <Box marginLeft={2}>{secondary('hide-all', 'Hide all', () => hideAll($))}</Box>}
          </Box>
          {active === 'findings' && sayLines(BULK, width)}
        </Box>
      )
    }

    const fixesTab = () => {
      const f = fixesView(data)
      const chosen = f.waiting.filter((x) => picks.includes(x.fixId))
      return (
        <Box flexDirection="column" gap={1}>
          {f.waiting.length > 0 && <Text weight="bold">Waiting</Text>}
          {f.waiting.length === 0 &&<Text dimColor>Every fix on offer is applied in this project.</Text>}
          {f.waiting.map((x) => {
            const isPicked = picks.includes(x.fixId)
            const status = [fixWhere(x), ...(x.applied !== undefined && x.inEffect === false ? [`Requested ${day(x.applied.at)}, in effect from your next session.`] : [])].join('. ')
            return (
              <Box key={`waiting:${x.fixId}`} flexDirection="row" paddingLeft={2}>
                <Button key={`pick:${x.fixId}`} plain label={`${isPicked ? '[x]' : '[ ]'} ${x.text}`} onPress={() => update($, picked, (p) => (isPicked ? p.filter((k) => k !== x.fixId) : [...p, x.fixId]))}>
                  <Text {...(isPicked ? { color: 'claude' } : {})}>{isPicked ? '[x]' : '[ ]'} </Text>
                </Button>
                <Box flexDirection="column" flexShrink={1}>
                  <Box flexDirection="row">
                    <Box flexShrink={0} flexDirection="row"><Text weight="bold">{title(x.dimension)}</Text>{info(dimensionDocs(x.dimension), `waiting:${x.fixId}`)}</Box>
                    <Box flexShrink={1}><Text dimColor>: {x.findingIds !== undefined ? `${fixOrigin(x).replace(/^For [^,]*, |\.$/g, '')}, ` : ''}{fixKind(x).replace(/:$/, '')}</Text></Box>
                  </Box>
                  {prompt(clip(fixQuote(x), (width - 10) * 2), width - 8)}
                  <Text dimColor>{status}</Text>
                  {x.applied === undefined && draftedIds.includes(x.fixId) && <Text color="success">✓ Drafted in your prompt box. Press Enter to apply it.</Text>}
                  {x.applied === undefined && draftedIds.includes(x.fixId) && loadsLater(x) && <Text dimColor>{LOADS}</Text>}
                  {outcomeLine(x)}
                </Box>
              </Box>
            )
          })}
          {f.waiting.length > 0 && (chosen.length === 0
            ? <Text dimColor>  Select fixes, then apply them as one request.</Text>
            : <Box paddingLeft={2}>{primary('apply-picked', chosen.length === 1 ? 'Apply' : `Apply ${chosen.length}`, () => apply($, chosen), 'a')}</Box>)}

          <Text weight="bold">Applied</Text>
          {f.applied.length === 0 && <Text dimColor>None yet. A fix counts as applied once its request is seen in a session.</Text>}
          {f.applied.map((x) => (
            <Box key={`applied:${x.fixId}`} flexDirection="column" paddingLeft={2}>
              <Box flexDirection="row"><Text weight="bold">{title(x.dimension)}</Text>{info(dimensionDocs(x.dimension), `applied:${x.fixId}`)}</Box>
              {prompt(clip(fixQuote(x), (width - 10) * 2), width - 8)}
              <Text><Text color="success">Applied {day(x.applied?.at ?? '')}{x.target === 'project-hooks' ? ' (a hook)' : ''}.</Text><Text dimColor>{outcomeText(x) !== '' ? ` ${outcomeText(x)}` : ''}</Text></Text>
            </Box>
          ))}
          <Box>{docsLink('fixes', 'How fixes and Apply work', docs('start/fixes'))}</Box>
        </Box>
      )
    }

    // The plan's usage windows exist only on a subscription; that is how the pane tells.
    const subscribed = (active === 'status' || active === 'sent') &&await $.session.usage().then((u) => u.rateLimits.length > 0).catch(() => false)
    const statusTab = () => {
      const job = (name: string) => data.health.find((h) => h.job === name)
      const state = (name: string): string => { const h = job(name); return h === undefined ? 'not run yet' : `${h.state}${h.reason !== undefined ? ` (${h.reason})` : ''}` }
      const line = (label: string | [string, string], ...values: string[]) => (
        <Box flexDirection="row">
          <Box width={16} flexShrink={0}>{typeof label === 'string' ? <Text dimColor>{label}</Text> : <Box flexDirection="row"><Text dimColor>{label[0]}</Text>{info(label[1], `status:${label[0]}`)}</Box>}</Box>
          <Box flexDirection="column" flexShrink={1}>{values.map((v) => <Text>{v}</Text>)}</Box>
        </Box>
      )
      const sp = data.spend
      const today = sp?.today
      return (
        <Box flexDirection="column" gap={1}>
          {line('History pass', state('standing'))}
          {line('Judge', state('judge'), `${data.read} of ${data.total} sessions read`)}
          {today !== undefined && line(['Today', docs('start/sends-and-costs')], `${human(today.tokens)} of ${human(today.limit)} tokens${today.tokens >= today.limit ? '. The limit is reached; reads continue tomorrow.' : ''}`)}
          {sp?.allTime !== undefined && sp.allTime.calls > 0 && line('Spent', spendText(sp.allTime), ...(sp.allTime.usdMicros !== undefined ? [costNote(subscribed ? 'subscription' : sp.billing)] : []))}
          {sp !== undefined && sp.older > 0 && line('Older', `${sp.older} past session${sp.older === 1 ? '' : 's'} not read`)}
          {sp !== undefined && sp.enabled && line(['Model reads', docs('commands/judge')], 'On, until /vibesenpai:judge off.')}
          {sp !== undefined && !sp.enabled && (
            <Box flexDirection="row">
              <Box width={16} flexShrink={0} flexDirection="row"><Text dimColor>Model reads</Text>{info(docs('start/sends-and-costs'), 'status:Model reads')}</Box>
              <Text>Off until you say yes.</Text>
              <Box marginLeft={2}>{secondary('see-preview-status', 'Turn on…', () => turnOnFromCard($))}</Box>
            </Box>
          )}
          <Box flexDirection="row">
            <Box width={16} flexShrink={0}><Text dimColor>Dismissed</Text></Box>
            <Text>{data.dismissed ?? 0} finding{data.dismissed === 1 ? '' : 's'}</Text>
            {(data.dismissed ?? 0) > 0 && <Box marginLeft={2}>{secondary('restore-all', 'Restore all', () => restoreAll($))}</Box>}
          </Box>
          {sayLines(BULK, width)}
        </Box>
      )
    }

    // Every model call, a page at a time: a record, never the text; View rebuilds a step 1 call (D73).
    const page = (await read($, sentPage)) as PaneSentPage | null
    const sentTab = () => {
      if (page === null) return <Text dimColor>Loading…</Text>
      if (page.total === 0) return <Text>Nothing has been sent.{data.spend?.enabled === true ? '' : ' Model reads are off until you say yes.'}</Text>
      const money = (m: number | undefined) => (m === undefined ? '' : m < 1000 ? '<$0.001' : `$${(m / 1_000_000).toFixed(3)}`)
      // Fixed columns, so the table lines up however many rows there are.
      const cell = (w: number, text: string, right = false, dim = false) => (
        <Box width={w} flexShrink={0} {...(right ? { justifyContent: 'flex-end' as const } : {})}><Text {...(dim ? { dimColor: true } : {})}>{text}</Text></Box>
      )
      const last = Math.min(page.offset + page.rows.length, page.total)
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row"><Text>Every model call, newest first. View shows the exact text a step 1 call sent.</Text>{info(docs('start/sends-and-costs'), 'sent:about')}</Box>
          <Box flexDirection="column">
            <Box flexDirection="row" gap={1}>
              {cell(16, 'When', false, true)}{cell(5, 'Step', false, true)}{cell(9, 'Sessions', true, true)}{cell(10, 'Tokens in', true, true)}{cell(8, 'Cost', true, true)}
            </Box>
            {page.rows.map((x) => (
              <Box key={`sent-row:${x.id}`} flexDirection="row" gap={1}>
                {cell(16, `${day(x.at)} ${clock(x.at)}`)}
                {cell(5, x.stage === 'extract' ? '1' : '2')}
                {cell(9, x.stage === 'extract' ? String(x.sessions) : '', true)}
                {cell(10, (x.tokensIn ?? 0).toLocaleString('en-US'), true)}
                {cell(8, money(x.usdMicros), true)}
                {x.stage === 'extract' && <Box marginLeft={2}>{tertiary(`sent:${x.id}`, 'View', () => viewSent($, x.id))}</Box>}
              </Box>
            ))}
          </Box>
          <Box flexDirection="row" gap={2}>
            <Text dimColor>{page.offset + 1}–{last} of {page.total.toLocaleString('en-US')}</Text>
            {page.offset > 0 && secondary('sent-newer', 'Newer', () => loadSent($, Math.max(0, page.offset - SENT_PAGE)))}
            {last < page.total && secondary('sent-older', 'Older', () => loadSent($, page.offset + SENT_PAGE))}
          </Box>
          <Text dimColor>{costNote(subscribed ? 'subscription' : data.spend?.billing)}</Text>
        </Box>
      )
    }

    // What Claude was given here, and what it never sees: facts from structure and file locations (D71).
    const rulesTab = () => {
      const r = data.rules
      if (r === undefined) return <Text dimColor>The rules show after the next history pass.</Text>
      const v = rulesView(r)
      // A file's current text, read live; each line clipped to the pane.
      const body = (k: string, f: { lines?: string[]; total?: number }) => isOpen(k) && f.lines !== undefined && (
        <Box flexDirection="column" paddingLeft={4}>
          {f.lines.map((l) => <Text dimColor>{l.trim() === '' ? ' ' : clip(l, width - 6)}</Text>)}
          {(f.total ?? 0) > f.lines.length && <Text dimColor>… {(f.total ?? 0) - f.lines.length} more lines</Text>}
        </Box>
      )
      const fileRow = (f: PaneRuleFile, group: string) => {
        const k = `rule:${group}:${f.path}`
        return (
          <Box key={k} flexDirection="column">
            <Button key={k} plain label={`${caret(k)} ${f.display}`} onPress={() => toggle($, k)}>
              <Text>{caret(k)} {clip(f.display, Math.max(12, width - 34))}  <Text dimColor>{ruleMeta(f)}</Text></Text>
            </Button>
            {body(k, f)}
          </Box>
        )
      }
      const memoryRow = (m: PaneMemory, group: string) => {
        const k = `rule:${group}:${m.path}`
        const label = m.scope === 'parent' ? `${m.folder} memory: ${memoryName(m)}` : memoryName(m)
        return (
          <Box key={k} flexDirection="column">
            <Button key={k} plain label={`${caret(k)} ${label}`} onPress={() => toggle($, k)}>
              <Text>{caret(k)} {clip(label, width - 4)}{m.type === 'feedback' ? <Text dimColor>  rule</Text> : null}</Text>
            </Button>
            {m.description !== undefined && <Box paddingLeft={4}><Text italic>{clip(m.description, (width - 6) * 2)}</Text></Box>}
            {body(k, m)}
          </Box>
        )
      }
      // A group: the first three start open, the later ones start closed; every one toggles.
      const group = (key: string, heading: string, note: string, startOpen: boolean, rows: unknown[]) => {
        if (rows.length === 0) return null
        const k = startOpen ? `closed:rules:${key}` : `rules:${key}`
        const shown = startOpen ? !isOpen(k) : isOpen(k)
        return (
          <Box key={`rules:${key}`} flexDirection="column" marginTop={1}>
            <Button key={k} plain label={`${shown ? '▾' : '▸'} ${heading} (${rows.length})`} onPress={() => toggle($, k)}>
              <Text weight="bold" color="claude">{shown ? '▾' : '▸'} {heading} ({rows.length})</Text>
            </Button>
            <Text dimColor>  {note}</Text>
            {shown && <Box flexDirection="column" paddingLeft={2} marginTop={1}>{rows as never}</Box>}
          </Box>
        )
      }
      const checkRow = (c: (typeof v.checks)[number], i: number) => c.kind === 'duplicate'
        ? (
          <Box key={`check:${i}`} flexDirection="column">
            <Text>The same line is in {c.files.join(' and ')}:</Text>
            <Box paddingLeft={2}><Text italic>“{clip(c.line, (width - 6) * 2)}”</Text></Box>
          </Box>
        )
        : <Text key={`check:${i}`}>{c.file} links to {c.target}, which does not exist.</Text>
      return (
        <Box flexDirection="column">
          <Box flexDirection="row">
            <Text weight="bold">Rules</Text>
            {info(docs('start/rules'), 'rules')}
          </Box>
          <Text dimColor>What Claude was given in this project, and what it never sees.</Text>
          {r.loaded.length === 0 && r.memory.length === 0 && <Box marginTop={1}><Text dimColor>No instruction files were recorded in this project's sessions.</Text></Box>}
          {group('every', 'Every session', 'Loaded when a session starts.', true, v.every.map((f) => fileRow(f, 'every')))}
          {group('sometimes', 'Sometimes', 'Loaded when Claude works in that folder or on matching files.', false, v.sometimes.map((f) => fileRow(f, 'sometimes')))}
          {group('elsewhere', 'Written, but not loaded here', 'Memory of a parent folder. Claude Code loads memory only for the folder a session starts in.', true, v.elsewhere.map((m) => memoryRow(m, 'elsewhere')))}
          {group('on-demand', 'Loaded only when Claude opens them', "This project's memory files. Only the MEMORY.md index loads by itself.", false, v.onDemand.map((m) => memoryRow(m, 'on-demand')))}
          {group('checks', 'Worth a look', 'Facts about the files themselves.', true, v.checks.map(checkRow))}
          <Box marginTop={1}>{docsLink('rules', 'How Claude Code loads rules', docs('start/rules'))}</Box>
        </Box>
      )
    }

    // The mark: cells on a terminal, the SVG where a surface draws one; nothing where neither exists.
    // The mark as a picture where the terminal draws one, the SVG on the desktop, else the wordmark alone.
    const canDraw = (await read($, pictures)) as boolean
    // Where Claude Code cannot draw the picture after all, the alt keeps its 10x5 cells, so the header holds its shape.
    const MARK_ALT = Array.from({ length: 5 }, () => ' '.repeat(10)).join('\n')
    const mark = () => {
      if (e.surface === 'terminal' && canDraw && 'Image' in els) { const { Image } = els; return <Image source={{ png: MARK_PNG }} columns={10} rows={5} alt={MARK_ALT} /> }
      if (e.surface !== 'terminal' && 'Svg' in els) { const { Svg } = els; return <Svg source={MARK_SVG} alt="vibesenpai" width={40} height={40} /> }
      return null
    }

    const strip = tabStrip(active, width)
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={2} alignItems="center">
          {mark()}
          <Box flexDirection="column" flexGrow={1}>
            <Box flexDirection="row" justifyContent="space-between" gap={2}>
              {wordmark('header')}
              {behind && !showCard
                ? <Text>{reading && <Text color="claude">{spin} </Text>}{bar(12)}<Text dimColor> {data.read}/{target}</Text></Text>
                : <Text dimColor>{data.read}/{data.total} sessions read</Text>}
            </Box>
            <Box flexDirection="row" justifyContent="space-between" gap={2}>
              <Box flexShrink={1}><Text dimColor>Discover how your agents failed you.</Text></Box>
              {/* Refresh sits on the time it updates, the way a feed's timestamp does. */}
              <Box flexDirection="row" flexShrink={0} gap={1}>
                <Text dimColor>{refreshing ? 'refreshing…' : `updated ${mins === 0 ? 'just now' : `${mins}m ago`}`}</Text>
                <Button key="refresh-top" plain label="↻ Refresh" hotkey="r" onPress={() => refresh($)}><Text color="suggestion">↻</Text></Button>
              </Box>
            </Box>
          </Box>
        </Box>
        {failing.length > 0 && (
          <Box flexDirection="column">
            {failing.map((h) => <Text>{h.job === 'judge' ? 'The judge' : 'The history pass'} is {h.state}: {h.reason ?? 'reason unknown'}</Text>)}
          </Box>
        )}

        <Box flexDirection="column">
          <Text color="claude">{strip.top}</Text>
          <Box flexDirection="row">
            {strip.cells.map((c) => (
              <Button key={`tab:${c.key}`} plain label={c.text.trim()} onPress={async () => { await update($, preview, () => null); await update($, tab, () => c.key); if (c.key === 'sent') await loadSent($, 0) }}>
                <Text {...(c.active ? { color: 'claude', weight: 'bold' as const } : { dimColor: true })}>{c.text}</Text>
              </Button>
            ))}
          </Box>
          <Text color="claude">{strip.bottom}</Text>
        </Box>

        {message !== '' && <Text color="suggestion">{message === RECORDING ? `${spin} ` : ''}{message}</Text>}

        {looking !== null ? previewView(looking) : active === 'fixes' ? fixesTab() : active === 'status' ? statusTab() : active === 'sent' ? sentTab() : active === 'rules' ? rulesTab() : findingsTab()}

        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>{'─'.repeat(width)}</Text>
          <Box flexDirection="row" gap={1}>
            <Text dimColor>⇥ to move, ⏎ to press.</Text>
            {docsLink('pane', 'Guide to this pane', docs('start/pane'))}
          </Box>
        </Box>
      </Box>
    )
  })
}
