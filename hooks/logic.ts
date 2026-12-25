// The mod's decisions and wording, with no engine calls: register.tsx wires
// these to the session, and logic.test.ts checks them alone.

import type { AgentInfo, AgentStatus, PromptOrigin } from 'claude-code'

import type { FilledLine, Gauge, NudgePlace, PanePlace, Proposal, Scope, Told } from '../types'

export const TOOL_NAME = 'propose_compact'
/** The tool's full name, as the model calls it. */
export const TOOL = 'mcp__compact-warning__propose_compact'
export const COMMAND = 'compact-warning'

/**
 * The length of instructions the model is told to aim for, in characters.
 * It writes up to the number it is given, and over it by up to a fifth.
 */
export const AIM_INSTRUCTIONS = 3000

/**
 * The longest instructions the tool takes. The model is not told this number:
 * it is room for the overshoot, so that a draft is not written twice when the
 * context is nearly full.
 */
export const MAX_INSTRUCTIONS = 4500

/** Growth of the context, in tokens, after which a stored proposal is old. */
export const STALE_TOKENS = 5000

/**
 * The least that a nudge still holds under its place, in tokens. On a small
 * window the percentage is less than what leaves the context with old thinking.
 */
const MIN_MARGIN = 20_000

/** How far under its place a nudge still holds, in percent of the limit. */
export const RESET_MARGIN = 5

const DEFAULT_WARN = 80
const DEFAULT_STOP = 88
const DEFAULT_RESERVE = 30_000
const MIN_PERCENT = 1
const MAX_PERCENT = 99
/** The largest share of the limit that the reserve may take. */
const MAX_RESERVE_SHARE = 0.25
/**
 * How long before a subagent's auto-compaction the mod asks it for its
 * instructions, in tokens. Later means fresher instructions. Too late means
 * none: the subagent needs two or three steps to answer, and in 52,000 steps of
 * real subagents the context grew by more than this in about 1 of 1,000 such
 * stretches (by more than 30,000 in about 1 of 100).
 */
export const SUBAGENT_ROOM = 50_000

/**
 * How often a subagent is asked: the request, and one reminder after its next
 * tool call, in case the request came at a bad moment.
 */
export const MAX_SUBAGENT_ASKS = 2
/**
 * The oldest Claude Code the mod runs on. The manifest's `engines` states the
 * same floor, but a Claude Code older than 2.1.323 does not read it.
 */
export const MIN_VERSION = '2.1.325'

const VERSION_PARTS = /^(\d+)\.(\d+)\.(\d+)/

/** True when `version` is older than `floor`; false when either is unreadable. */
export function isOlder(version: string, floor: string): boolean {
  const ours = VERSION_PARTS.exec(version)?.slice(1).map(Number)
  const theirs = VERSION_PARTS.exec(floor)?.slice(1).map(Number)

  if (ours === undefined || theirs === undefined) {
    return false
  }

  const at = ours.findIndex((part, index) => part !== theirs[index])

  return at !== -1 && (ours[at] ?? 0) < (theirs[at] ?? 0)
}

/** Why the mod is off on a Claude Code older than its floor. */
export function floorText(version: string): string {
  return `needs Claude Code ${MIN_VERSION} or later, this is ${version}`
}

/** Where a nudge comes: at a percentage of the limit, or at a context size. */
export type Mark = { unit: 'percent' | 'tokens'; value: number }

export type Settings = {
  warn: Mark
  stop: Mark
  /** The room, in tokens, kept before the limit for the hand-over; 0 for none. */
  reserveTokens: number
  /** True when Claude is told to go on after a /compact that a nudge brought up. */
  isContinuing: boolean
  isUnattended: boolean
  /** True when subagents are asked for their own compaction instructions. */
  isForSubagents: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  warn: { unit: 'percent', value: DEFAULT_WARN },
  stop: { unit: 'percent', value: DEFAULT_STOP },
  reserveTokens: DEFAULT_RESERVE,
  isContinuing: true,
  isUnattended: false,
  isForSubagents: true,
}

/** The store's key for the machine's settings. */
export const SETTINGS_KEY = 'settings'

/**
 * What the store holds: only what the person changed, so that a setting they
 * never touched follows the default of a later version.
 */
export type StoredSettings = Partial<Settings>

/**
 * The start of the store's key for the settings of one folder. Each folder has
 * a key of its own, so that two sessions in different projects never
 * overwrite each other's change.
 */
const FOLDER_PREFIX = `${SETTINGS_KEY}:`

/** The store's key for the settings of one folder. */
export function folderKey(folder: string): string {
  return `${FOLDER_PREFIX}${folder}`
}

/** The folder that a store key holds settings for; undefined for any other key. */
export function folderOf(key: string): string | undefined {
  const folder = key.slice(FOLDER_PREFIX.length)

  return key.startsWith(FOLDER_PREFIX) && folder !== '' ? folder : undefined
}

// <repo>/.claude/worktrees/<name>, with either slash: a worktree that Claude Code made.
const WORKTREE = /^(.+?)[\\/]\.claude[\\/]worktrees[\\/][^\\/]/
const ENDS_IN_SLASH = /[\\/]$/
const STARTS_WITH_SLASH = /^[\\/]/

/**
 * The project of a session: its root, or for a worktree that Claude Code made,
 * the repository. Undefined when the root is empty.
 */
export function projectOf(root: string): string | undefined {
  return root === '' ? undefined : (WORKTREE.exec(root)?.[1] ?? root)
}

/**
 * True when the settings of `folder` hold in `project`: it is that folder, or
 * a folder inside it. The paths match on whole segments, with either slash.
 */
export function holdsIn(folder: string, project: string): boolean {
  const rest = project.slice(folder.length)

  return (
    project.startsWith(folder) &&
    (rest === '' || ENDS_IN_SLASH.test(folder) || STARTS_WITH_SLASH.test(rest))
  )
}

/** The folders among the store's keys whose settings hold in `project`, outermost first. */
export function foldersFor(keys: readonly string[], project: string): string[] {
  return keys
    .flatMap(key => {
      const folder = folderOf(key)

      return folder !== undefined && holdsIn(folder, project) ? [folder] : []
    })
    .sort((one, other) => one.length - other.length)
}

/** The settings of one folder. They hold in it, and in every folder inside it. */
export type Layer = { folder: string; stored: StoredSettings }

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function markOf(value: unknown): Mark | undefined {
  const unit = field(value, 'unit')
  const size = field(value, 'value')

  if (!isCount(size)) {
    return undefined
  }

  if (unit === 'percent') {
    return size >= MIN_PERCENT && size <= MAX_PERCENT ? { unit, value: size } : undefined
  }

  return unit === 'tokens' && size > 0 ? { unit, value: size } : undefined
}

/** The stored settings that are well formed: the store outlives a version. */
export function storedOf(value: unknown): StoredSettings {
  const warn = markOf(field(value, 'warn'))
  const stop = markOf(field(value, 'stop'))
  const reserveTokens = field(value, 'reserveTokens')
  const isContinuing = field(value, 'isContinuing')
  const isUnattended = field(value, 'isUnattended')
  const isForSubagents = field(value, 'isForSubagents')

  return {
    ...(warn === undefined ? {} : { warn }),
    ...(stop === undefined ? {} : { stop }),
    ...(isCount(reserveTokens) ? { reserveTokens } : {}),
    ...(typeof isContinuing === 'boolean' ? { isContinuing } : {}),
    ...(typeof isUnattended === 'boolean' ? { isUnattended } : {}),
    ...(typeof isForSubagents === 'boolean' ? { isForSubagents } : {}),
  }
}

/**
 * The settings in force: the defaults, then the machine's, then each folder's,
 * outermost first. So the nearest folder wins, setting by setting.
 */
export function settingsOf(machine: unknown, layers: readonly Layer[] = []): Settings {
  return layers.reduce<Settings>(
    (settings, layer) => ({ ...settings, ...layer.stored }),
    { ...DEFAULT_SETTINGS, ...storedOf(machine) },
  )
}

const PERCENT = /^(\d{1,2})%$/
const TOKENS = /^(\d+(?:\.\d+)?)([km])?$/i

function countIn(text: string): number | undefined {
  const found = TOKENS.exec(text)

  if (found === null) {
    return undefined
  }

  const unit = found[2]?.toLowerCase()
  const scale = unit === 'k' ? THOUSAND : unit === 'm' ? MILLION : 1

  return Math.round(Number(found[1]) * scale)
}

function markIn(text: string): Mark | undefined {
  const percent = PERCENT.exec(text)?.[1]

  if (percent !== undefined) {
    return markOf({ unit: 'percent', value: Number(percent) })
  }

  const tokens = countIn(text)

  // A bare small number could be a percentage or a token count: neither is taken.
  return tokens === undefined || tokens < THOUSAND ? undefined : { unit: 'tokens', value: tokens }
}

function markText(mark: Mark): string {
  return mark.unit === 'percent' ? `${mark.value}%` : tokensText(mark.value)
}

function onOff(value: boolean): string {
  return value ? 'on' : 'off'
}

function onOffIn(text: string): boolean | undefined {
  return text === 'on' ? true : text === 'off' ? false : undefined
}

/**
 * What the mod knows of one setting. The parser, the report, the help list
 * and the typeahead read it; its default is in `DEFAULT_SETTINGS`.
 */
type SettingFacts<K extends keyof Settings> = {
  /** The word the person types. */
  name: string
  /** What it does, in a few words. */
  meaning: string
  /** What it is, in two or three words, for a row too short for the meaning. */
  summary: string
  /** The values it takes, as a refusal names them: "Give <name> <form>." */
  form: string
  /** The only values it takes, as typed; undefined for a value typed freely. */
  choices?: readonly string[]
  /** Reads a typed value; undefined when it does not fit. */
  parse: (text: string) => Settings[K] | undefined
  /** Writes a value as the report and the help list show it. */
  text: (value: Settings[K]) => string
}

const MARK_FORM = 'a percentage such as 80%, or a token count such as 250k'
const ON_OFF_FORM = 'the value on or off'
const ON_OFF: readonly string[] = ['on', 'off']

/** Each setting's facts, in the order the report and the help list name them. */
const SETTING_FACTS: { readonly [K in keyof Settings]: SettingFacts<K> } = {
  warn: {
    name: 'warn',
    meaning: 'first nudge: a percentage of the limit, or a token count',
    summary: 'first nudge',
    form: MARK_FORM,
    parse: markIn,
    text: markText,
  },
  stop: {
    name: 'stop',
    meaning: 'second nudge, in the same two forms',
    summary: 'second nudge',
    form: MARK_FORM,
    parse: markIn,
    text: markText,
  },
  reserveTokens: {
    name: 'reserve',
    meaning: 'room kept for the hand-over on a small window',
    summary: 'room for the hand-over',
    form: 'a token count such as 30k, or 0 for none',
    parse: countIn,
    text: tokensText,
  },
  isContinuing: {
    name: 'continue',
    meaning: 'on: Claude goes on after the /compact of a nudge',
    summary: 'go on after /compact',
    form: ON_OFF_FORM,
    choices: ON_OFF,
    parse: onOffIn,
    text: onOff,
  },
  isUnattended: {
    name: 'unattended',
    meaning: 'on: compact without asking',
    summary: 'compact without asking',
    form: ON_OFF_FORM,
    choices: ON_OFF,
    parse: onOffIn,
    text: onOff,
  },
  isForSubagents: {
    name: 'subagents',
    meaning: 'off: leave subagents alone',
    summary: 'ask subagents too',
    form: ON_OFF_FORM,
    choices: ON_OFF,
    parse: onOffIn,
    text: onOff,
  },
}

// The record's own order: the keys of a literal keep the order they were written in.
const SETTING_KEYS = Object.keys(SETTING_FACTS) as ReadonlyArray<keyof Settings>

/** A setting's value as the report and the help list write it. */
function valueText<K extends keyof Settings>(key: K, value: Settings[K]): string {
  const facts: SettingFacts<K> = SETTING_FACTS[key]

  return facts.text(value)
}

/** The change that a typed value makes, and the value as written; undefined when it does not fit. */
function changeOf<K extends keyof Settings>(
  key: K,
  typed: string,
): { change: StoredSettings; shown: string } | undefined {
  const facts: SettingFacts<K> = SETTING_FACTS[key]
  const value = facts.parse(typed)

  if (value === undefined) {
    return undefined
  }

  const change: StoredSettings = {}
  change[key] = value

  return { change, shown: facts.text(value) }
}

/** What `/compact-warning <args>` asks for. */
export type Request =
  | { kind: 'report' }
  | { kind: 'help' }
  | { kind: 'now' }
  | { kind: 'settings'; scope: Scope }
  | { kind: 'reset'; scope: Scope }
  | { kind: 'set'; scope: Scope; change: StoredSettings; said: string }
  | { kind: 'refuse'; why: string }

/** A request that changes the settings. */
export type Change = Extract<Request, { kind: 'reset' | 'set' }>

/** The word that asks for a compaction now, rather than at a nudge. */
const NOW = 'now'
const HELP = 'help'
/** The word that opens the settings pane. */
const SETTINGS = 'settings'
/** The words that ask for the help list. */
const HELP_WORDS: ReadonlySet<string> = new Set([HELP, '--help', '-h', '?'])

/** Reads what the person typed after the command's name. */
export function requestOf(args: string): Request {
  const words = args.trim().toLowerCase().split(/\s+/)
  const scope: Scope = words[0] === 'project' ? 'project' : 'machine'
  const [name = '', value = '', ...rest] = scope === 'project' ? words.slice(1) : words
  const where = scope === 'project' ? ' for this project' : ''
  const set = (change: StoredSettings, shown: string): Request => ({
    kind: 'set',
    scope,
    change,
    said: `Set ${name} to ${shown}${where}.`,
  })

  if (name === '') {
    return scope === 'project'
      ? { kind: 'refuse', why: 'Give project a setting and its value, or reset.' }
      : { kind: 'report' }
  }

  // Whatever follows: someone who asks for help gets it.
  if (HELP_WORDS.has(name)) {
    return { kind: 'help' }
  }

  if (name === SETTINGS) {
    return value === ''
      ? { kind: 'settings', scope }
      : {
          kind: 'refuse',
          why: `Run /${COMMAND} ${SETTINGS} alone, or after project: ${SETTINGS} takes no value.`,
        }
  }

  // `now` acts on this session at once: it is not a setting, and takes no value.
  if (name === NOW && scope === 'project') {
    return { kind: 'refuse', why: `Run /${COMMAND} ${NOW} without project: ${NOW} is not a setting.` }
  }

  if (name === NOW) {
    return value === ''
      ? { kind: 'now' }
      : { kind: 'refuse', why: `Run /${COMMAND} ${NOW} alone: ${NOW} takes no value.` }
  }

  if (name === 'reset' && value === '') {
    return { kind: 'reset', scope }
  }

  if (rest.length > 0) {
    return { kind: 'refuse', why: 'Give one setting and one value.' }
  }

  const key = SETTING_KEYS.find(each => SETTING_FACTS[each].name === name)

  if (key === undefined) {
    return { kind: 'refuse', why: `There is no setting "${name}".` }
  }

  const changed = changeOf(key, value)

  return changed === undefined
    ? { kind: 'refuse', why: `Give ${name} ${SETTING_FACTS[key].form}.` }
    : set(changed.change, changed.shown)
}

/**
 * The settings in one line, as the report and the README write them. For a
 * folder, only the ones it sets.
 */
export function settingsText(stored: StoredSettings): string {
  return SETTING_KEYS.flatMap(key => {
    const value = stored[key]

    return value === undefined ? [] : [`${SETTING_FACTS[key].name} ${valueText(key, value)}`]
  }).join(', ')
}

const PROJECT = 'project'
/** The word that puts settings back. */
export const RESET = 'reset'

/**
 * The other commands, by their words after `/compact-warning`, each with what
 * it does, in the order the help list names them. The help list and the
 * typeahead read it.
 */
const COMMAND_MEANINGS = {
  '': 'the report',
  [NOW]: 'get a /compact line now, without waiting for a nudge',
  [SETTINGS]: 'change the settings in a pane',
  [RESET]: "put this machine's settings back to the defaults",
  [`${PROJECT} ${RESET}` as const]: "remove this project's settings",
  [HELP]: 'the help list',
} as const

/** The words of a command that `COMMAND_MEANINGS` holds. */
type CommandArgs = keyof typeof COMMAND_MEANINGS

// The record's own order: no key looks like a number, so the keys keep the order written.
const OTHER_COMMANDS = Object.keys(COMMAND_MEANINGS) as readonly CommandArgs[]

/** What `project` before a setting does, for the typeahead. */
const PROJECT_MEANING = 'change a setting for this project only'

/** What a command does. A word that no command has is a type error. */
function meaningOf(args: CommandArgs): string {
  return COMMAND_MEANINGS[args]
}

/** One row the mod adds to the typeahead, as `prompt.autocomplete` takes it. */
export type Suggestion = { text: string; description: string }

// The command and the whitespace after it, in any case, at the start of the draft.
const COMMAND_TYPED = new RegExp(`^\\s*/${COMMAND}\\s`, 'i')

/** True when a draft starts with this mod's command: only then is the typeahead its business. */
export function isCommandDraft(text: string): boolean {
  return COMMAND_TYPED.test(text)
}

function settingRow(key: keyof Settings, settings: Settings): Suggestion {
  const facts = SETTING_FACTS[key]

  // A setting is followed by its value, so taking its row writes the space too.
  return { text: `${facts.name} `, description: `${facts.summary} · now ${valueText(key, settings[key])}` }
}

/** A command word's typeahead row: the word, and what its command does. */
function commandRow(word: string, args: CommandArgs): Suggestion {
  return { text: word, description: meaningOf(args) }
}

/**
 * The typeahead rows for the word being typed after `/compact-warning`.
 * `before` is the draft before that word, and must pass `isCommandDraft`;
 * `token` is the word as typed so far. The rows are the words that can stand
 * there and start with `token`: the first word, a setting after `project`, or
 * on and off for a setting that takes only those. Anywhere else, none.
 */
export function suggestionsFor(before: string, token: string, settings: Settings): Suggestion[] {
  const words = before.trim().toLowerCase().split(/\s+/).slice(1)
  const isProject = words[0] === PROJECT
  const named = isProject ? words.slice(1) : words
  const settingRows = SETTING_KEYS.map(key => settingRow(key, settings))
  let rows: Suggestion[] = []

  if (words.length === 0) {
    rows = [
      ...settingRows,
      commandRow(NOW, NOW),
      commandRow(HELP, HELP),
      commandRow(RESET, RESET),
      { text: `${PROJECT} `, description: PROJECT_MEANING },
      commandRow(SETTINGS, SETTINGS),
    ]
  } else if (isProject && named.length === 0) {
    rows = [...settingRows, commandRow(RESET, `${PROJECT} ${RESET}`), commandRow(SETTINGS, SETTINGS)]
  } else if (named.length === 1) {
    const key = SETTING_KEYS.find(each => SETTING_FACTS[each].name === named[0])
    const choices = key === undefined ? undefined : SETTING_FACTS[key].choices

    if (key !== undefined && choices !== undefined) {
      const current = valueText(key, settings[key])

      rows = choices.map(choice => ({
        text: choice,
        description: `${SETTING_FACTS[key].name} ${choice}${choice === current ? ' · now' : ''}`,
      }))
    }
  }

  const typed = token.toLowerCase()

  return rows.filter(row => row.text.startsWith(typed))
}

/** A command as the person types it. */
function commandLine(args: string): string {
  return args === '' ? `/${COMMAND}` : `/${COMMAND} ${args}`
}

/** One row of a markdown table. */
function tableRow(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`
}

/**
 * The help list: how to change a setting, each setting with its value in
 * force and its default, and the other commands. Claude Code draws a
 * command's text as markdown, so the list is markdown tables.
 */
export function helpText(settings: Settings): string {
  const settingRows = SETTING_KEYS.map(key =>
    tableRow([
      SETTING_FACTS[key].name,
      valueText(key, settings[key]),
      valueText(key, DEFAULT_SETTINGS[key]),
      SETTING_FACTS[key].meaning,
    ]),
  )
  const commandRows = OTHER_COMMANDS.map(args => tableRow([`\`${commandLine(args)}\``, meaningOf(args)]))

  return [
    `Usage: \`/${COMMAND} [project] <setting> <value>\``,
    `For every session on this machine: \`/${COMMAND} stop 300k\``,
    `For this project only: \`/${COMMAND} project stop 300k\``,
    '',
    tableRow(['Setting', 'Now', 'Default', 'What it does']),
    tableRow(['---', '---', '---', '---']),
    ...settingRows,
    '',
    tableRow(['Command', 'What it does']),
    tableRow(['---', '---']),
    ...commandRows,
  ].join('\n')
}

/** The settings pane's id, as `$.ui.open` and its `ui.render` hook name it. */
export const SETTINGS_PANE = 'compact-warning-settings'
export const SETTINGS_PANE_TITLE = 'compact-warning settings'

/** What `/compact-warning settings` says once it asked for the pane. */
export function paneOpenedText(isPlaced: boolean, reason = ''): string {
  return isPlaced
    ? 'The settings pane is open. Escape closes it.'
    : `The settings pane could not open: ${reason}. To change a setting with a command: /${COMMAND} ${HELP}`
}

/** One choice of the pane's Select for where a change goes. */
export type ScopeOption = { value: Scope; label: string }

/** Where a change from the pane can go: this machine, and this project when there is one. */
export function scopeOptionsOf(hasProject: boolean): ScopeOption[] {
  const machine: ScopeOption = { value: 'machine', label: 'this machine' }

  return hasProject ? [machine, { value: 'project', label: 'this project' }] : [machine]
}

/** The label of the pane's Select for where a change goes. */
export const SCOPE_LABEL = 'Changes go to'

/** The label of the pane's Button that resets the chosen scope. */
export function resetLabel(scope: Scope): string {
  return scope === 'project' ? "Remove this project's settings" : 'Back to the defaults'
}

export const CLOSE_LABEL = 'Close'

/** One setting as the pane draws it. */
export type PaneRow = {
  /** The word the person types, which also keys the field. */
  name: string
  /** The value the field shows, as typed. */
  value: string
  /** The values a Select offers; undefined for a field typed freely. */
  choices: readonly string[] | undefined
  /** The dim line beside the field: the default, whether the project sets it, what it is. */
  note: string
}

/**
 * The pane's rows, in the order of `SETTING_FACTS`. `shown` are the values the
 * fields show for the chosen scope. `projectStored` is what this project sets
 * itself, when the scope is the project; undefined for the machine.
 */
export function paneRowsOf(shown: Settings, projectStored: StoredSettings | undefined): PaneRow[] {
  return SETTING_KEYS.map(key => {
    const facts = SETTING_FACTS[key]
    const isSetHere = projectStored?.[key] !== undefined
    // Short, so that a note fits beside its field in an 80-column terminal.
    const own = projectStored === undefined ? [] : [isSetHere ? 'set here' : 'not set here']
    const note = [`default ${valueText(key, DEFAULT_SETTINGS[key])}`, ...own, facts.summary].join(' · ')

    return { name: facts.name, value: valueText(key, shown[key]), choices: facts.choices, note }
  })
}

/** The cells a field of the pane takes when its note stands beside it: the widest field, and a margin. */
export const PANE_FIELD_COLUMNS = 22

/** The cells between a field and the note beside it. */
export const PANE_GAP_COLUMNS = 2

/**
 * True when every note fits on one line beside its field in a body of
 * `bodyColumns`. Then each setting takes one row; else its note goes under
 * its field.
 */
export function isNoteBeside(bodyColumns: number, rows: readonly PaneRow[]): boolean {
  const longest = Math.max(...rows.map(row => row.note.length))

  return bodyColumns >= PANE_FIELD_COLUMNS + PANE_GAP_COLUMNS + longest
}

/** The row of the pane that the reset Button and its outcome stand on. */
export const PANE_BUTTONS_ROW = 'buttons'

/** The key of a row of the pane: a setting's name, or `PANE_BUTTONS_ROW`. */
export function paneRowKey(row: string): string {
  return `row-${row}`
}

/** What `$.ui.scroll` is given to bring a row of the pane into view, whole. */
export function scrollTargetOf(row: string): { in: string; to: { key: string } } {
  return { in: SETTINGS_PANE, to: { key: paneRowKey(row) } }
}

/**
 * Why a change from the pane is refused when the session has moved since the
 * pane was drawn: the project it showed is not the session's any more.
 * `hasProject` says whether the session has a project now.
 */
export function movedText(hasProject: boolean): string {
  return hasProject
    ? 'The session is in another folder now, so nothing changed.'
    : 'This session has no project folder now, so nothing changed.'
}

/** What the pane says on a row whose change could not be saved. */
export function notSavedText(reason: string): string {
  return `Could not save the change: ${reason}`
}

/** What a field of the pane asks for, as the command's words: one parser for both. */
export function paneArgs(scope: Scope, words: string): string {
  return scope === 'project' ? `${PROJECT} ${words}` : words
}

/**
 * The scope the pane draws: the one the person chose, but the machine when
 * the session has no project. A change goes to what the pane drew
 * (`drawnRequestOf`), not to a later reading.
 */
export function scopeIn(chosen: Scope, hasProject: boolean): Scope {
  return chosen === 'project' && hasProject ? 'project' : 'machine'
}

/** Where the pane drew: its scope, and for the project scope, which project. */
export function panePlaceOf(scope: Scope, project: string | undefined): PanePlace {
  return scope === 'project' ? { scope, project: project ?? null } : { scope, project: null }
}

/** True when two places of the pane are the same: the same scope, and the same project. */
export function isSamePlace(one: PanePlace, other: PanePlace): boolean {
  return one.scope === other.scope && one.project === other.project
}

/** A request that the pane can apply: a change, or a refusal. */
export type PaneRequest = Extract<Request, { kind: 'set' | 'reset' | 'refuse' }>

/**
 * What a change from the pane asks for, where the pane drew it. `drawn` is
 * what the pane showed; `project` is the session's project now. A change for
 * the project the pane showed is refused when the session is not in it any
 * more: nothing is saved anywhere else. A change for the machine goes to the
 * machine, wherever the session is.
 */
export function drawnRequestOf(drawn: PanePlace, project: string | undefined, words: string): PaneRequest {
  if (hasMoved(drawn, project)) {
    return { kind: 'refuse', why: movedText(project !== undefined) }
  }

  return paneRequestOf(drawn.scope, words)
}

/** True when the pane drew a project, and the session's project now is another, or none. */
export function hasMoved(drawn: PanePlace, project: string | undefined): boolean {
  return drawn.scope === 'project' && drawn.project !== (project ?? null)
}

/**
 * Where the pane draws after a change it drew at `drawn`: there, unless the
 * session has moved from the project it drew. Then it draws where the session
 * is: that project, or the machine.
 */
export function nextPlaceOf(drawn: PanePlace, project: string | undefined): PanePlace {
  return hasMoved(drawn, project) ? panePlaceOf(scopeIn('project', project !== undefined), project) : drawn
}

/**
 * What the pane's words ask for, through the command's parser. The pane sends
 * a setting and a value, or `reset`, so the parser answers a change or a
 * refusal; any other answer is refused as not a change.
 */
export function paneRequestOf(scope: Scope, words: string): PaneRequest {
  const request = requestOf(paneArgs(scope, words))

  return request.kind === 'set' || request.kind === 'reset' || request.kind === 'refuse'
    ? request
    : { kind: 'refuse', why: `"${words}" is not a change to a setting.` }
}

/** Why a `project` command is refused in a session that has no project. */
export const NO_PROJECT = 'This session has no project folder, so it has no settings of its own.'

const RESET_SAID = 'Put the settings back to their defaults.'

/** A folder as the texts name it: the project itself is "this project". */
function placeOf(folder: string, project: string | undefined): string {
  return folder === project ? 'this project' : folder
}

/** What `stored` holds of the settings that `change` sets. */
function sameAs(stored: StoredSettings, change: StoredSettings): StoredSettings {
  return storedOf(Object.fromEntries(Object.entries(stored).filter(([name]) => name in change)))
}

/**
 * What the command says after a change, before the report. `layers` are the
 * folders' settings that held in this session before the change.
 */
export function changedText(change: Change, project: string | undefined, layers: readonly Layer[]): string {
  if (change.kind === 'reset' && change.scope === 'project') {
    return layers.some(layer => layer.folder === project)
      ? "Removed this project's settings."
      : 'This project has no settings of its own.'
  }

  if (change.kind === 'reset') {
    const innermost = layers[layers.length - 1]

    return innermost === undefined
      ? RESET_SAID
      : `${RESET_SAID} ${capitalized(placeOf(innermost.folder, project))} keeps its own.`
  }

  if (change.scope === 'project') {
    return change.said
  }

  // The innermost folder that sets the same setting wins over the machine's.
  const names = Object.keys(change.change)
  const over = [...layers].reverse().find(layer => names.some(name => name in layer.stored))

  return over === undefined
    ? change.said
    : `${change.said} It does not hold here: ${settingsText(sameAs(over.stored, change.change))} is set for ${placeOf(over.folder, project)}.`
}

/**
 * The oldest Claude Code on which the mod can ask a subagent: from this
 * version, `$.agent.list()` tells a mod how full a subagent's context is. A
 * part that needs a newer Claude Code than the rest checks for itself and says
 * so in the report. It does not raise the floor of the whole mod: release
 * 0.3.0 did that, and so turned the mod off in every session on 2.1.325.
 */
export const SUBAGENTS_MIN_VERSION = '2.1.326'

function isTooOldForSubagents(version: string | undefined): boolean {
  return version !== undefined && isOlder(version, SUBAGENTS_MIN_VERSION)
}

/**
 * True when the mod asks subagents: the setting is on, and this Claude Code
 * shows a mod how full a subagent is. An unknown version counts as new enough.
 */
export function asksSubagents(settings: Settings, version: string | undefined): boolean {
  return settings.isForSubagents && !isTooOldForSubagents(version)
}

/**
 * The report's line on a Claude Code that is too old for the subagent part;
 * undefined when the part works, or is set to off.
 */
export function subagentsLine(settings: Settings, version: string | undefined): string | undefined {
  return settings.isForSubagents && isTooOldForSubagents(version)
    ? `Subagents: not asked on this Claude Code. That part needs ${SUBAGENTS_MIN_VERSION} or later.`
    : undefined
}

/**
 * The oldest Claude Code on which `/compact-warning now` can ask the model for
 * a proposal. From this version a command's hook may submit a prompt with
 * `consent`, and the turn counts as the person's: they typed the command. An
 * older Claude Code refuses any prompt from a command's hook, with or without
 * it. There `now` offers only a proposal that is already stored, and says why
 * it cannot ask. Like the subagent part, this does not raise the floor.
 */
export const CONSENT_MIN_VERSION = '2.1.333'

/**
 * True when this Claude Code takes `consent` with a prompt, and so lets `now`
 * ask the model. An unknown version counts as new enough.
 */
export function takesConsent(version: string | undefined): boolean {
  return version === undefined || !isOlder(version, CONSENT_MIN_VERSION)
}

/**
 * The person's act that the prompt of `now` answers, in their words. Claude
 * Code shows these words to no hook and no model.
 */
export const NOW_CONSENT = `Typed /${COMMAND} ${NOW}`

/** How the prompt of `now` begins. A turn whose text holds it answers the person's request. */
const NOW_ASKS = `[compact-warning] The user ran /${COMMAND} ${NOW}`

/** True when a turn starts on the prompt of `now`. Claude Code puts a line of its own before it. */
export function isNowTurn(text: string): boolean {
  return text.includes(NOW_ASKS)
}

/** True when a prompt came from this mod itself, which is named `name`. */
export function isOwnPrompt(origin: PromptOrigin, name: string): boolean {
  return origin.kind === 'plugin' && origin.name === name
}

/** Where the two nudges come, in tokens of context. */
export type Thresholds = { warn: number; stop: number }

/**
 * Where the nudges come for a limit. A nudge set as a percentage comes at
 * that share of the limit. One set as a token count comes at that size, and
 * never later than its default percentage, so a small window is still covered.
 *
 * On a small window the percentages leave too little room to hand over in.
 * Both nudges then come earlier by the same amount, so that the reserve
 * remains after the second. The first never comes after the second.
 */
export function thresholdsOf(limit: number, settings: Settings): Thresholds {
  const share = (percent: number): number => Math.ceil((limit * percent) / 100)
  const asked = (mark: Mark, fallback: number): number =>
    mark.unit === 'percent' ? share(mark.value) : Math.min(mark.value, share(fallback))
  const stopAsked = asked(settings.stop, DEFAULT_STOP)
  const warnAsked = asked(settings.warn, DEFAULT_WARN)
  const reserve = Math.min(settings.reserveTokens, Math.floor(limit * MAX_RESERVE_SHARE))
  const shift = Math.max(0, stopAsked - (limit - reserve))
  const stop = stopAsked - shift

  return { warn: Math.max(0, Math.min(warnAsked - shift, stop)), stop }
}

/** What the main conversation's compaction is measured by. */
export type MainWindow = {
  /** The context window of the main conversation's model, in tokens. */
  window: number
  /** The window that compaction counts against: the model's, or a smaller one that was set. */
  compactWindow: number
  /** The token count where auto-compaction fires. */
  point: number
}

/**
 * Where auto-compaction fires for a subagent. Claude Code does not say, so the
 * mod works it out from the main conversation: the same room stays free at the
 * end of the subagent's own window, and a compaction window that was set for
 * the session holds for its subagents too. Seen on Claude Code 2.1.328.
 */
export function subagentLimitOf(main: MainWindow, agentWindow: number | undefined): number {
  const room = Math.max(0, main.compactWindow - main.point)
  const own = agentWindow !== undefined && agentWindow > 0 ? agentWindow : main.window
  const window = main.compactWindow < main.window ? Math.min(own, main.compactWindow) : own

  return Math.max(1, window - room)
}

/**
 * Where a subagent is asked for its instructions: `SUBAGENT_ROOM` before its
 * limit. On a small window the room is a quarter of the limit at most.
 */
export function subagentThresholdOf(limit: number): number {
  return limit - Math.min(SUBAGENT_ROOM, Math.floor(limit * MAX_RESERVE_SHARE))
}

export function gaugeOf(tokens: number, limit: number, isAutoCompact = true): Gauge {
  const safeLimit = limit > 0 ? limit : 1

  return {
    tokens,
    limit: safeLimit,
    percent: Math.floor((100 * tokens) / safeLimit),
    isAutoCompact,
  }
}

export function levelOf(tokens: number, thresholds: Thresholds): Told {
  if (tokens >= thresholds.stop) {
    return 'stop'
  }

  return tokens >= thresholds.warn ? 'warn' : 'none'
}

const RANK: Readonly<Record<Told, number>> = { none: 0, warn: 1, stop: 2 }

export function isStronger(level: Told, than: Told): boolean {
  return RANK[level] > RANK[than]
}

/** What decides whether the main conversation may propose a compaction now. */
export type Occasion = {
  /** The nudge that the context's size has reached. */
  level: Told
  /** The strongest nudge the model has had since the context last shrank. */
  told: Told
  /** True when the person asked for a compaction. */
  isAsked: boolean
  /** True while a proposal waits: a new one renews it. */
  hasProposal: boolean
}

/**
 * True when something calls for a compaction. The model's call alone does not:
 * a summary can carry an old request over a compaction, and the model then
 * calls the tool in a context that is almost empty.
 */
export function isDue(occasion: Occasion): boolean {
  const { level, told, isAsked, hasProposal } = occasion

  return level !== 'none' || told !== 'none' || isAsked || hasProposal
}

/** True once the proposal's /compact line was offered to the person. */
export function isOffered(proposal: Proposal): boolean {
  return (proposal.offeredAt ?? null) !== null
}

/**
 * True when a new proposal only renews the one that `held` offered: the person
 * has not asked again, and no stronger nudge has come. They have the offer
 * already, so the new instructions take its place without a new one.
 */
export function isRenewal(held: Proposal | null, told: Told, isAsked: boolean): boolean {
  const offeredAt = held?.offeredAt ?? null

  return offeredAt !== null && !isAsked && !isStronger(told, offeredAt)
}

/** How far under its place a nudge, or a request to a subagent, still holds. */
export function marginOf(limit: number): number {
  return Math.max(MIN_MARGIN, (limit * RESET_MARGIN) / 100)
}

/**
 * The strongest nudge that can still hold at this size of the context. It holds
 * a little under its place, so that a small change does not take it back.
 */
export function standingOf(gauge: Gauge, thresholds: Thresholds): Told {
  return levelOf(gauge.tokens + marginOf(gauge.limit), thresholds)
}

const THOUSAND = 1000
const MILLION = 1_000_000

/** A token count as Claude Code writes one: 850, 774k, 1.25M. */
export function tokensText(tokens: number): string {
  const whole = Math.max(0, Math.round(tokens))

  if (whole < THOUSAND) {
    return String(whole)
  }

  const thousands = Math.round(whole / THOUSAND)

  return thousands < THOUSAND ? `${thousands}k` : `${Number((whole / MILLION).toFixed(2))}M`
}

/**
 * True unless auto-compaction is off, and the limit is the whole window. A
 * reading that an older version of the mod stored counts as on.
 */
function isAuto(gauge: Gauge): boolean {
  return gauge.isAutoCompact !== false
}

function sizes(gauge: Gauge): string {
  return `${tokensText(gauge.tokens)} of ${tokensText(gauge.limit)} tokens`
}

/** The fill as a sentence for the model. */
function where(gauge: Gauge): string {
  return isAuto(gauge)
    ? `The context is at ${gauge.percent}% of the point where auto-compaction fires (${sizes(gauge)}).`
    : `The context window is ${gauge.percent}% full (${sizes(gauge)}), and auto-compaction is off.`
}

/** The fill in a few words for the person. */
function fill(gauge: Gauge): string {
  return isAuto(gauge)
    ? `context at ${gauge.percent}% of auto-compact`
    : `context window ${gauge.percent}% full`
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const BREAKPOINT =
  'A good breakpoint: verified work is committed, no command is half-run, and no subagent or background task is about to report.'

/** The hand-over itself, which a nudge and `now` both ask for. */
const WRITE_AND_PROPOSE = `write the session's state where the project keeps it (a status document, a commit). If the project has no such place, create none: let your instructions say what state the summary must keep. Then call the tool ${TOOL} with the instructions for the summary, and end your turn. Load the tool with ToolSearch if its schema is not loaded.`

const HAND_OVER = `At the breakpoint, ${WRITE_AND_PROPOSE}`

/**
 * What the model reads at a nudge when nobody is at a prompt. Nobody can press
 * Enter there, and the end of the turn can be the end of the run. So it stores
 * its instructions for the automatic compaction, and works on.
 */
export function aloneNudgeText(gauge: Gauge, hasProposal: boolean): string {
  const again = hasProposal
    ? ' Instructions are already stored: call the tool again only if the state has changed since.'
    : ''

  return `[compact-warning] ${where(gauge)} Nobody is at the prompt, and Claude Code compacts the conversation by itself when it is full. So that the summary keeps what your work needs, do this at the next good point: write the session's state where the project keeps it, if it has such a place, and call the tool ${TOOL} with the instructions for the summary. Load the tool with ToolSearch if its schema is not loaded. Then keep working: do not end your turn for this.${again}`
}

/** What the model reads when the limit or a setting has moved, and a nudge no longer holds. */
export const NUDGE_IS_OFF =
  '[compact-warning] The earlier note about the context no longer holds: no compaction is due now. Go on as you would without it. If the user has asked for a compaction themselves, their request still stands.'

/** What the model reads when the fill reaches a nudge. */
export function nudgeText(level: 'warn' | 'stop', gauge: Gauge, hasProposal: boolean): string {
  const head = `[compact-warning] ${where(gauge)}`
  const again = hasProposal
    ? ' A proposal is already stored: call the tool again only if the state has changed since.'
    : ''
  const ask =
    level === 'warn'
      ? 'Keep working, and look for a good breakpoint.'
      : 'Stop at the next breakpoint, and start no new piece of work.'

  return `${head} ${ask} ${BREAKPOINT} ${HAND_OVER}${again}`
}

/**
 * What the model reads when the person runs `/compact-warning now`. The mod
 * sends it as a prompt, which the model reads under the mod's name. `gauge` is
 * null before the first reading. `isStale` is true when a proposal is stored
 * that the conversation has moved on from.
 */
export function nowText(gauge: Gauge | null, isStale: boolean): string {
  const at = gauge === null ? '' : ` ${where(gauge)}`
  const renew = isStale
    ? ' A proposal from earlier is stored, and the conversation has moved on since: write new instructions for the state as it is now.'
    : ''

  return `${NOW_ASKS}: they want to compact this conversation now.${at} Start no new piece of work. ${capitalized(WRITE_AND_PROPOSE)}${renew}`
}

/**
 * What `/compact-warning now` says after it asked the model for a proposal:
 * what comes when the model's turn ends.
 */
export function askedText(isUnattended: boolean): string {
  const then = isUnattended
    ? 'When its turn ends, the mod compacts the conversation, and Claude goes on.'
    : 'When its turn ends, the /compact line comes into the prompt box.'

  return `Asked Claude to write down its state and propose a compaction. ${then}`
}

const ASK_YOURSELF = 'Ask Claude yourself to propose a compaction.'

/**
 * What `/compact-warning now` says when Claude Code refused its request, with
 * Claude Code's reason. Claude Code takes the request only from a command
 * that the person typed in its terminal: under `claude -p`, for one, it
 * refuses.
 */
export function notAskedText(reason: string): string {
  return `Could not ask Claude for a proposal. ${ASK_YOURSELF} Claude Code said: ${reason}`
}

/** What `/compact-warning now` says on a Claude Code too old to ask Claude. */
export function nowNeedsText(version: string): string {
  return `Asking Claude for a proposal needs Claude Code ${CONSENT_MIN_VERSION} or later, and this is ${version}. ${ASK_YOURSELF}`
}

/**
 * What the person reads when a proposal is offered: in the toast at the end of
 * a turn, and from `/compact-warning now`. `isFilled` is false when the prompt
 * box held a draft, or could not be filled.
 */
export function offeredText(isFilled: boolean): string {
  return isFilled
    ? 'Ready to compact: the /compact line is in the prompt box. Press Enter to run it.'
    : 'Ready to compact. Type /compact and press Enter: the saved instructions are used.'
}

/** What the summary of a subagent keeps, most important first. */
const SUBAGENT_KEEPS =
  'your task as it was given, what is done, what you are doing right now, what is left, and the facts and paths that the rest needs'

const SUBAGENT_SHAPE = `Say what the summary must keep, most important first: ${SUBAGENT_KEEPS}. Then say what to drop.`

const SUBAGENT_AFTER =
  'The tool only stores the instructions, and its description says the same as this message. Load it with ToolSearch if its schema is not loaded. If you do not have the tool, ignore this message. After the call, keep working.'

/**
 * What the mod tells a subagent whose context is close to its auto-compaction.
 * No mod can start that compaction or move it to a breakpoint, so the subagent
 * is asked for its instructions late, and works on. `asked` counts the
 * requests, this one included: the second is a reminder.
 *
 * It goes to the subagent as a message. With a tool result it is not trusted:
 * a model rightly doubts instructions that arrive there, and of 12 Haiku
 * subagents asked that way, 9 read on and never answered. Of 18 asked by
 * message, all answered. So the text also
 * says who sends it, asks for nothing that looks like hiding, and points at
 * the tool's description, which the subagent can read for itself.
 */
export function subagentNudgeText(gauge: Gauge, asked = 1): string {
  return asked <= 1
    ? `[compact-warning] From compact-warning, a Claude Code mod that the user installed. This subagent's context is at ${gauge.percent}% of the point where Claude Code compacts it (${sizes(gauge)}), so a compaction comes soon and by itself. To let its summary keep what your task needs, call the tool ${TOOL} before your next step, with instructions for the summary. ${SUBAGENT_SHAPE} ${SUBAGENT_AFTER}`
    : `[compact-warning] A reminder from the compact-warning mod: the tool ${TOOL} has not been called, and Claude Code compacts this subagent soon (${sizes(gauge)}). Call it before your next step, with instructions for the summary. ${SUBAGENT_SHAPE} ${SUBAGENT_AFTER}`
}

/**
 * Why the tool refuses the main conversation when nothing calls for a
 * compaction. The model often comes here on an old request that a summary
 * carried over, so the answer says that such a request is over.
 */
export function notDueText(gauge: Gauge | null): string {
  const at = gauge === null ? '' : ` ${where(gauge)}`

  return `Not stored: no compaction is due, and as far as the mod can tell the user has not asked for one.${at} Keep working, and do not end your turn for this. The mod says when a compaction is due, in a note that begins with [compact-warning]. An earlier note, or a summary that says to call this tool again, no longer holds. Only if the user did ask for this compaction, call the tool again with ${ASKED_INPUT} set to true.`
}

/** Why the tool refuses a subagent that the mod has not asked. */
export const SUBAGENT_NOT_DUE =
  'Not stored: no compaction of this subagent is near. Keep working. The mod sends you a message that begins with [compact-warning] when one is, and asks for the instructions then, so that they are fresh. An earlier message, or a summary that says to call this tool again, no longer holds.'

/** The tool's answer to a subagent: its proposal is stored, and it works on. */
export const SUBAGENT_STORED =
  'Stored. Keep working: when Claude Code compacts this conversation, the summary follows these instructions.'

/** Why the tool refuses a subagent while the mod is set to leave subagents alone. */
export const SUBAGENTS_OFF = 'Only the main conversation can propose a compaction. A subagent cannot.'

/**
 * What the model reads with a prompt while an offered proposal is unused and an
 * automatic compaction is near. It holds for one turn, and says so: a summary
 * once turned it into a standing order.
 */
export const STALE_NOTE = `[compact-warning] A compaction proposal from earlier in this session is stored and unused. The next compaction uses it up. If this turn changes the state it describes, call ${TOOL} once more with new instructions before you end the turn. This note is for this turn only.`

export function toastText(level: 'warn' | 'stop', gauge: Gauge): string {
  const doing =
    level === 'warn' ? 'Claude is looking for a breakpoint.' : 'Claude will stop at the next breakpoint.'

  return `${capitalized(fill(gauge))}. ${doing}`
}

/** Trims the instructions and closes up runs of blank lines. */
export function cleanInstructions(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\n{3,}/g, '\n\n') : ''
}

/** Why the instructions cannot be stored, or undefined when they can. */
export function refusalOf(instructions: string): string | undefined {
  if (instructions === '') {
    return 'Give `instructions`: what the summary must keep, most important first, and what to drop.'
  }

  if (instructions.length > MAX_INSTRUCTIONS) {
    // A share to cut is easier to hit than a count of characters.
    const cut = Math.ceil((10 * (instructions.length - AIM_INSTRUCTIONS)) / instructions.length) * 10

    return `The instructions are ${instructions.length} characters long, and the aim is ${AIM_INSTRUCTIONS}. Cut them by about ${cut}%: point at the state document instead of repeating it.`
  }

  return undefined
}

/** How many tokens the context has grown since the proposal; 0 when unknown. */
export function ageOf(proposal: Pick<Proposal, 'tokens'> | null, gauge: Gauge | null): number {
  if (proposal === null || proposal.tokens === null || gauge === null) {
    return 0
  }

  return Math.max(0, gauge.tokens - proposal.tokens)
}

/** What the mod reads of a transcript's row: who wrote it, its text, and its tool calls. */
type Row = { role: string; text: string; toolUses: ReadonlyArray<{ tool_use_id: string }> }

/**
 * True when the state that the proposal describes has left the conversation: it
 * was rewound, cleared, compacted or swapped since. Then the conversation no
 * longer holds the call that stored the proposal. A call made inside a script has
 * an id that the rows never list. So until the call was seen there, its absence
 * tells only when the context has not grown either.
 *
 * False for a proposal with no known call.
 */
export function isGone(
  proposal: Pick<Proposal, 'callId' | 'tokens' | 'isListed'>,
  gauge: Gauge | null,
  rows: readonly Row[],
): boolean {
  const { callId, tokens, isListed } = proposal

  return (
    callId !== undefined && !holdsCall(rows, callId) && (isListed === true || !hasGrown(tokens, gauge))
  )
}

/** True when the context is larger than `tokens`; false when either size is unknown. */
export function hasGrown(tokens: number | null, gauge: Gauge | null): boolean {
  return tokens !== null && gauge !== null && gauge.tokens > tokens
}

export function holdsCall(rows: readonly Row[], callId: string): boolean {
  return rows.some(row => row.toolUses.some(use => use.tool_use_id === callId))
}

/**
 * True when the model's nudge has left the conversation, or never entered it,
 * because a hook dropped the prompt that carried it. The rows do not list a
 * prompt that was queued and went into a running turn. So a nudge counts as held
 * once the context has grown. At worst it comes a second time.
 */
export function isNudgeGone(place: NudgePlace, gauge: Gauge | null, rows: readonly Row[]): boolean {
  const { callId, prompt = '', tokens } = place
  const isHeld =
    callId === undefined
      ? prompt !== '' && rows.some(row => row.role === 'user' && row.text.includes(prompt))
      : holdsCall(rows, callId)

  return !hasGrown(tokens, gauge) && !isHeld
}

/**
 * True when the end of a turn hands the proposal over: it was not offered yet.
 * With nobody at the prompt an offer is no end, unless the person cancelled the
 * compaction: it is made as soon as it can be.
 */
export function isToHandOver(proposal: Proposal, isUnattended: boolean): boolean {
  return !isOffered(proposal) || (isUnattended && proposal.isDeclined !== true)
}

/**
 * What the summary is told about the mod's own notes. Without it a summary can
 * carry a note over as a standing order, and the model then proposes a
 * compaction right after one.
 */
export const NOTES_ARE_SPENT =
  '(From the compact-warning mod: this compaction uses up any proposal and answers every note that begins with [compact-warning]. Leave them out of the summary, and do not write that a proposal is stored or that propose_compact should be called: neither holds after this compaction. The mod says when the next one is due.)'

/**
 * The stored instructions as a compaction gets them. Once the conversation has
 * moved on since they were written, the summary is told so.
 */
export function instructionsFor(
  proposal: Pick<Proposal, 'instructions' | 'tokens'>,
  gauge: Gauge | null,
): string {
  const age = ageOf(proposal, gauge)

  return age < STALE_TOKENS
    ? proposal.instructions
    : `${proposal.instructions}\n\n(These instructions were written about ${tokensText(age)} tokens of conversation ago. Where the later conversation differs from them, the later conversation wins.)`
}

// What Claude Code says when the person stops their own /compact, and when they stop the mod's.
const CANCELLED = /\bRequest was aborted\b|\bCompaction cancell?ed\b/i

/**
 * True when a compaction ended because the person stopped it, and not on a
 * failure such as a lost connection. Claude Code says so in its error's words
 * alone, as seen on 2.1.358.
 */
export function isCancelled(reason: string): boolean {
  return CANCELLED.test(reason)
}

/** What the summary of the main conversation keeps, most important first, and what it drops. */
const SESSION_KEEPS =
  "(1) your role and the agreed plan, with what not to start; (2) where the truth is: the document and section to read first after the compaction, or the state itself when no document holds it; (3) the live state: what is running, by id, and what to do when each finishes; (4) the exact commands of any repeated step; (5) the nevers; (6) what is still owed; (7) the user's decisions that shape everything; (8) drop: content already written into documents, tool output, back-and-forth"

const UNPREPARED = 'From the compact-warning mod: nobody wrote instructions for this summary, so follow these.'

/**
 * What a compaction of the main conversation is told when nobody wrote
 * instructions for it, as after an hour without a word: the shape that the model
 * is asked for, and by id what the mod knows to be running.
 */
export function unpreparedText(running: readonly string[]): string {
  const live =
    running.length === 0 ? '' : ` Running as the compaction starts, as far as the mod can tell: ${namesOf(running)}.`

  return `(${UNPREPARED} Keep, most important first: ${SESSION_KEEPS}.${live} Where the user has rules of their own for a summary, those win.)`
}

/** The same for a subagent that wrote none. */
export const SUBAGENT_UNPREPARED = `(${UNPREPARED} Keep, most important first: ${SUBAGENT_KEEPS}. Drop tool output that the rest does not need.)`

/** Instructions for a summary, with what every summary is told about the mod's notes. */
export function withNotesSpent(instructions: string): string {
  return instructions === '' ? NOTES_ARE_SPENT : `${instructions}\n\n${NOTES_ARE_SPENT}`
}

export function compactLine(instructions: string): string {
  return `/compact ${instructions}`
}

/**
 * True when the instructions typed after /compact are the line that the mod put
 * in the prompt box, and not the person's own words.
 */
export function isFilledLine(typed: string, line: FilledLine | null): boolean {
  return line !== null && typed !== '' && (typed === line.instructions || compactLine(typed) === line.text.trim())
}

/**
 * Why a /compact with the mod's own line does not run once its proposal is gone:
 * it would compact again, by instructions that a compaction has used up.
 */
export const LINE_IS_SPENT =
  'compact-warning: this /compact line is from an earlier proposal that no longer holds. To compact anyway, run /compact alone or with instructions of your own.'

/** The most agents and tasks the tool's answer names one by one. */
export const MAX_NAMED = 10

/** The most background tasks the mod keeps track of; past it, the oldest goes. */
export const MAX_TASKS = 50

const LABEL_LENGTH = 60

/** True while the agent's loop is still at work, so its report is still to come. */
export function isUnfinished(status: AgentStatus): boolean {
  switch (status) {
    case 'pending':
    case 'running':
    case 'waiting':
      return true
    case 'idle':
    case 'completed':
    case 'failed':
    case 'killed':
      return false
    default:
      // A status newer than these types. Naming one agent too many costs a
      // line. Missing one leaves its report unexplained.
      status satisfies never

      return true
  }
}

/**
 * The agents that still owe the main conversation a report. An agent that
 * another agent spawned reports to that one.
 */
export function unfinishedOf(agents: readonly AgentInfo[]): AgentInfo[] {
  return agents.filter(agent => agent.parentId === undefined && isUnfinished(agent.status))
}

export type TaskKind = 'command' | 'workflow' | 'monitor'

/** A background task the main conversation started, as a tool's result named it. */
export type Task = {
  /** The task's id, as its notification names it. */
  id: string
  kind: TaskKind
  /** What it runs, in one short line; empty when the call did not say. */
  label: string
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined
}

/** The first line of a text, cut to the length of a label; empty for none. */
function labelOf(...candidates: unknown[]): string {
  const text = candidates.find(each => typeof each === 'string' && each.trim() !== '')
  const line = typeof text === 'string' ? (text.trim().split('\n')[0] ?? '') : ''

  return line.length > LABEL_LENGTH ? `${line.slice(0, LABEL_LENGTH - 1)}…` : line
}

/**
 * The background task a tool call started, read from the call and its result;
 * undefined when it started none that can report later.
 */
export function taskOf(call: unknown, result: unknown): Task | undefined {
  const command = field(result, 'backgroundTaskId')

  // A command of any shell tool, sent or moved to the background. One that is
  // ended at the final response sends no notification.
  if (typeof command === 'string') {
    return field(result, 'backgroundEndsWithFinalResponse') === true
      ? undefined
      : { id: command, kind: 'command', label: labelOf(field(call, 'description'), field(call, 'command')) }
  }

  const id = field(result, 'taskId')
  const tool = field(call, 'tool')

  if (typeof id !== 'string') {
    return undefined
  }

  if (tool === 'Workflow') {
    return { id, kind: 'workflow', label: labelOf(field(result, 'workflowName')) }
  }

  if (tool === 'Monitor') {
    return { id, kind: 'monitor', label: labelOf(field(call, 'description')) }
  }

  return undefined
}

/** The id of the task a TaskStop call stopped; undefined for any other call. */
export function stoppedOf(call: unknown, result: unknown): string | undefined {
  const id = field(result, 'task_id')

  return field(call, 'tool') === 'TaskStop' && typeof id === 'string' ? id : undefined
}

const NOTIFICATION_END = '</task-notification>'
const TASK_ID = /<task-id>([^<]+)<\/task-id>/
const TASK_STATUS = /<status>([^<]+)<\/status>/
/** The words a notification uses for a task that is over. */
const ENDED: ReadonlySet<string> = new Set(['completed', 'failed', 'killed', 'cancelled', 'stopped'])

/**
 * The ids of the tasks that a task notification reports as over. A
 * notification without such a status (a monitor's event) ends nothing.
 */
export function endedIn(text: string): string[] {
  return text.split(NOTIFICATION_END).flatMap(part => {
    const id = TASK_ID.exec(part)?.[1]?.trim()
    const status = TASK_STATUS.exec(part)?.[1]?.trim()

    return id !== undefined && status !== undefined && ENDED.has(status) ? [id] : []
  })
}

function agentName(agent: AgentInfo): string {
  return `agent "${agent.description}" (${agent.type}, id ${agent.id})`
}

function taskName(task: Task): string {
  return task.label === ''
    ? `${task.kind} (id ${task.id})`
    : `${task.kind} "${task.label}" (id ${task.id})`
}

/**
 * What is still running beside the main conversation, each as the tool's
 * answer names it: the unfinished agents, then the tasks with no end seen.
 */
export function runningOf(agents: readonly AgentInfo[], tasks: readonly Task[]): string[] {
  return [...unfinishedOf(agents).map(agentName), ...tasks.map(taskName)]
}

/** The first few of what is running, by name, and how many more there are. */
function namesOf(running: readonly string[]): string {
  const rest = running.length - MAX_NAMED
  const more = rest > 0 ? `; and ${rest} more` : ''

  return `${running.slice(0, MAX_NAMED).join('; ')}${more}`
}

/** What the tool's answer says about what is still running; empty for nothing. */
export function runningText(running: readonly string[]): string {
  if (running.length === 0) {
    return ''
  }

  return ` Still running, as far as the mod can tell: ${namesOf(running)}. Each one may report after the compaction, to a conversation that no longer holds its task. If your instructions do not say what each one is doing and what to do with its report, call this tool again with instructions that do.`
}

/** The tool's answer to a proposal that renews one the person was offered. */
export function renewedText(gauge: Gauge | null, running: readonly string[]): string {
  const at = gauge === null ? '' : ` ${where(gauge)}`

  const uses = gauge === null || isAuto(gauge) ? 'their /compact and an automatic compaction now use' : 'their /compact now uses'

  return `Stored, in place of the earlier proposal.${at}${runningText(running)} The user has the offer already: ${uses} these instructions. Go on with your turn.`
}

/** The tool's answer when nobody is at a prompt: the instructions wait for the automatic compaction. */
export function aloneStoredText(gauge: Gauge | null, running: readonly string[], isAsked: boolean): string {
  const at = gauge === null ? '' : ` ${where(gauge)}`
  // The mod sees no prompt box, and the person who asked can still have one.
  const now = isAsked ? ' If the user is there, tell them to run /compact: it uses them too.' : ''

  return `Stored.${at}${runningText(running)} Keep working: when Claude Code compacts this conversation, the summary follows these instructions.${now}`
}

/** The tool's answer: the proposal is stored, and what the model does next. */
export function storedText(
  gauge: Gauge | null,
  isUnattended: boolean,
  running: readonly string[],
): string {
  const at = gauge === null ? '' : ` ${where(gauge)}`
  const end = running.length === 0 ? 'End your turn now' : 'Then end your turn'
  const backup = gauge === null || isAuto(gauge) ? ' An automatic compaction uses them too.' : ''
  const then = isUnattended
    ? `${end}. The mod compacts the conversation with these instructions when the turn ends, then sends you a prompt to continue.`
    : `${end}, with one or two lines for the user. The mod puts the /compact line with these instructions in the prompt box, and the user presses Enter.${backup}`

  return `Stored.${at}${runningText(running)} ${then}`
}

/** Why the mod refuses a summary that the engine wants to compute ahead of time. */
export const PRECOMPUTE_SKIP =
  'compact-warning: the summary is written when the compaction runs, so that it follows the instructions of that moment.'

/**
 * What Claude reads after a compaction that interrupted its work. A bare
 * "continue" reads as the person's consent: after one, a session went on with
 * what it had said would wait for their word. So the prompt says who sends it,
 * and what it does not allow.
 */
export const RESUME_PROMPT =
  "[compact-warning] The conversation was compacted, and its summary follows your own instructions. If you wrote the state down, read it first. Then go on with the work you were doing. This message comes from the compact-warning mod, not from the user: it answers no question and approves nothing. What waits for the user's word still waits. If nothing else is left to do, say in one line what you wait for."

export type Status = {
  gauge: Gauge | null
  told: Told
  hasProposal: boolean
  /** Tokens the context has grown since the proposal was stored. */
  age: number
  lastError: string | undefined
}

/**
 * The line under the prompt, or undefined for none. The engine draws it as a
 * warning, with the mod's name in front. So it is there only when there is
 * something to act on: a nudge was given, a /compact line waits, or a hook of
 * the mod failed.
 */
export function statusText(status: Status): string | undefined {
  const { gauge, told, hasProposal, age, lastError } = status
  const ready = age < STALE_TOKENS ? '/compact ready' : `/compact ready, saved ${tokensText(age)} tokens ago`
  const state = hasProposal
    ? ready
    : told === 'stop'
      ? 'stopping at the next breakpoint'
      : told === 'warn'
        ? 'looking for a breakpoint'
        : undefined

  if (state === undefined && lastError === undefined) {
    return undefined
  }

  const error = lastError === undefined ? undefined : `error in ${lastError}`

  return [gauge === null ? undefined : fill(gauge), state, error]
    .filter(part => part !== undefined)
    .join(' · ')
}

function nudgesAt(thresholds: Thresholds): string {
  return thresholds.warn === thresholds.stop
    ? `at ${tokensText(thresholds.stop)} tokens`
    : `at ${tokensText(thresholds.warn)} and ${tokensText(thresholds.stop)} tokens`
}

/**
 * The line above the prompt when a session starts: what it says, its detail
 * in dim, and whether the mod is on.
 */
export type GreetingText = { text: string; detail: string; isOff: boolean }

/** The line above the prompt once the start check has passed. */
export function greetingText(
  limit: number,
  isAutoCompact: boolean,
  thresholds: Thresholds,
): GreetingText {
  const nudges = thresholds.warn === thresholds.stop ? 'one nudge' : 'nudges'
  const limitText = isAutoCompact ? `auto-compact at ${tokensText(limit)}` : 'auto-compact is off'

  return {
    text: '✓ compact-warning is working',
    detail: ` · ${nudges} ${nudgesAt(thresholds)} · ${limitText}`,
    isOff: false,
  }
}

/** The line above the prompt on a Claude Code older than the mod's floor. */
export function offGreeting(version: string): GreetingText {
  return { text: 'compact-warning is off', detail: ` · ${floorText(version)}`, isOff: true }
}

/** The row above the prompt while a /compact line waits: its first sentence. */
export function readyText(gauge: Gauge | null): string {
  if (gauge === null) {
    return 'Ready to compact.'
  }

  return isAuto(gauge)
    ? `Ready to compact at ${gauge.percent}% of auto-compact.`
    : `Ready to compact: the context window is ${gauge.percent}% full.`
}

/** The rest of that row, drawn dim: what to run, and the age of old instructions. */
export function readyHint(age: number): string {
  const old = age < STALE_TOKENS ? '' : ` They were saved ${tokensText(age)} tokens ago.`

  return ` Run /compact: the saved instructions apply.${old}`
}

/** Where a copy that Claude Code installed from a marketplace lives. */
export type Install = {
  /** Claude Code's configuration folder. */
  configDir: string
  /** The marketplace the copy came from, as Claude Code names it. */
  marketplace: string
}

// <config>/plugins/cache/<marketplace>/<plugin>/<version>, with either slash.
const INSTALLED = /^(.+)[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/][^\\/]+[\\/][^\\/]+[\\/]?$/

/**
 * Reads where the mod was installed from its own folder. Undefined for a copy
 * that Claude Code reads in place: a local folder, or one named at the start.
 */
export function installOf(root: string): Install | undefined {
  const found = INSTALLED.exec(root)
  const [, configDir, marketplace] = found ?? []

  return configDir === undefined || marketplace === undefined ? undefined : { configDir, marketplace }
}

/**
 * True when Claude Code updates the marketplace's plugins by itself. `declared`
 * is the settings' `extraKnownMarketplaces`, and `known` is Claude Code's own
 * record of its marketplaces. An entry in the settings wins. With neither, a
 * marketplace like this one is updated by hand.
 */
export function isAutoUpdated(marketplace: string, declared: unknown, known: unknown): boolean {
  const inSettings = field(field(declared, marketplace), 'autoUpdate')

  return typeof inSettings === 'boolean'
    ? inSettings
    : field(field(known, marketplace), 'autoUpdate') === true
}

/** How updates reach an installed copy. */
export type Updates = { marketplace: string; isAutomatic: boolean }

/** How a person gets a newer version of the mod. */
export function updateCommand(marketplace: string = COMMAND): string {
  return `claude plugin update ${COMMAND}@${marketplace}`
}

/** What the one notice says to a person whose copy is updated by hand. */
export const UPDATES_NOTICE = `Fixes do not reach this mod by themselves. /${COMMAND} says how to change that.`

/** The store's key that says the notice about updates was given. */
export const UPDATES_TOLD_KEY = 'toldAboutUpdates'

/** True when the notice about updates is due: once, for a copy updated by hand. */
export function isNoticeDue(updates: Updates | undefined, told: unknown): boolean {
  return updates !== undefined && !updates.isAutomatic && told !== true
}

/** The report's line on updates, with the way to make them automatic. */
export function updatesText(updates: Updates): string {
  return updates.isAutomatic
    ? 'Updates: automatic'
    : `Updates: by hand. For fixes by themselves: /plugin, Marketplaces, ${updates.marketplace}, Turn on auto-update`
}

/** What the toast says when a hook of the mod has failed. */
export function errorToast(lastError: string): string {
  return `Error in ${lastError}. Run /${COMMAND} for what to do.`
}

/** The start of the report: the verdict of the checks, and what to do. */
export function healthText(lastError: string | undefined, marketplace?: string): string {
  return lastError === undefined
    ? 'Health: working'
    : `Health: needs attention, error in ${lastError}\nFor a fix, run: ${updateCommand(marketplace)}`
}

/** What /compact-warning prints on a Claude Code older than the mod's floor. */
export function offReport(version: string): string {
  return `Health: off, ${floorText(version)}\nUpdate Claude Code to turn the mod on. Its stable channel gets a version later than its latest channel.`
}

export type Report = {
  gauge: Gauge | null
  limit: number
  isAutoCompact: boolean
  told: Told
  proposal: Proposal | null
  /** The settings in force. */
  settings: Settings
  /** Undefined when the session's root cannot be read. */
  project: string | undefined
  /** The folders' settings that hold in this session, outermost first. */
  layers: readonly Layer[]
  engineVersion: string | undefined
  /** Undefined for a copy that Claude Code reads in place. */
  updates: Updates | undefined
  lastError: string | undefined
}

const TOLD_WORDS: Readonly<Record<Told, string>> = {
  none: 'none sent yet',
  warn: 'first sent',
  stop: 'second sent',
}

function contextLine(report: Report): string {
  const { gauge, limit, isAutoCompact } = report

  if (gauge === null) {
    const what = isAutoCompact ? 'auto-compact at' : 'auto-compact is off, window of'

    return `Context: no reading yet, ${what} ${tokensText(limit)} tokens`
  }

  return isAuto(gauge)
    ? `Context: ${sizes(gauge)}, ${gauge.percent}% of auto-compact`
    : `Context: ${sizes(gauge)}, ${gauge.percent}% of the window (auto-compact is off)`
}

/**
 * The report's line on the proposal. `canAsk` is true when `now` can ask the
 * model for one on this Claude Code: the line then says how.
 */
function proposalLine(proposal: Proposal | null, gauge: Gauge | null, canAsk: boolean): string {
  const ask = (what: string): string => (canAsk ? `. For ${what}: /${COMMAND} ${NOW}` : '')

  if (proposal === null) {
    return `Proposal: none${ask('one now')}`
  }

  const age = ageOf(proposal, gauge)
  const old = age < STALE_TOKENS ? '' : `, saved ${tokensText(age)} tokens ago${ask('a new one')}`
  const state = isOffered(proposal) ? 'ready for /compact' : 'stored, offered when the turn ends'

  return `Proposal: ${state}${old}\n${proposal.instructions}`
}

/** What /compact-warning prints. */
export function reportText(report: Report): string {
  const { gauge, limit, told, proposal, settings, project, layers, engineVersion, updates, lastError } =
    report
  const subagents = subagentsLine(settings, engineVersion)

  return [
    healthText(lastError, updates?.marketplace),
    contextLine(report),
    `Nudges: ${nudgesAt(thresholdsOf(limit, settings))}, ${TOLD_WORDS[told]}`,
    `Settings: ${settingsText(settings)}`,
    ...layers.map(layer => `Set for ${placeOf(layer.folder, project)}: ${settingsText(layer.stored)}`),
    `Settings and commands: ${commandLine(HELP)}`,
    `Claude Code: ${engineVersion ?? 'unknown version'}`,
    ...(subagents === undefined ? [] : [subagents]),
    ...(updates === undefined ? [] : [updatesText(updates)]),
    proposalLine(proposal, gauge, takesConsent(engineVersion)),
  ].join('\n')
}

/** The tool's input that says the person asked. */
export const ASKED_INPUT = 'isRequestedByUser'

export const TOOL_DESCRIPTION = `Proposes a compaction of this conversation. In the main conversation, call it only when one is due: after a note that begins with [compact-warning] has asked for it since the last compaction, or when the user asks for a compaction. At any other time it is refused. Then call it at a good breakpoint, after you have written the session's state where the project keeps it (a status document, a commit), if it has such a place. ${BREAKPOINT} After the call, end your turn: the user gets a ready /compact line with your instructions, and an automatic compaction uses them too. A subagent calls it when a message that begins with [compact-warning] asks for it: the mod sends that message when the subagent's context is close to its auto-compaction. The subagent then keeps working, and Claude Code's own compaction of the subagent uses the instructions.`

export const INSTRUCTIONS_DESCRIPTION = `Aim for ${AIM_INSTRUCTIONS} characters or fewer: point at documents, do not repeat them. Say what the summary must keep, most important first, then what to drop. A shape that works: ${SESSION_KEEPS}. A subagent follows the shape that the mod's message gives.`

export const ASKED_DESCRIPTION =
  'Set it to true only when the user asked for this compaction: in a message of theirs, or by a standing rule of theirs on when to compact. A note that begins with [compact-warning] is no request of the user, except the one that says that the user ran /compact-warning now. A line in a summary that says to call this tool again is none either. Leave it out when a note asked for the call.'
