import { expect, test } from 'claude-code/testing'
import type { AgentInfo, AgentStatus } from 'claude-code'

import {
  AIM_INSTRUCTIONS,
  ASKED_DESCRIPTION,
  CONSENT_MIN_VERSION,
  DEFAULT_SETTINGS,
  INSTRUCTIONS_DESCRIPTION,
  MAX_INSTRUCTIONS,
  MAX_NAMED,
  MAX_SUBAGENT_ASKS,
  MIN_VERSION,
  NOW_CONSENT,
  NOTES_ARE_SPENT,
  NO_PROJECT,
  RESUME_PROMPT,
  STALE_NOTE,
  SUBAGENTS_MIN_VERSION,
  SUBAGENT_ROOM,
  TOOL_DESCRIPTION,
  ageOf,
  aloneNudgeText,
  aloneStoredText,
  askedText,
  asksSubagents,
  changedText,
  cleanInstructions,
  compactLine,
  drawnRequestOf,
  endedIn,
  errorToast,
  folderKey,
  folderOf,
  foldersFor,
  gaugeOf,
  greetingText,
  healthText,
  helpText,
  holdsIn,
  installOf,
  instructionsFor,
  isAutoUpdated,
  isCancelled,
  isCommandDraft,
  isDue,
  isFilledLine,
  isGone,
  isSamePlace,
  isNoteBeside,
  isNoticeDue,
  isNowTurn,
  isNudgeGone,
  isOffered,
  isOlder,
  isOwnPrompt,
  isRenewal,
  isStronger,
  isToHandOver,
  isUnfinished,
  levelOf,
  nextPlaceOf,
  notAskedText,
  notDueText,
  notSavedText,
  nowNeedsText,
  nowText,
  nudgeText,
  offGreeting,
  offReport,
  offeredText,
  paneArgs,
  paneOpenedText,
  panePlaceOf,
  paneRequestOf,
  paneRowsOf,
  projectOf,
  readyHint,
  readyText,
  refusalOf,
  renewedText,
  reportText,
  requestOf,
  resetLabel,
  scopeIn,
  runningOf,
  runningText,
  scopeOptionsOf,
  scrollTargetOf,
  settingsOf,
  settingsText,
  standingOf,
  statusText,
  stoppedOf,
  storedOf,
  storedText,
  subagentLimitOf,
  subagentNudgeText,
  subagentThresholdOf,
  subagentsLine,
  suggestionsFor,
  takesConsent,
  taskOf,
  thresholdsOf,
  toastText,
  tokensText,
  unfinishedOf,
  unpreparedText,
  updateCommand,
  updatesText,
  withNotesSpent,
} from '../hooks/logic'
import type { Change, Layer, Report, Settings, Task } from '../hooks/logic'

/** The auto-compaction point of a 1M window, and of a 200k window. */
const LARGE = 967_000
const SMALL = 167_000

const percent = (value: number) => ({ unit: 'percent', value }) as const
const tokens = (value: number) => ({ unit: 'tokens', value }) as const
const withSettings = (change: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...change })

test('the settings default to 80% and 88%, a reserve of 30 000 tokens, attended', () => {
  expect(settingsOf(undefined)).toEqual({
    warn: percent(80),
    stop: percent(88),
    reserveTokens: 30_000,
    isContinuing: true,
    isUnattended: false,
    isForSubagents: true,
  })
  expect(settingsText(DEFAULT_SETTINGS)).toBe(
    'warn 80%, stop 88%, reserve 30k, continue on, unattended off, subagents on',
  )
})

test('the store keeps only what the person changed, and a broken value is left out', () => {
  expect(settingsOf({ stop: tokens(300_000), isUnattended: true })).toEqual({
    warn: percent(80),
    stop: tokens(300_000),
    reserveTokens: 30_000,
    isContinuing: true,
    isUnattended: true,
    isForSubagents: true,
  })
  expect(
    storedOf({
      warn: percent(250),
      stop: { unit: 'tokens', value: 0 },
      reserveTokens: -5,
      isContinuing: 'on',
      isUnattended: 'yes',
      isForSubagents: 0,
      other: 1,
    }),
  ).toEqual({})
  expect(storedOf('not an object')).toEqual({})
  expect(storedOf({ reserveTokens: 0 })).toEqual({ reserveTokens: 0 })
  expect(storedOf({ isForSubagents: false })).toEqual({ isForSubagents: false })
})

test('the command reads a setting and its value', () => {
  const machine = { kind: 'set', scope: 'machine' } as const

  expect(requestOf('')).toEqual({ kind: 'report' })
  expect(requestOf('  reset ')).toEqual({ kind: 'reset', scope: 'machine' })
  expect(requestOf('stop 300k')).toEqual({
    ...machine,
    change: { stop: tokens(300_000) },
    said: 'Set stop to 300k.',
  })
  expect(requestOf('WARN 75%')).toEqual({
    ...machine,
    change: { warn: percent(75) },
    said: 'Set warn to 75%.',
  })
  expect(requestOf('stop 1.2M')).toEqual({
    ...machine,
    change: { stop: tokens(1_200_000) },
    said: 'Set stop to 1.2M.',
  })
  expect(requestOf('reserve 20k')).toEqual({
    ...machine,
    change: { reserveTokens: 20_000 },
    said: 'Set reserve to 20k.',
  })
  expect(requestOf('reserve 0')).toEqual({
    ...machine,
    change: { reserveTokens: 0 },
    said: 'Set reserve to 0.',
  })
  expect(requestOf('unattended on')).toEqual({
    ...machine,
    change: { isUnattended: true },
    said: 'Set unattended to on.',
  })
  expect(requestOf('subagents off')).toEqual({
    ...machine,
    change: { isForSubagents: false },
    said: 'Set subagents to off.',
  })
})

test('project before a setting changes it for the project only', () => {
  expect(requestOf('project stop 300k')).toEqual({
    kind: 'set',
    scope: 'project',
    change: { stop: tokens(300_000) },
    said: 'Set stop to 300k for this project.',
  })
  expect(requestOf(' Project  UNATTENDED on ')).toEqual({
    kind: 'set',
    scope: 'project',
    change: { isUnattended: true },
    said: 'Set unattended to on for this project.',
  })
  expect(requestOf('project reset')).toEqual({ kind: 'reset', scope: 'project' })

  // Alone, with a bad value, or with too many words, it is refused with a reason.
  expect(requestOf('project')).toEqual({
    kind: 'refuse',
    why: 'Give project a setting and its value, or reset.',
  })
  expect(requestOf('project stop 80')).toEqual({
    kind: 'refuse',
    why: 'Give stop a percentage such as 80%, or a token count such as 250k.',
  })
  expect(requestOf('project stop 300k now')).toEqual({
    kind: 'refuse',
    why: 'Give one setting and one value.',
  })
  expect(requestOf('project colour blue')).toEqual({ kind: 'refuse', why: 'There is no setting "colour".' })
})

test('help, --help, -h and ? ask for the help list, also after project', () => {
  for (const args of ['help', '--help', '-h', '?', ' HELP ', 'project help', 'project -h', 'help stop']) {
    expect(requestOf(args)).toEqual({ kind: 'help' })
  }

  // A word that only looks like one is no request for help.
  expect(requestOf('helpme')).toEqual({ kind: 'refuse', why: 'There is no setting "helpme".' })
  expect(requestOf('stop help')).toEqual({
    kind: 'refuse',
    why: 'Give stop a percentage such as 80%, or a token count such as 250k.',
  })
})

test('settings opens the pane, with the project chosen after project, and takes no value', () => {
  expect(requestOf('settings')).toEqual({ kind: 'settings', scope: 'machine' })
  expect(requestOf(' Project SETTINGS ')).toEqual({ kind: 'settings', scope: 'project' })
  expect(requestOf('settings stop')).toEqual({
    kind: 'refuse',
    why: 'Run /compact-warning settings alone, or after project: settings takes no value.',
  })
})

test('the pane shows each setting with its value, its default and what it is', () => {
  const shown = withSettings({ stop: percent(65), isUnattended: true })

  // For the machine: no word about the project.
  expect(paneRowsOf(shown, undefined)).toEqual([
    { name: 'warn', value: '80%', choices: undefined, note: 'default 80% · first nudge' },
    { name: 'stop', value: '65%', choices: undefined, note: 'default 88% · second nudge' },
    { name: 'reserve', value: '30k', choices: undefined, note: 'default 30k · room for the hand-over' },
    { name: 'continue', value: 'on', choices: ['on', 'off'], note: 'default on · go on after /compact' },
    { name: 'unattended', value: 'on', choices: ['on', 'off'], note: 'default off · compact without asking' },
    { name: 'subagents', value: 'on', choices: ['on', 'off'], note: 'default on · ask subagents too' },
  ])
  // For the project: whether it sets each value itself.
  expect(paneRowsOf(shown, { stop: percent(65) }).map(row => row.note)).toEqual([
    'default 80% · not set here · first nudge',
    'default 88% · set here · second nudge',
    'default 30k · not set here · room for the hand-over',
    'default on · not set here · go on after /compact',
    'default off · not set here · compact without asking',
    'default on · not set here · ask subagents too',
  ])
})

test('a note stands beside its field where every note of the scope fits on one line', () => {
  const machine = paneRowsOf(DEFAULT_SETTINGS, undefined)
  const project = paneRowsOf(DEFAULT_SETTINGS, {})

  // The field's 22 cells, the gap's 2, and the longest note: 36 for the machine, 51 for the project.
  expect([isNoteBeside(59, machine), isNoteBeside(60, machine)]).toEqual([false, true])
  expect([isNoteBeside(74, project), isNoteBeside(75, project)]).toEqual([false, true])
  // So in an 80-column terminal, whose inline body has 78, both scopes take one row a setting.
  expect([isNoteBeside(78, machine), isNoteBeside(78, project)]).toEqual([true, true])
  // A dock of 57 columns puts the notes under their fields.
  expect(isNoteBeside(57, machine)).toBe(false)
})

test("the pane's words go through the command's parser, and its texts say where a change goes", () => {
  expect(paneArgs('machine', 'stop 300k')).toBe('stop 300k')
  expect(paneArgs('project', 'stop 300k')).toBe('project stop 300k')
  expect(requestOf(paneArgs('project', 'reset'))).toEqual({ kind: 'reset', scope: 'project' })

  expect(scopeOptionsOf(true)).toEqual([
    { value: 'machine', label: 'this machine' },
    { value: 'project', label: 'this project' },
  ])
  expect(scopeOptionsOf(false)).toEqual([{ value: 'machine', label: 'this machine' }])
  expect(resetLabel('machine')).toBe('Back to the defaults')
  expect(resetLabel('project')).toBe("Remove this project's settings")
  expect(paneOpenedText(true)).toBe('The settings pane is open. Escape closes it.')
  expect(paneOpenedText(false, 'no-surface: nothing is attached')).toBe(
    'The settings pane could not open: no-surface: nothing is attached. To change a setting with a command: /compact-warning help',
  )
})

test('the help list shows each setting with its value now and its default, and the commands', () => {
  const commands = [
    '| Command | What it does |',
    '| --- | --- |',
    '| `/compact-warning` | the report |',
    '| `/compact-warning now` | get a /compact line now, without waiting for a nudge |',
    '| `/compact-warning settings` | change the settings in a pane |',
    "| `/compact-warning reset` | put this machine's settings back to the defaults |",
    "| `/compact-warning project reset` | remove this project's settings |",
    '| `/compact-warning help` | the help list |',
  ]

  expect(helpText(DEFAULT_SETTINGS)).toBe(
    [
      'Usage: `/compact-warning [project] <setting> <value>`',
      'For every session on this machine: `/compact-warning stop 300k`',
      'For this project only: `/compact-warning project stop 300k`',
      '',
      '| Setting | Now | Default | What it does |',
      '| --- | --- | --- | --- |',
      '| warn | 80% | 80% | first nudge: a percentage of the limit, or a token count |',
      '| stop | 88% | 88% | second nudge, in the same two forms |',
      '| reserve | 30k | 30k | room kept for the hand-over on a small window |',
      '| continue | on | on | on: Claude goes on after the /compact of a nudge |',
      '| unattended | off | off | on: compact without asking |',
      '| subagents | on | on | off: leave subagents alone |',
      '',
      ...commands,
    ].join('\n'),
  )

  const changed = withSettings({
    warn: tokens(250_000),
    stop: percent(65),
    reserveTokens: 0,
    isUnattended: true,
    isForSubagents: false,
  })

  expect(helpText(changed).split('\n').slice(4)).toEqual([
    '| Setting | Now | Default | What it does |',
    '| --- | --- | --- | --- |',
    '| warn | 250k | 80% | first nudge: a percentage of the limit, or a token count |',
    '| stop | 65% | 88% | second nudge, in the same two forms |',
    '| reserve | 0 | 30k | room kept for the hand-over on a small window |',
    '| continue | on | on | on: Claude goes on after the /compact of a nudge |',
    '| unattended | on | off | on: compact without asking |',
    '| subagents | off | on | off: leave subagents alone |',
    '',
    ...commands,
  ])
})

const CHANGED = withSettings({ stop: percent(65), isUnattended: true })

test('the first word after the command gets a row for each word that can stand there', () => {
  expect(suggestionsFor('/compact-warning ', 's', CHANGED)).toEqual([
    { text: 'stop ', description: 'second nudge · now 65%' },
    { text: 'subagents ', description: 'ask subagents too · now on' },
    { text: 'settings', description: 'change the settings in a pane' },
  ])
  expect(suggestionsFor('/compact-warning ', 'r', CHANGED)).toEqual([
    { text: 'reserve ', description: 'room for the hand-over · now 30k' },
    { text: 'reset', description: "put this machine's settings back to the defaults" },
  ])
  // Any case and any spacing before the word.
  expect(suggestionsFor('  /Compact-Warning   ', 'N', CHANGED)).toEqual([
    { text: 'now', description: 'get a /compact line now, without waiting for a nudge' },
  ])
  expect(suggestionsFor('/compact-warning ', 'h', CHANGED)).toEqual([
    { text: 'help', description: 'the help list' },
  ])
  expect(suggestionsFor('/compact-warning ', 'p', CHANGED)).toEqual([
    { text: 'project ', description: 'change a setting for this project only' },
  ])
  expect(suggestionsFor('/compact-warning ', 'w', CHANGED)).toEqual([
    { text: 'warn ', description: 'first nudge · now 80%' },
  ])
  expect(suggestionsFor('/compact-warning ', 'unattended', CHANGED)).toEqual([
    { text: 'unattended ', description: 'compact without asking · now on' },
  ])
  expect(suggestionsFor('/compact-warning ', 'x', CHANGED)).toEqual([])
})

test('after project come the settings, reset and settings, and on and off after a setting that takes only those', () => {
  expect(suggestionsFor('/compact-warning project ', 're', CHANGED)).toEqual([
    { text: 'reserve ', description: 'room for the hand-over · now 30k' },
    { text: 'reset', description: "remove this project's settings" },
  ])
  expect(suggestionsFor('/compact-warning project ', 'se', CHANGED)).toEqual([
    { text: 'settings', description: 'change the settings in a pane' },
  ])
  // `now` and `help` do not go with project.
  expect(suggestionsFor('/compact-warning project ', 'n', CHANGED)).toEqual([])
  expect(suggestionsFor('/compact-warning project ', 'h', CHANGED)).toEqual([])

  expect(suggestionsFor('/compact-warning unattended ', 'o', CHANGED)).toEqual([
    { text: 'on', description: 'unattended on · now' },
    { text: 'off', description: 'unattended off' },
  ])
  expect(suggestionsFor('/compact-warning project subagents ', 'of', DEFAULT_SETTINGS)).toEqual([
    { text: 'off', description: 'subagents off' },
  ])
  expect(suggestionsFor('/compact-warning subagents ', 'o', DEFAULT_SETTINGS)).toEqual([
    { text: 'on', description: 'subagents on · now' },
    { text: 'off', description: 'subagents off' },
  ])
})

test('anywhere else after the command the typeahead gets no rows', () => {
  // A value typed freely, even one that starts as on and off do; a word past the value; a word past now.
  expect(suggestionsFor('/compact-warning stop ', '3', CHANGED)).toEqual([])
  expect(suggestionsFor('/compact-warning reserve ', 'o', CHANGED)).toEqual([])
  expect(suggestionsFor('/compact-warning unattended on ', 'o', CHANGED)).toEqual([])
  expect(suggestionsFor('/compact-warning now ', 'o', CHANGED)).toEqual([])
})

test('extra spaces between the words change nothing', () => {
  expect(suggestionsFor('/compact-warning   project \t unattended  ', 'of', CHANGED)).toEqual([
    { text: 'off', description: 'unattended off' },
  ])
  expect(suggestionsFor('/compact-warning  project  ', 'se', CHANGED)).toEqual([
    { text: 'settings', description: 'change the settings in a pane' },
  ])
})

test('every row the typeahead offers, in every place, makes a command the parser takes', () => {
  // Every row of the typeahead after `before`, for every letter a word can start with.
  const rowsAt = (before: string): string[] =>
    'abcdefghijklmnopqrstuvwxyz'
      .split('')
      .flatMap(letter => suggestionsFor(`/compact-warning ${before}`, letter, DEFAULT_SETTINGS))
      .map(row => row.text.trim())
  // A setting typed freely gets a value it takes; no row offers one.
  const FREE_VALUES: Readonly<Record<string, string>> = { warn: '80%', stop: '88%', reserve: '30k' }
  // The commands the rows after `prefix` make: a setting's row with each value row that follows it.
  const commandsAfter = (prefix: string): string[] =>
    rowsAt(prefix).flatMap(word => {
      // `project` starts a place of its own, which the second list covers.
      const values = word === 'project' ? [] : rowsAt(`${prefix}${word} `)
      const free = FREE_VALUES[word]

      if (values.length > 0) {
        return values.map(value => `${prefix}${word} ${value}`)
      }

      return free === undefined ? [`${prefix}${word}`] : [`${prefix}${word} ${free}`]
    })

  const first = commandsAfter('')
  const afterProject = commandsAfter('project ')
  expect(first.sort()).toEqual([
    'continue off',
    'continue on',
    'help',
    'now',
    'project',
    'reserve 30k',
    'reset',
    'settings',
    'stop 88%',
    'subagents off',
    'subagents on',
    'unattended off',
    'unattended on',
    'warn 80%',
  ])
  expect(afterProject.sort()).toEqual([
    'project continue off',
    'project continue on',
    'project reserve 30k',
    'project reset',
    'project settings',
    'project stop 88%',
    'project subagents off',
    'project subagents on',
    'project unattended off',
    'project unattended on',
    'project warn 80%',
  ])

  // `project` alone needs a following word, which the rows after it give.
  const complete = [...first.filter(command => command !== 'project'), ...afterProject]
  expect(complete.filter(command => requestOf(command).kind === 'refuse')).toEqual([])
})

test("the pane's change goes where the pane drew it, or is refused", () => {
  const app = panePlaceOf('project', '/work/app')
  const machine = panePlaceOf('machine', '/work/app')

  expect(app).toEqual({ scope: 'project', project: '/work/app' })
  expect(machine).toEqual({ scope: 'machine', project: null })
  expect(isSamePlace(app, { scope: 'project', project: '/work/app' })).toBe(true)
  expect(isSamePlace(app, { scope: 'project', project: '/work/other' })).toBe(false)
  expect(isSamePlace(machine, { scope: 'project', project: null })).toBe(false)

  // The project the pane drew is still the session's: the change goes to it.
  expect(drawnRequestOf(app, '/work/app', 'stop 300k')).toEqual({
    kind: 'set',
    scope: 'project',
    change: { stop: tokens(300_000) },
    said: 'Set stop to 300k for this project.',
  })
  // Another folder, or none: refused, and the pane draws where the session is.
  expect(drawnRequestOf(app, '/work/other', 'reset')).toEqual({
    kind: 'refuse',
    why: 'The session is in another folder now, so nothing changed.',
  })
  expect(drawnRequestOf(app, undefined, 'warn 70%')).toEqual({
    kind: 'refuse',
    why: 'This session has no project folder now, so nothing changed.',
  })
  expect(nextPlaceOf(app, '/work/other')).toEqual({ scope: 'project', project: '/work/other' })
  expect(nextPlaceOf(app, undefined)).toEqual({ scope: 'machine', project: null })
  expect(nextPlaceOf(app, '/work/app')).toEqual(app)
  // A machine change goes to the machine wherever the session is.
  expect(drawnRequestOf(machine, '/work/other', 'stop 300k')).toEqual({
    kind: 'set',
    scope: 'machine',
    change: { stop: tokens(300_000) },
    said: 'Set stop to 300k.',
  })
  expect(nextPlaceOf(machine, '/work/other')).toEqual(machine)
})

test('the scroll after a change targets the row that made it, by its key', () => {
  expect(scrollTargetOf('stop')).toEqual({ in: 'compact-warning-settings', to: { key: 'row-stop' } })
  expect(scrollTargetOf('buttons')).toEqual({ in: 'compact-warning-settings', to: { key: 'row-buttons' } })
  expect(notSavedText('the disk is full')).toBe('Could not save the change: the disk is full')
})

test("the pane's words give a change or a refusal, never another request", () => {
  expect(paneRequestOf('project', 'stop 300k')).toEqual({
    kind: 'set',
    scope: 'project',
    change: { stop: tokens(300_000) },
    said: 'Set stop to 300k for this project.',
  })
  expect(paneRequestOf('machine', 'reset')).toEqual({ kind: 'reset', scope: 'machine' })
  expect(paneRequestOf('machine', 'stop lots')).toEqual({
    kind: 'refuse',
    why: 'Give stop a percentage such as 80%, or a token count such as 250k.',
  })
  // Words that are no change, which the pane never sends, are refused as such.
  expect(paneRequestOf('machine', 'now')).toEqual({ kind: 'refuse', why: '"now" is not a change to a setting.' })
  expect(scopeIn('project', true)).toBe('project')
  expect(scopeIn('project', false)).toBe('machine')
  expect(scopeIn('machine', true)).toBe('machine')
})

test('only a draft that starts with the command and a space is the typeahead business of the mod', () => {
  expect(isCommandDraft('/compact-warning ')).toBe(true)
  expect(isCommandDraft('  /COMPACT-WARNING\tstop 3')).toBe(true)
  expect(isCommandDraft('/compact-warning')).toBe(false)
  expect(isCommandDraft('/compact-warnings ')).toBe(false)
  expect(isCommandDraft('/compact ')).toBe(false)
  expect(isCommandDraft('please /compact-warning ')).toBe(false)
  expect(isCommandDraft('')).toBe(false)
})

test('now asks for a compaction at once, alone, and never for a project', () => {
  expect(requestOf('now')).toEqual({ kind: 'now' })
  expect(requestOf('  NOW ')).toEqual({ kind: 'now' })
  expect(requestOf('now please')).toEqual({
    kind: 'refuse',
    why: 'Run /compact-warning now alone: now takes no value.',
  })
  expect(requestOf('now 5 6')).toEqual({
    kind: 'refuse',
    why: 'Run /compact-warning now alone: now takes no value.',
  })
  expect(requestOf('project now')).toEqual({
    kind: 'refuse',
    why: 'Run /compact-warning now without project: now is not a setting.',
  })
  expect(requestOf('project now 5')).toEqual({
    kind: 'refuse',
    why: 'Run /compact-warning now without project: now is not a setting.',
  })
})

test('now can ask Claude from Claude Code 2.1.333 on, with consent', () => {
  expect(CONSENT_MIN_VERSION).toBe('2.1.333')
  expect(takesConsent('2.1.325')).toBe(false)
  expect(takesConsent('2.1.332')).toBe(false)
  expect(takesConsent('2.1.333')).toBe(true)
  expect(takesConsent('2.1.337')).toBe(true)
  expect(takesConsent('2.2.0')).toBe(true)
  // A version that cannot be read holds nothing back.
  expect(takesConsent(undefined)).toBe(true)
  expect(takesConsent('nightly')).toBe(true)
  expect(NOW_CONSENT).toBe('Typed /compact-warning now')
})

test('the mod tells its own prompts from the others', () => {
  expect(isOwnPrompt({ kind: 'plugin', name: 'compact-warning' }, 'compact-warning')).toBe(true)
  expect(isOwnPrompt({ kind: 'plugin', name: 'compact-warning', asUser: true }, 'compact-warning')).toBe(true)
  expect(isOwnPrompt({ kind: 'plugin', name: 'other-mod' }, 'compact-warning')).toBe(false)
  expect(isOwnPrompt({ kind: 'composer' }, 'compact-warning')).toBe(false)
})

test('the prompt of now asks for the state and a proposal, and for new instructions over old ones', () => {
  const fresh =
    "[compact-warning] The user ran /compact-warning now: they want to compact this conversation now. The context is at 12% of the point where auto-compaction fires (116k of 967k tokens). Start no new piece of work. Write the session's state where the project keeps it (a status document, a commit). If the project has no such place, create none: let your instructions say what state the summary must keep. Then call the tool mcp__compact-warning__propose_compact with the instructions for the summary, and end your turn. Load the tool with ToolSearch if its schema is not loaded."

  expect(nowText(gaugeOf(116_040, LARGE), false)).toBe(fresh)
  expect(nowText(null, false)).toBe(
    fresh.replace(' The context is at 12% of the point where auto-compaction fires (116k of 967k tokens).', ''),
  )
  expect(nowText(gaugeOf(116_040, LARGE), true)).toBe(
    `${fresh} A proposal from earlier is stored, and the conversation has moved on since: write new instructions for the state as it is now.`,
  )
  // The nudge asks for the same hand-over, from the same words.
  expect(nudgeText('stop', gaugeOf(900, 1000), false)).toContain(
    "At the breakpoint, write the session's state where the project keeps it",
  )
})

test('now tells the person what comes next', () => {
  expect(askedText(false)).toBe(
    'Asked Claude to write down its state and propose a compaction. When its turn ends, the /compact line comes into the prompt box.',
  )
  expect(askedText(true)).toBe(
    'Asked Claude to write down its state and propose a compaction. When its turn ends, the mod compacts the conversation, and Claude goes on.',
  )
  expect(notAskedText('a Stop stands')).toBe(
    'Could not ask Claude for a proposal. Ask Claude yourself to propose a compaction. Claude Code said: a Stop stands',
  )
  expect(nowNeedsText('2.1.332')).toBe(
    'Asking Claude for a proposal needs Claude Code 2.1.333 or later, and this is 2.1.332. Ask Claude yourself to propose a compaction.',
  )
  expect(offeredText(true)).toBe(
    'Ready to compact: the /compact line is in the prompt box. Press Enter to run it.',
  )
  expect(offeredText(false)).toBe(
    'Ready to compact. Type /compact and press Enter: the saved instructions are used.',
  )
})

test('a project is the session root, and a worktree that Claude Code made counts as its repository', () => {
  expect(projectOf('/Users/sam/repos/app')).toBe('/Users/sam/repos/app')
  expect(projectOf('/Users/sam/repos/app/.claude/worktrees/fix-login')).toBe('/Users/sam/repos/app')
  expect(projectOf('C:\\Users\\sam\\app\\.claude\\worktrees\\fix-login')).toBe('C:\\Users\\sam\\app')
  // A nested name, and a worktree made inside a worktree, cut at the first such segment.
  expect(projectOf('/work/app/.claude/worktrees/team/fix')).toBe('/work/app')
  expect(projectOf('/work/app/.claude/worktrees/a/.claude/worktrees/b')).toBe('/work/app')
  // Another folder under .claude is an ordinary folder.
  expect(projectOf('/work/app/.claude/rules')).toBe('/work/app/.claude/rules')
  expect(projectOf('')).toBeUndefined()
})

test("a folder's settings hold in that folder and in every folder inside it", () => {
  expect(folderKey('/work/app')).toBe('settings:/work/app')
  expect(folderOf('settings:/work/app')).toBe('/work/app')
  // The machine's key and the mod's other keys name no folder.
  expect(folderOf('settings')).toBeUndefined()
  expect(folderOf('settings:')).toBeUndefined()
  expect(folderOf('toldAboutUpdates')).toBeUndefined()

  expect(holdsIn('/work/app', '/work/app')).toBe(true)
  expect(holdsIn('/work/app', '/work/app/src')).toBe(true)
  // Whole segments only: a sibling with the same start is another folder.
  expect(holdsIn('/work/app', '/work/app2')).toBe(false)
  expect(holdsIn('/work/app/src', '/work/app')).toBe(false)
  expect(holdsIn('/', '/work/app')).toBe(true)
  expect(holdsIn('C:\\work', 'C:\\work\\app')).toBe(true)
  expect(holdsIn('C:\\work', 'C:\\work2')).toBe(false)

  const keys = [
    'settings',
    'toldAboutUpdates',
    'settings:/work/app/src',
    folderKey('/work/app'),
    folderKey('/work/app2'),
    folderKey('/work'),
    folderKey('/'),
  ]
  expect(foldersFor(keys, '/work/app')).toEqual(['/', '/work', '/work/app'])
  expect(foldersFor(keys, '/work/app/src/lib')).toEqual(['/', '/work', '/work/app', '/work/app/src'])
  expect(foldersFor(keys, '/home/sam')).toEqual(['/'])
  expect(foldersFor([folderKey('C:\\work'), folderKey('C:\\work2')], 'C:\\work\\app')).toEqual(['C:\\work'])
})

test('the nearest folder wins, setting by setting, over the machine and the defaults', () => {
  const layers: Layer[] = [
    { folder: '/work', stored: { stop: tokens(400_000), reserveTokens: 0 } },
    { folder: '/work/app', stored: { stop: tokens(300_000) } },
  ]

  expect(settingsOf({ stop: tokens(500_000), isUnattended: true }, layers)).toEqual({
    warn: percent(80),
    stop: tokens(300_000),
    reserveTokens: 0,
    isContinuing: true,
    isUnattended: true,
    isForSubagents: true,
  })
  expect(settingsOf(undefined, [])).toEqual(DEFAULT_SETTINGS)
})

test('after a change the command says where it holds', () => {
  const project = '/work/app'
  const own: Layer = { folder: project, stored: { stop: tokens(300_000) } }
  const around: Layer = { folder: '/work', stored: { stop: tokens(400_000), isUnattended: true } }
  const change = (args: string): Change => requestOf(args) as Change

  expect(changedText(change('project stop 300k'), project, [])).toBe('Set stop to 300k for this project.')
  expect(changedText(change('stop 65%'), project, [])).toBe('Set stop to 65%.')
  // A folder that sets the same setting wins over the machine's; the innermost one is named.
  expect(changedText(change('stop 65%'), project, [around, own])).toBe(
    'Set stop to 65%. It does not hold here: stop 300k is set for this project.',
  )
  expect(changedText(change('unattended off'), project, [around, own])).toBe(
    'Set unattended to off. It does not hold here: unattended on is set for /work.',
  )
  expect(changedText(change('warn 70%'), project, [around, own])).toBe('Set warn to 70%.')

  expect(changedText(change('reset'), project, [])).toBe('Put the settings back to their defaults.')
  expect(changedText(change('reset'), project, [around, own])).toBe(
    'Put the settings back to their defaults. This project keeps its own.',
  )
  expect(changedText(change('reset'), project, [around])).toBe(
    'Put the settings back to their defaults. /work keeps its own.',
  )

  expect(changedText(change('project reset'), project, [around, own])).toBe("Removed this project's settings.")
  expect(changedText(change('project reset'), project, [around])).toBe(
    'This project has no settings of its own.',
  )
  expect(NO_PROJECT).toBe('This session has no project folder, so it has no settings of its own.')
})

test('the command refuses what it cannot read, and says why', () => {
  // A bare small number could be a percentage or a token count.
  expect(requestOf('stop 80')).toEqual({
    kind: 'refuse',
    why: 'Give stop a percentage such as 80%, or a token count such as 250k.',
  })
  expect(requestOf('warn 0%').kind).toBe('refuse')
  expect(requestOf('stop').kind).toBe('refuse')
  expect(requestOf('reserve lots')).toEqual({
    kind: 'refuse',
    why: 'Give reserve a token count such as 30k, or 0 for none.',
  })
  expect(requestOf('unattended maybe')).toEqual({
    kind: 'refuse',
    why: 'Give unattended the value on or off.',
  })
  expect(requestOf('subagents never')).toEqual({
    kind: 'refuse',
    why: 'Give subagents the value on or off.',
  })
  expect(requestOf('stop 300k now')).toEqual({ kind: 'refuse', why: 'Give one setting and one value.' })
  expect(requestOf('colour blue')).toEqual({ kind: 'refuse', why: 'There is no setting "colour".' })
  // The name of a setting in the store is not the word the person types.
  expect(requestOf('reserveTokens 30k')).toEqual({ kind: 'refuse', why: 'There is no setting "reservetokens".' })
})

test('the subagent part needs a newer Claude Code than the rest, and says so', () => {
  expect(SUBAGENTS_MIN_VERSION).toBe('2.1.326')
  expect(asksSubagents(DEFAULT_SETTINGS, '2.1.325')).toBe(false)
  expect(asksSubagents(DEFAULT_SETTINGS, '2.1.326')).toBe(true)
  // A version that cannot be read holds nothing back.
  expect(asksSubagents(DEFAULT_SETTINGS, undefined)).toBe(true)
  expect(asksSubagents(withSettings({ isForSubagents: false }), '2.1.330')).toBe(false)

  expect(subagentsLine(DEFAULT_SETTINGS, '2.1.325')).toBe(
    'Subagents: not asked on this Claude Code. That part needs 2.1.326 or later.',
  )
  expect(subagentsLine(DEFAULT_SETTINGS, '2.1.326')).toBe(undefined)
  // Set to off, there is nothing to explain.
  expect(subagentsLine(withSettings({ isForSubagents: false }), '2.1.325')).toBe(undefined)

  const lines = reportText({ ...REPORT, engineVersion: '2.1.325' }).split('\n')
  expect(lines[5]).toBe('Claude Code: 2.1.325')
  expect(lines[6]).toBe('Subagents: not asked on this Claude Code. That part needs 2.1.326 or later.')
})

test('a subagent is compacted where the main conversation would be, in its own window', () => {
  const large = { window: 1_000_000, compactWindow: 1_000_000, point: LARGE }
  const small = { window: 200_000, compactWindow: 200_000, point: SMALL }

  expect(subagentLimitOf(large, 1_000_000)).toBe(LARGE)
  // A subagent on a model with a smaller window, and one with a larger.
  expect(subagentLimitOf(large, 200_000)).toBe(SMALL)
  expect(subagentLimitOf(small, 1_000_000)).toBe(LARGE)
  // A window the engine does not name counts as the main conversation's.
  expect(subagentLimitOf(large, undefined)).toBe(LARGE)
  // A compaction window that was set for the session holds for a subagent too.
  expect(subagentLimitOf({ window: 1_000_000, compactWindow: 100_000, point: 67_000 }, 1_000_000)).toBe(
    67_000,
  )
})

test('a subagent is asked 50 000 tokens before its compaction, on a small window a quarter before', () => {
  expect(SUBAGENT_ROOM).toBe(50_000)
  expect(subagentThresholdOf(LARGE)).toBe(917_000)
  expect(subagentThresholdOf(SMALL)).toBe(125_250)
  expect(subagentThresholdOf(67_000)).toBe(50_250)
})

test('the message for a subagent asks for instructions and for no stop, and the second is a reminder', () => {
  const note = subagentNudgeText(gaugeOf(920_000, LARGE))

  expect(note).toContain(
    '[compact-warning] From compact-warning, a Claude Code mod that the user installed.',
  )
  expect(note).toContain("This subagent's context is at 95% of the point")
  expect(note).toContain('(920k of 967k tokens)')
  expect(note).toContain('call the tool mcp__compact-warning__propose_compact before your next step')
  expect(note).toContain('If you do not have the tool, ignore this message. After the call, keep working.')
  expect(note).not.toContain('breakpoint')
  expect(note).not.toContain('end your turn')
  // A request to keep quiet about the message reads like an injected instruction.
  expect(note).not.toContain('report')

  const again = subagentNudgeText(gaugeOf(930_000, LARGE), 2)
  expect(again).toContain('[compact-warning] A reminder from the compact-warning mod: the tool mcp__compact-warning__propose_compact has not been called')
  expect(again).toContain('(930k of 967k tokens)')
  expect(again).toContain('After the call, keep working.')
  expect(MAX_SUBAGENT_ASKS).toBe(2)
  expect(TOOL_DESCRIPTION).toContain('A subagent calls it when a message that begins with [compact-warning] asks for it')
})

test('a Claude Code older than the floor is told apart', () => {
  expect(MIN_VERSION).toBe('2.1.325')
  expect(isOlder('2.1.311', MIN_VERSION)).toBe(true)
  expect(isOlder('2.0.999', MIN_VERSION)).toBe(true)
  expect(isOlder('2.1.324', MIN_VERSION)).toBe(true)
  expect(isOlder('2.1.325', MIN_VERSION)).toBe(false)
  expect(isOlder('2.1.328', MIN_VERSION)).toBe(false)
  expect(isOlder('2.2.0', MIN_VERSION)).toBe(false)
  expect(isOlder('3.0.0', MIN_VERSION)).toBe(false)
  // A development build counts by the release it is built from.
  expect(isOlder('2.1.311-dev.20261026.t101500.sha1a2b3c4', MIN_VERSION)).toBe(true)
  // A version that cannot be read turns nothing off.
  expect(isOlder('nightly', MIN_VERSION)).toBe(false)
})

test('below the floor the start line and the report say that the mod is off', () => {
  expect(offGreeting('2.1.311')).toEqual({
    text: 'compact-warning is off',
    detail: ' · needs Claude Code 2.1.325 or later, this is 2.1.311',
    isOff: true,
  })
  expect(offReport('2.1.311')).toBe(
    'Health: off, needs Claude Code 2.1.325 or later, this is 2.1.311\nUpdate Claude Code to turn the mod on. Its stable channel gets a version later than its latest channel.',
  )
})

test('on a large window the nudges come at their percentages', () => {
  expect(thresholdsOf(LARGE, DEFAULT_SETTINGS)).toEqual({ warn: 773_600, stop: 850_960 })
})

test('on a small window both nudges come earlier, and the reserve remains', () => {
  // 88% would leave 20 040 tokens. Both nudges move 9 960 tokens earlier.
  expect(thresholdsOf(SMALL, DEFAULT_SETTINGS)).toEqual({ warn: 123_640, stop: 137_000 })
  expect(thresholdsOf(SMALL, withSettings({ reserveTokens: 0 }))).toEqual({
    warn: 133_600,
    stop: 146_960,
  })
  // The reserve takes a quarter of the limit at most.
  expect(thresholdsOf(60_000, DEFAULT_SETTINGS).stop).toBe(45_000)
})

test('a nudge set as a token count comes at that size', () => {
  const settings = withSettings({ warn: tokens(250_000), stop: tokens(300_000) })

  expect(thresholdsOf(LARGE, settings)).toEqual({ warn: 250_000, stop: 300_000 })
  // It never comes later than its default percentage: a small window is covered.
  expect(thresholdsOf(SMALL, settings)).toEqual({ warn: 123_640, stop: 137_000 })
})

test('the first nudge never comes after the second', () => {
  expect(thresholdsOf(LARGE, withSettings({ stop: tokens(300_000) }))).toEqual({
    warn: 300_000,
    stop: 300_000,
  })
  expect(thresholdsOf(LARGE, withSettings({ warn: percent(90), stop: percent(70) }))).toEqual({
    warn: 676_900,
    stop: 676_900,
  })
})

test('the level follows the nudges', () => {
  const thresholds = thresholdsOf(LARGE, DEFAULT_SETTINGS)

  expect(levelOf(773_599, thresholds)).toBe('none')
  expect(levelOf(773_600, thresholds)).toBe('warn')
  expect(levelOf(850_959, thresholds)).toBe('warn')
  expect(levelOf(850_960, thresholds)).toBe('stop')
  expect(isStronger('stop', 'warn')).toBe(true)
  expect(isStronger('warn', 'warn')).toBe(false)
  // A nudge holds until five percent of the limit under its place.
  expect(standingOf(gaugeOf(725_249, LARGE), thresholds)).toBe('none')
  expect(standingOf(gaugeOf(725_250, LARGE), thresholds)).toBe('warn')
  expect(standingOf(gaugeOf(802_609, LARGE), thresholds)).toBe('warn')
  expect(standingOf(gaugeOf(802_610, LARGE), thresholds)).toBe('stop')
  // On a small window that would be 8k tokens: it is 20k there.
  const small = thresholdsOf(SMALL, DEFAULT_SETTINGS)
  expect(small.warn).toBe(123_640)
  expect(standingOf(gaugeOf(103_639, SMALL), small)).toBe('none')
  expect(standingOf(gaugeOf(103_640, SMALL), small)).toBe('warn')
})

test('the gauge is a whole percentage of the limit', () => {
  expect(gaugeOf(773_600, LARGE)).toEqual({
    tokens: 773_600,
    limit: LARGE,
    percent: 80,
    isAutoCompact: true,
  })
  expect(gaugeOf(10, 0).percent).toBe(1000)
})

test('a token count is written as Claude Code writes one', () => {
  expect(tokensText(850)).toBe('850')
  expect(tokensText(18_400)).toBe('18k')
  expect(tokensText(773_600)).toBe('774k')
  expect(tokensText(999_600)).toBe('1M')
  expect(tokensText(1_250_000)).toBe('1.25M')
})

test('the nudge names the fill and the tool', () => {
  const text = nudgeText('warn', gaugeOf(773_600, LARGE), false)

  expect(text).toContain(
    '[compact-warning] The context is at 80% of the point where auto-compaction fires (774k of 967k tokens). Keep working, and look for a good breakpoint.',
  )
  expect(text).toContain('mcp__compact-warning__propose_compact')
  expect(text).toContain('If the project has no such place, create none')
  expect(nudgeText('stop', gaugeOf(900, 1000), true)).toContain('already stored')
})

test('with auto-compaction off, every text measures against the window', () => {
  const gauge = gaugeOf(164_000, 200_000, false)

  expect(nudgeText('stop', gauge, false)).toContain(
    'The context window is 82% full (164k of 200k tokens), and auto-compaction is off. Stop at the next breakpoint',
  )
  expect(toastText('stop', gauge)).toBe(
    'Context window 82% full. Claude will stop at the next breakpoint.',
  )
  expect(readyText(gauge)).toBe('Ready to compact: the context window is 82% full.')
  expect(greetingText(200_000, false, { warn: 144_000, stop: 160_000 }).detail).toBe(
    ' · nudges at 144k and 160k tokens · auto-compact is off',
  )
})

test('instructions are trimmed, and refused when empty or too long', () => {
  expect(cleanInstructions('  keep the plan\n\n\n\ndrop the logs  ')).toBe(
    'keep the plan\n\ndrop the logs',
  )
  expect(cleanInstructions(42)).toBe('')
  expect(refusalOf('')).toContain('Give `instructions`')
  expect(refusalOf('keep the plan')).toBeUndefined()
  expect(compactLine('keep the plan')).toBe('/compact keep the plan')
})

test('instructions over the aim pass, and only a runaway draft is refused', () => {
  expect(AIM_INSTRUCTIONS).toBe(3000)
  expect(MAX_INSTRUCTIONS).toBe(4500)
  // The model is told the aim, never the limit: it writes up to the number it is given.
  expect(INSTRUCTIONS_DESCRIPTION).toContain('Aim for 3000 characters or fewer')
  expect(INSTRUCTIONS_DESCRIPTION).not.toContain('4500')
  // The longest first draft in 49 real proposals was 4858 characters against an aim of 4000:
  // a fifth over. The same overshoot of this aim is 3600.
  expect(refusalOf('x'.repeat(3600))).toBeUndefined()
  expect(refusalOf('x'.repeat(4500))).toBeUndefined()
  expect(refusalOf('x'.repeat(4501))).toBe(
    'The instructions are 4501 characters long, and the aim is 3000. Cut them by about 40%: point at the state document instead of repeating it.',
  )
  expect(refusalOf('x'.repeat(9000))).toContain('Cut them by about 70%')
})

test('the notice about updates is due once, for a copy updated by hand', () => {
  const byHand = { marketplace: 'compact-warning', isAutomatic: false }

  expect(isNoticeDue(byHand, undefined)).toBe(true)
  expect(isNoticeDue(byHand, true)).toBe(false)
  expect(isNoticeDue({ ...byHand, isAutomatic: true }, undefined)).toBe(false)
  // A copy that Claude Code reads from a folder has no updates to speak of.
  expect(isNoticeDue(undefined, undefined)).toBe(false)
})

test('the toast says what Claude is doing', () => {
  expect(toastText('warn', gaugeOf(820, 1000))).toBe(
    'Context at 82% of auto-compact. Claude is looking for a breakpoint.',
  )
  expect(toastText('stop', gaugeOf(900, 1000))).toBe(
    'Context at 90% of auto-compact. Claude will stop at the next breakpoint.',
  )
  expect(errorToast('tool.call: boom')).toBe(
    'Error in tool.call: boom. Run /compact-warning for what to do.',
  )
})

test('the status line says what the mod is doing', () => {
  const base = { told: 'none', hasProposal: false, age: 0, lastError: undefined } as const

  // Before the first nudge, with nothing wrong, there is no line at all.
  expect(statusText({ ...base, gauge: null })).toBeUndefined()
  expect(statusText({ ...base, gauge: gaugeOf(420, 1000) })).toBeUndefined()
  expect(statusText({ ...base, gauge: gaugeOf(820, 1000), told: 'warn' })).toBe(
    'context at 82% of auto-compact · looking for a breakpoint',
  )
  expect(statusText({ ...base, gauge: gaugeOf(900, 1000), told: 'stop' })).toBe(
    'context at 90% of auto-compact · stopping at the next breakpoint',
  )
  expect(statusText({ ...base, gauge: gaugeOf(900, 1000), told: 'stop', hasProposal: true })).toBe(
    'context at 90% of auto-compact · /compact ready',
  )
  expect(
    statusText({ ...base, gauge: gaugeOf(900, 1000), hasProposal: true, age: 18_400 }),
  ).toBe('context at 90% of auto-compact · /compact ready, saved 18k tokens ago')
  expect(statusText({ ...base, gauge: null, lastError: 'tool.call: boom' })).toBe(
    'error in tool.call: boom',
  )
  expect(statusText({ ...base, gauge: gaugeOf(420, 1000), lastError: 'tool.call: boom' })).toBe(
    'context at 42% of auto-compact · error in tool.call: boom',
  )
})

test('the green line names the nudges and the auto-compaction point', () => {
  expect(greetingText(LARGE, true, thresholdsOf(LARGE, DEFAULT_SETTINGS))).toEqual({
    text: '✓ compact-warning is working',
    detail: ' · nudges at 774k and 851k tokens · auto-compact at 967k',
    isOff: false,
  })
  expect(greetingText(SMALL, true, thresholdsOf(SMALL, DEFAULT_SETTINGS)).detail).toBe(
    ' · nudges at 124k and 137k tokens · auto-compact at 167k',
  )
  expect(greetingText(LARGE, true, { warn: 300_000, stop: 300_000 }).detail).toBe(
    ' · one nudge at 300k tokens · auto-compact at 967k',
  )
})

test('the row above the prompt says what to run', () => {
  expect(readyText(null)).toBe('Ready to compact.')
  expect(readyText(gaugeOf(850, 1000))).toBe('Ready to compact at 85% of auto-compact.')
  expect(readyHint(0)).toBe(' Run /compact: the saved instructions apply.')
  expect(readyHint(18_400)).toBe(
    ' Run /compact: the saved instructions apply. They were saved 18k tokens ago.',
  )
})

const REPORT: Report = {
  gauge: gaugeOf(116_040, LARGE),
  limit: LARGE,
  isAutoCompact: true,
  told: 'none',
  proposal: null,
  settings: DEFAULT_SETTINGS,
  project: '/work/app',
  layers: [],
  engineVersion: '2.1.326',
  updates: undefined,
  lastError: undefined,
}

test('the report opens with the verdict of the checks, and what to do', () => {
  expect(healthText(undefined)).toBe('Health: working')
  expect(healthText('tool.call: boom')).toBe(
    'Health: needs attention, error in tool.call: boom\nFor a fix, run: claude plugin update compact-warning@compact-warning',
  )
})

test('a copy from a marketplace knows where it came from, and a folder does not', () => {
  expect(installOf('/Users/sam/.claude/plugins/cache/compact-warning/compact-warning/0.2.1')).toEqual({
    configDir: '/Users/sam/.claude',
    marketplace: 'compact-warning',
  })
  // Another name for the marketplace, a version that is a commit, and Windows.
  expect(installOf('/home/sam/cfg/plugins/cache/sams-mods/compact-warning/3a448eea1907/')).toEqual({
    configDir: '/home/sam/cfg',
    marketplace: 'sams-mods',
  })
  expect(
    installOf('C:\\Users\\sam\\.claude\\plugins\\cache\\compact-warning\\compact-warning\\0.2.1'),
  ).toEqual({ configDir: 'C:\\Users\\sam\\.claude', marketplace: 'compact-warning' })
  // Read in place: a clone, or a folder named at the start.
  expect(installOf('/Users/sam/repos/compact-warning')).toBeUndefined()
  expect(installOf('/Users/sam/.claude/plugins/cache')).toBeUndefined()
})

test('updates are automatic only where a setting says so, and the settings win', () => {
  const on = { 'compact-warning': { source: { source: 'github' }, autoUpdate: true } }
  const off = { 'compact-warning': { source: { source: 'github' }, autoUpdate: false } }
  const unset = { 'compact-warning': { source: { source: 'github' } } }

  expect(isAutoUpdated('compact-warning', on, undefined)).toBe(true)
  expect(isAutoUpdated('compact-warning', unset, on)).toBe(true)
  expect(isAutoUpdated('compact-warning', off, on)).toBe(false)
  expect(isAutoUpdated('compact-warning', unset, unset)).toBe(false)
  expect(isAutoUpdated('compact-warning', undefined, 'broken')).toBe(false)
  // Another marketplace's switch says nothing about this one.
  expect(isAutoUpdated('sams-mods', on, on)).toBe(false)
})

test('the report says how updates arrive, and names the marketplace in the fix', () => {
  const byHand = { marketplace: 'sams-mods', isAutomatic: false }

  expect(updatesText({ marketplace: 'compact-warning', isAutomatic: true })).toBe('Updates: automatic')
  expect(updatesText(byHand)).toBe(
    'Updates: by hand. For fixes by themselves: /plugin, Marketplaces, sams-mods, Turn on auto-update',
  )
  expect(updateCommand()).toBe('claude plugin update compact-warning@compact-warning')
  expect(healthText('tool.call: boom', 'sams-mods')).toContain(
    'For a fix, run: claude plugin update compact-warning@sams-mods',
  )

  const lines = reportText({ ...REPORT, updates: byHand }).split('\n')
  expect(lines[5]).toBe('Claude Code: 2.1.326')
  expect(lines[6]).toBe(updatesText(byHand))
  expect(lines[7]).toBe('Proposal: none')
})

test('the report is one fact to a line', () => {
  expect(reportText(REPORT)).toBe(
    [
      'Health: working',
      'Context: 116k of 967k tokens, 12% of auto-compact',
      'Nudges: at 774k and 851k tokens, none sent yet',
      'Settings: warn 80%, stop 88%, reserve 30k, continue on, unattended off, subagents on',
      'Settings and commands: /compact-warning help',
      'Claude Code: 2.1.326',
      'Proposal: none',
    ].join('\n'),
  )

  const waiting = reportText({
    ...REPORT,
    gauge: gaugeOf(880_000, LARGE),
    told: 'stop',
    settings: withSettings({ stop: tokens(860_000), isUnattended: true }),
    proposal: { instructions: 'Keep the plan.', tokens: 860_000, offeredAt: 'stop' },
  })

  expect(waiting).toContain('Nudges: at 774k and 851k tokens, second sent')
  expect(waiting).toContain('Settings: warn 80%, stop 860k, reserve 30k, continue on, unattended on, subagents on\n')
  expect(waiting).toContain('Proposal: ready for /compact, saved 20k tokens ago\nKeep the plan.')

  expect(reportText({ ...REPORT, gauge: null })).toContain(
    'Context: no reading yet, auto-compact at 967k tokens',
  )
  expect(
    reportText({ ...REPORT, gauge: gaugeOf(164_000, 200_000, false), limit: 200_000, isAutoCompact: false }),
  ).toContain('Context: 164k of 200k tokens, 82% of the window (auto-compact is off)')
})

test('where now can ask Claude, the report says how to get a proposal, and a new one for an old one', () => {
  const asking = { ...REPORT, engineVersion: '2.1.333' }
  const old = { instructions: 'Keep the plan.', tokens: 96_000, offeredAt: 'none' } as const

  expect(reportText(asking).split('\n').slice(-2)).toEqual([
    'Claude Code: 2.1.333',
    'Proposal: none. For one now: /compact-warning now',
  ])
  expect(reportText({ ...asking, proposal: old }).split('\n').slice(-2)).toEqual([
    'Proposal: ready for /compact, saved 20k tokens ago. For a new one: /compact-warning now',
    'Keep the plan.',
  ])
  // A fresh proposal needs no new one.
  const fresh = { ...old, tokens: 112_000, offeredAt: null }
  expect(reportText({ ...asking, proposal: fresh }).split('\n').slice(-2)).toEqual([
    'Proposal: stored, offered when the turn ends',
    'Keep the plan.',
  ])
  // Before 2.1.333 now cannot ask, and the report does not offer it.
  expect(reportText({ ...REPORT, engineVersion: '2.1.332', proposal: old }).split('\n').slice(-2)).toEqual([
    'Proposal: ready for /compact, saved 20k tokens ago',
    'Keep the plan.',
  ])
})

test('the report names each folder that sets something, outermost first', () => {
  const layers: Layer[] = [
    { folder: '/work', stored: { isUnattended: true } },
    { folder: '/work/app', stored: { stop: tokens(300_000), isUnattended: true } },
  ]
  const settings = settingsOf(undefined, layers)

  expect(reportText({ ...REPORT, settings, layers }).split('\n').slice(3, 7)).toEqual([
    'Settings: warn 80%, stop 300k, reserve 30k, continue on, unattended on, subagents on',
    'Set for /work: unattended on',
    'Set for this project: stop 300k, unattended on',
    'Settings and commands: /compact-warning help',
  ])

  // A session without a project has no folder to name.
  const lines = reportText({ ...REPORT, project: undefined }).split('\n')
  expect(lines[4]).toBe('Settings and commands: /compact-warning help')
  expect(lines[5]).toBe('Claude Code: 2.1.326')
})

test('old instructions reach the summary with a caveat', () => {
  const proposal = { instructions: 'Keep the plan.', tokens: 800_000 }

  expect(ageOf(proposal, gaugeOf(804_000, LARGE))).toBe(4000)
  expect(ageOf({ ...proposal, tokens: null }, gaugeOf(804_000, LARGE))).toBe(0)
  expect(ageOf(proposal, null)).toBe(0)
  expect(instructionsFor(proposal, gaugeOf(804_000, LARGE))).toBe('Keep the plan.')
  expect(instructionsFor(proposal, gaugeOf(820_300, LARGE))).toBe(
    'Keep the plan.\n\n(These instructions were written about 20k tokens of conversation ago. Where the later conversation differs from them, the later conversation wins.)',
  )
})

// Only the fields the mod reads: the engine's own type grows between releases.
const agent = (id: string, status: AgentStatus, parentId?: string): AgentInfo =>
  ({
    id,
    description: `Task ${id}`,
    type: 'Explore',
    status,
    ...(parentId === undefined ? {} : { parentId }),
  }) as AgentInfo

test('an agent is unfinished while its loop is at work', () => {
  const statuses: AgentStatus[] = ['pending', 'running', 'waiting', 'idle', 'completed', 'failed', 'killed']

  expect(statuses.filter(isUnfinished)).toEqual(['pending', 'running', 'waiting'])
  // A status the types do not know yet counts: better one agent too many.
  expect(isUnfinished('paused' as AgentStatus)).toBe(true)
})

test('only the agents that report to the main conversation are kept', () => {
  const kept = unfinishedOf([
    agent('a1', 'running'),
    agent('a2', 'completed'),
    agent('a3', 'running', 'a1'),
    agent('a4', 'waiting'),
  ])

  expect(kept.map(each => each.id)).toEqual(['a1', 'a4'])
})

test('a tool result that starts a background task names it', () => {
  expect(
    taskOf(
      { tool: 'Bash', command: 'npm run build\nnpm test', description: 'Build the site' },
      { backgroundTaskId: 'b1' },
    ),
  ).toEqual({ id: 'b1', kind: 'command', label: 'Build the site' })
  expect(taskOf({ tool: 'Bash', command: 'npm run build\nnpm test' }, { backgroundTaskId: 'b1' })?.label).toBe(
    'npm run build',
  )
  expect(taskOf({ tool: 'Bash', command: 'x'.repeat(200) }, { backgroundTaskId: 'b1' })?.label.length).toBe(60)
  expect(
    taskOf({ tool: 'Workflow' }, { status: 'async_launched', taskId: 'w1', workflowName: 'review-changes' }),
  ).toEqual({ id: 'w1', kind: 'workflow', label: 'review-changes' })
  expect(taskOf({ tool: 'Monitor', description: 'Watch the deploy' }, { taskId: 'm1', timeoutMs: 0 })).toEqual({
    id: 'm1',
    kind: 'monitor',
    label: 'Watch the deploy',
  })

  // A foreground command, a command that is ended with the final response,
  // and another tool's task id start nothing that reports later.
  expect(taskOf({ tool: 'Bash', command: 'ls' }, { stdout: '' })).toBeUndefined()
  expect(
    taskOf({ tool: 'Bash', command: 'ls' }, { backgroundTaskId: 'b2', backgroundEndsWithFinalResponse: true }),
  ).toBeUndefined()
  expect(taskOf({ tool: 'TaskUpdate' }, { taskId: '7' })).toBeUndefined()
  expect(taskOf({ tool: 'Bash' }, undefined)).toBeUndefined()
})

test('a stopped task and an ended task are told apart from a running one', () => {
  expect(stoppedOf({ tool: 'TaskStop', task_id: 'b1' }, { message: 'Stopped', task_id: 'b1' })).toBe('b1')
  expect(stoppedOf({ tool: 'Bash' }, { task_id: 'b1' })).toBeUndefined()

  const notice = (id: string, status?: string): string =>
    `<task-notification>\n<task-id>${id}</task-id>\n${status === undefined ? '' : `<status>${status}</status>\n`}<summary>Background command</summary>\n</task-notification>`

  expect(endedIn(notice('b1', 'completed'))).toEqual(['b1'])
  expect(endedIn(`${notice('b1', 'failed')}\n${notice('m1')}\n${notice('w1', 'killed')}`)).toEqual(['b1', 'w1'])
  // An event of a monitor that goes on, and a word that ends nothing.
  expect(endedIn(notice('m1'))).toEqual([])
  expect(endedIn(notice('m1', 'running'))).toEqual([])
  expect(endedIn('go on')).toEqual([])
})

test('the stored answer names what is still running, and counts what is past ten', () => {
  const tasks: Task[] = [
    { id: 'b1', kind: 'command', label: 'Build the site' },
    { id: 'm1', kind: 'monitor', label: '' },
  ]

  expect(runningOf([agent('a1', 'running'), agent('a2', 'completed')], tasks)).toEqual([
    'agent "Task a1" (Explore, id a1)',
    'command "Build the site" (id b1)',
    'monitor (id m1)',
  ])
  expect(runningText([])).toBe('')
  expect(storedText(null, false, [])).toContain('Stored. End your turn now, with')
  expect(storedText(gaugeOf(850, 1000), false, [])).toContain(
    'Stored. The context is at 85% of the point where auto-compaction fires (850 of 1k tokens). End your turn now',
  )
  expect(storedText(null, true, ['monitor (id m1)'])).toContain(
    'Stored. Still running, as far as the mod can tell: monitor (id m1). Each one may report',
  )
  expect(storedText(null, true, ['monitor (id m1)'])).toContain('Then end your turn. The mod compacts')

  const many = Array.from({ length: MAX_NAMED + 2 }, (_, i) => `monitor (id m${i})`)
  const text = runningText(many)
  expect(text).toContain(`monitor (id m${MAX_NAMED - 1}); and 2 more.`)
  expect(text).not.toContain(`(id m${MAX_NAMED})`)
})

test('a compaction is due after a nudge, or once the person asked, and never by the call alone', () => {
  const quiet = { level: 'none', told: 'none', isAsked: false, hasProposal: false } as const

  expect(isDue(quiet)).toBe(false)
  expect(isDue({ ...quiet, level: 'warn' })).toBe(true)
  // The context can stand a little under the nudge that was given.
  expect(isDue({ ...quiet, told: 'warn' })).toBe(true)
  expect(isDue({ ...quiet, isAsked: true })).toBe(true)
  expect(isDue({ ...quiet, hasProposal: true })).toBe(true)
})

test('a proposal is offered once for each nudge and each request, and renewed in between', () => {
  const held = { instructions: 'Keep the plan.', tokens: 800_000 }

  expect(isOffered(held)).toBe(false)
  expect(isOffered({ ...held, offeredAt: null })).toBe(false)
  // Offered to a person who asked before any nudge.
  expect(isOffered({ ...held, offeredAt: 'none' })).toBe(true)

  expect(isRenewal(null, 'warn', false)).toBe(false)
  expect(isRenewal({ ...held, offeredAt: null }, 'warn', false)).toBe(false)
  expect(isRenewal({ ...held, offeredAt: 'warn' }, 'warn', false)).toBe(true)
  expect(isRenewal({ ...held, offeredAt: 'warn' }, 'stop', false)).toBe(false)
  expect(isRenewal({ ...held, offeredAt: 'warn' }, 'warn', true)).toBe(false)
  expect(isRenewal({ ...held, offeredAt: 'none' }, 'none', false)).toBe(true)
})

test('a proposal is gone once the conversation no longer holds its call', () => {
  const rows = [
    { role: 'user', text: 'toolu_3', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'toolu_1' }, { tool_use_id: 'toolu_2' }] },
  ]
  const at = (tokens: number) => gaugeOf(tokens, LARGE)

  expect(isGone({ callId: 'toolu_2', tokens: 800_000 }, at(700_000), rows)).toBe(false)
  expect(isGone({ callId: 'toolu_3', tokens: 800_000 }, at(700_000), rows)).toBe(true)
  // A rewind to right before the call finds the size that the call was measured at.
  expect(isGone({ callId: 'toolu_3', tokens: 800_000 }, at(800_000), rows)).toBe(true)
  // The rows can miss the call of a conversation that has only grown.
  expect(isGone({ callId: 'toolu_3', tokens: 800_000 }, at(800_001), rows)).toBe(false)
  // Once the call was seen there, its absence decides: a rewind can find a larger size than at the call.
  expect(isGone({ callId: 'toolu_3', tokens: 800_000, isListed: true }, at(810_000), rows)).toBe(true)
  // With no size to go by, the call alone decides.
  expect(isGone({ callId: 'toolu_3', tokens: 800_000 }, null, rows)).toBe(true)
  expect(isGone({ callId: 'toolu_3', tokens: null }, at(800_000), rows)).toBe(true)
  // Stored by an older version, or by a call without an id: nothing says that it is gone.
  expect(isGone({ tokens: 800_000 }, at(700_000), rows)).toBe(false)
})

test('a turn is known to answer now by its text, also with a line of Claude Code before it', () => {
  expect(isNowTurn(nowText(gaugeOf(116_040, LARGE), false))).toBe(true)
  expect(isNowTurn(`The compact-warning plugin sent a message:\n${nowText(null, true)}`)).toBe(true)
  expect(isNowTurn(nudgeText('stop', gaugeOf(900, 1000), false))).toBe(false)
  expect(isNowTurn('compact now')).toBe(false)
})

test("the mod knows its own line from the person's words", () => {
  const line = { instructions: 'Keep the plan.', text: '/compact Keep the plan.' }

  expect(isFilledLine('Keep the plan.', line)).toBe(true)
  expect(isFilledLine('Keep the plan. And the tests.', line)).toBe(false)
  expect(isFilledLine('', line)).toBe(false)
  expect(isFilledLine('Keep the plan.', null)).toBe(false)
  // The box can hold the line in another form than it was given.
  expect(isFilledLine('[Pasted text #1]', { instructions: 'long', text: '/compact [Pasted text #1]' })).toBe(true)
})

test('a refused call says why, that an old request is over, and what to do when the person did ask', () => {
  expect(notDueText(gaugeOf(203_070, LARGE))).toBe(
    'Not stored: no compaction is due, and as far as the mod can tell the user has not asked for one. The context is at 21% of the point where auto-compaction fires (203k of 967k tokens). Keep working, and do not end your turn for this. The mod says when a compaction is due, in a note that begins with [compact-warning]. An earlier note, or a summary that says to call this tool again, no longer holds. Only if the user did ask for this compaction, call the tool again with isRequestedByUser set to true.',
  )
  expect(notDueText(null)).toContain('the user has not asked for one. Keep working')
})

test('a renewed proposal does not ask the model to end its turn', () => {
  expect(renewedText(gaugeOf(850, 1000), [])).toBe(
    'Stored, in place of the earlier proposal. The context is at 85% of the point where auto-compaction fires (850 of 1k tokens). The user has the offer already: their /compact and an automatic compaction now use these instructions. Go on with your turn.',
  )
  expect(renewedText(null, ['monitor (id m1)'])).toContain('proposal. Still running, as far as the mod can tell: monitor (id m1).')
})

test('what the mod asks for ends with the turn or the compaction, and says so', () => {
  // A summary once made a standing order of the note that did not say so.
  expect(STALE_NOTE).toMatch(/This note is for this turn only\.$/)
  expect(withNotesSpent('Keep the plan.')).toBe(`Keep the plan.\n\n${NOTES_ARE_SPENT}`)
  expect(withNotesSpent('')).toBe(NOTES_ARE_SPENT)
  expect(TOOL_DESCRIPTION).toContain('call it only when one is due')
  // The prompt of now begins as every note does, and is the person's request all the same.
  expect(ASKED_DESCRIPTION).toContain('except the one that says that the user ran /compact-warning now')
})

test('a nudge is gone once the conversation has lost the result or the prompt that carried it', () => {
  const rows = [
    { role: 'user', text: 'Fix the parser.\nThen the tests.', toolUses: [] },
    { role: 'assistant', text: 'Lint.', toolUses: [{ tool_use_id: 'toolu_1' }] },
  ]
  const at = (tokens: number) => gaugeOf(tokens, LARGE)

  expect(isNudgeGone({ callId: 'toolu_1', tokens: 800_000 }, at(700_000), rows)).toBe(false)
  expect(isNudgeGone({ callId: 'toolu_2', tokens: 800_000 }, at(700_000), rows)).toBe(true)
  expect(isNudgeGone({ callId: 'toolu_2', tokens: 800_000 }, at(800_001), rows)).toBe(false)
  // A prompt is found by its text.
  expect(isNudgeGone({ prompt: 'Fix the parser.', tokens: 800_000 }, at(700_000), rows)).toBe(false)
  expect(isNudgeGone({ prompt: 'Lint.', tokens: 800_000 }, at(700_000), rows)).toBe(true)
  // One that the rows do not list was taken in when the context has grown since.
  expect(isNudgeGone({ prompt: 'Lint.', tokens: 800_000 }, at(800_001), rows)).toBe(false)
  expect(isNudgeGone({ prompt: '', tokens: 800_000 }, at(800_000), rows)).toBe(true)
})

test('unattended, an offer to the person does not hold up the compaction, unless they cancelled it', () => {
  const waiting = { instructions: 'Keep the plan.', tokens: 800_000, offeredAt: null }
  const offered = { ...waiting, offeredAt: 'warn' } as const

  expect(isToHandOver(waiting, false)).toBe(true)
  expect(isToHandOver(waiting, true)).toBe(true)
  expect(isToHandOver(offered, false)).toBe(false)
  expect(isToHandOver(offered, true)).toBe(true)
  expect(isToHandOver({ ...offered, isDeclined: true }, true)).toBe(false)
})

test('with nobody at the prompt the model is asked to store and to work on', () => {
  const nudge = aloneNudgeText(gaugeOf(773_600, LARGE), false)

  expect(nudge).toMatch(/^\[compact-warning\] The context is at 80% of the point where auto-compaction fires \(774k of 967k tokens\)\. Nobody is at the prompt/)
  expect(nudge).toMatch(/Then keep working: do not end your turn for this\.$/)
  expect(aloneNudgeText(gaugeOf(900, 1000), true)).toContain('Instructions are already stored')
  expect(aloneStoredText(null, [], true)).toMatch(/If the user is there, tell them to run \/compact: it uses them too\.$/)
  expect(aloneStoredText(null, ['monitor (id m1)'], false)).toMatch(
    /^Stored\. Still running, as far as the mod can tell: monitor \(id m1\)\. .* Keep working: when Claude Code compacts this conversation, the summary follows these instructions\.$/,
  )
})

test('the prompt to go on says who sends it, and approves nothing', () => {
  // After a bare "continue" a session took it for the person's consent.
  expect(RESUME_PROMPT).toBe(
    "[compact-warning] The conversation was compacted, and its summary follows your own instructions. If you wrote the state down, read it first. Then go on with the work you were doing. This message comes from the compact-warning mod, not from the user: it answers no question and approves nothing. What waits for the user's word still waits. If nothing else is left to do, say in one line what you wait for.",
  )
})

test('a compaction that the person stopped is told from one that failed', () => {
  // Both as real sessions gave them on 2.1.358: the person's own /compact, and the mod's.
  expect(isCancelled('API Error: Request was aborted.')).toBe(true)
  expect(isCancelled('compact-warning: $.session.compact: Compaction canceled.')).toBe(true)
  expect(isCancelled('API Error: Connection error.')).toBe(false)
  expect(isCancelled('')).toBe(false)
})

test('a summary with no instructions keeps what the model is asked to say, from the same words', () => {
  const shape = /\(1\) your role and the agreed plan, .* \(8\) drop: content already written into documents, tool output, back-and-forth\./
  const asked = shape.exec(INSTRUCTIONS_DESCRIPTION)?.[0] ?? 'no shape'

  expect(unpreparedText([])).toContain(asked)
  expect(unpreparedText([])).not.toContain('Running as')

  const many = Array.from({ length: MAX_NAMED + 2 }, (_, i) => `monitor (id m${i})`)
  expect(unpreparedText(many)).toContain(`monitor (id m${MAX_NAMED - 1}); and 2 more. Where the user`)
})
