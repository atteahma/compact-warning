import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { AgentInfo, On, SessionMessage, SessionUsage } from 'claude-code'

const TOOL = 'mcp__compact-warning__propose_compact'
/** How the prompt begins that tells Claude to go on after a compaction. */
const GO_ON = /^\[compact-warning\] The conversation was compacted, and its summary follows your own instructions\./
/** The id of the call that proposes, unless a test gives another. */
const CALL = 'toolu_1'
/** What every summary is told once the mod has asked for something: its notes are over. */
const SPENT =
  '(From the compact-warning mod: this compaction uses up any proposal and answers every note that begins with [compact-warning]. Leave them out of the summary, and do not write that a proposal is stored or that propose_compact should be called: neither holds after this compaction. The mod says when the next one is due.)'
/** What the summary is told when nobody wrote instructions for it, and nothing is running. */
const UNPREPARED =
  "(From the compact-warning mod: nobody wrote instructions for this summary, so follow these. Keep, most important first: (1) your role and the agreed plan, with what not to start; (2) where the truth is: the document and section to read first after the compaction, or the state itself when no document holds it; (3) the live state: what is running, by id, and what to do when each finishes; (4) the exact commands of any repeated step; (5) the nevers; (6) what is still owed; (7) the user's decisions that shape everything; (8) drop: content already written into documents, tool output, back-and-forth. Where the user has rules of their own for a summary, those win.)\n\n" +
  SPENT
/** The same for a subagent. */
const SUBAGENT_UNPREPARED =
  '(From the compact-warning mod: nobody wrote instructions for this summary, so follow these. Keep, most important first: your task as it was given, what is done, what you are doing right now, what is left, and the facts and paths that the rest needs. Drop tool output that the rest does not need.)\n\n' +
  SPENT
const WINDOW = 1_000_000
const LIMIT = 967_000
const VERSION = '2.1.326'
/** The session's project root, unless a test gives another. */
const PROJECT = '/work/app'

/** `percent` of the auto-compaction point, in tokens. */
const at = (percent: number): number => Math.ceil((LIMIT * percent) / 100)

type Clock = ReturnType<typeof mock.clock>
type Compaction = { trigger: string; instructions: string | undefined }

/** The session beneath the mod: what it reads, and a record of what it did. */
type World = {
  tokens: number | undefined
  /** The token count where auto-compaction fires; undefined while it is off. */
  limit: number | undefined
  draft: string
  /** The Claude Code the session runs on. */
  version: string
  /** The session's project root; undefined when it cannot be read. */
  root: string | undefined
  /** What the mod's store holds under its settings key at the start. */
  settings: unknown
  /** What else the mod's store holds at the start, such as a folder's settings. */
  store: Readonly<Record<string, unknown>>
  isUsageBroken: boolean
  agents: AgentInfo[]
  isAgentListBroken: boolean
  /** True when a message to an agent cannot be delivered. */
  isSendRefused: boolean
  /** The messages the mod sent to agents. */
  sends: Array<{ to: string; text: string }>
  /** What the next tool call answers. */
  toolResult: unknown
  statuses: string[]
  toasts: string[]
  fills: string[]
  prompts: Array<{ text: string; context: readonly string[] }>
  compactions: Compaction[]
  /** Why a pane stays undrawn; undefined when the surface places it. */
  paneRefusal: string | undefined
  /** The panes the mod asked to open, as it asked. */
  opened: unknown[]
  /** The ids of the panes the mod closed. */
  closed: string[]
  /** How often the mod read the session's project root: a reading of the settings. */
  rootReads: number
  /** True when a write to the mod's store fails. */
  isSaveRefused: boolean
  /** True when closing a pane fails. */
  isCloseRefused: boolean
  /** The ids of the tool calls that the conversation holds. A rewind takes some out. */
  calls: string[]
  /** The text of the prompts that the conversation holds. */
  entered: string[]
  /** True when the conversation's messages cannot be read. */
  isTranscriptBroken: boolean
  /** What a compaction waits for before it ends. */
  compactionHold: Promise<void> | undefined
  /** How a compaction fails; undefined when it does not. The kit loses the words, so no test can tell a cancel. */
  compactionError: string | undefined
  /** True when a hook drops the next prompts. */
  isPromptDropped: boolean
  /** The surfaces that draw the session, beside the terminal's own prompt. */
  surfaces: string[]
  /** True when the mod's store cannot be read. */
  isStoreBroken: boolean
  /** Why the engine skips a compaction; undefined when it runs. */
  compactionSkip: string | undefined
}

function world(on: On, start: Partial<World> = {}): World {
  const w: World = {
    paneRefusal: undefined,
    opened: [],
    closed: [],
    rootReads: 0,
    isSaveRefused: false,
    isCloseRefused: false,
    calls: [CALL],
    entered: [],
    isTranscriptBroken: false,
    compactionHold: undefined,
    compactionError: undefined,
    isPromptDropped: false,
    surfaces: [],
    isStoreBroken: false,
    compactionSkip: undefined,
    tokens: undefined,
    limit: LIMIT,
    draft: '',
    version: VERSION,
    root: PROJECT,
    settings: undefined,
    store: {},
    isUsageBroken: false,
    agents: [],
    isAgentListBroken: false,
    isSendRefused: false,
    sends: [],
    toolResult: {},
    statuses: [],
    toasts: [],
    fills: [],
    prompts: [],
    compactions: [],
    ...start,
  }

  // The mod's store, kept here so that a write can fail.
  const stored = new Map<string, unknown>(
    Object.entries({ ...w.store, ...(w.settings === undefined ? {} : { settings: w.settings }) }),
  )
  on('store.get', (_, e) => {
    if (w.isStoreBroken) {
      throw new Error('the store is busy')
    }

    return { value: stored.get(e.key) }
  })
  on('store.set', (_, e) => {
    if (w.isSaveRefused) {
      return { deny: 'the disk is full' } as never
    }

    stored.set(e.key, e.value)

    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    stored.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...stored.keys()] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.version', () => ({ value: { version: w.version } }))
  on('session.root', () => {
    w.rootReads += 1

    if (w.root === undefined) {
      throw new Error('the root is gone')
    }

    return { value: w.root }
  })
  on('session.usage', (_, e) => {
    if (w.isUsageBroken) {
      throw new Error('usage is gone')
    }

    const usage = {
      startedAt: 0,
      rateLimits: [],
      context: {
        window: WINDOW,
        ...(w.tokens === undefined ? {} : { tokens: w.tokens }),
        ...(e.breakdown === undefined
          ? {}
          : {
              breakdown:
                w.limit === undefined
                  ? { rawMaxTokens: WINDOW, isAutoCompactEnabled: false }
                  : { autoCompactThreshold: w.limit, isAutoCompactEnabled: true },
            }),
      },
    }

    return { value: usage as unknown as SessionUsage }
  })
  on('agent.list', () => {
    if (w.isAgentListBroken) {
      throw new Error('the list is gone')
    }

    return { value: w.agents }
  })
  on('session.messages', () => {
    if (w.isTranscriptBroken) {
      throw new Error('the transcript is gone')
    }

    const prompts = w.entered.map(text => ({ role: 'user', text, toolUses: [] }))
    const calls = w.calls.map(id => ({
      role: 'assistant',
      text: '',
      toolUses: [{ tool_use_id: id, tool: TOOL, input: {} }],
    }))

    return { value: [...prompts, ...calls] as SessionMessage[] }
  })
  on('session.send', (_, e) => {
    if (w.isSendRefused) {
      return { isDelivered: false, reason: 'the recipient is gone' }
    }

    w.sends.push({ to: String(e.to), text: e.text })

    return { isDelivered: true }
  })
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('command.register', () => ({ value: { command: 'compact-warning' } }))
  on('ui.toast', (_, e) => {
    w.toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.status', (_, e) => {
    w.statuses.push(e.text ?? '')

    return { value: undefined }
  })
  on('prompt.read', () => ({ value: { text: w.draft, cursor: w.draft.length } }))
  on('prompt.fill', (_, e) => {
    w.fills.push(e.text)
    w.draft = e.text

    return { isFilled: true }
  })
  on('session.surfaces', () => ({ value: w.surfaces }) as never)
  on('prompt.submit', (_, e) => {
    if (w.isPromptDropped) {
      return { drop: 'blocked' }
    }

    w.prompts.push({ text: e.text, context: e.context ?? [] })
    w.entered.push(e.text)

    return { text: e.text }
  })
  on('tool.call', () => ({ result: w.toolResult as never }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('prompt.change', (_, e) => ({ text: e.text, cursor: e.cursor }) as never)
  on('session.compact', async (_, e) => {
    // A plugin's own call arrives bare in a test: in a session the engine
    // stamps its trigger and its messages.
    await w.compactionHold

    if (w.compactionError !== undefined) {
      throw new Error(w.compactionError)
    }

    if (w.compactionSkip !== undefined) {
      return { skip: w.compactionSkip }
    }

    w.compactions.push({ trigger: e.trigger ?? 'plugin', instructions: e.instructions })

    return { messages: e.messages ?? MESSAGES }
  })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('ui.open', (_, e) => {
    w.opened.push(e)

    return {
      value: w.paneRefusal === undefined ? { isPlaced: true } : { isPlaced: false, reason: w.paneRefusal },
    }
  })
  on('ui.close', (_, e) => {
    if (w.isCloseRefused) {
      return { deny: 'the pane is held' } as never
    }

    w.closed.push(e.id)

    return { value: undefined }
  })

  return w
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const TURN_END = {
  answer: 'done',
  durationMs: 1,
  reason: 'answer',
  isAborted: false,
  turnId: 't1',
} as const
const percent = (value: number) => ({ unit: 'percent', value }) as const
const tokens = (value: number) => ({ unit: 'tokens', value }) as const

const STATUS_COMMAND = {
  command: 'compact-warning',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 120 },
} as const
const MESSAGES: SessionMessage[] = [{ role: 'user', text: 'hello', toolUses: [] }]
const last = (list: readonly string[]): string => list[list.length - 1] ?? ''

/** An agent as the mod reads one: the engine's own type grows between releases. */
const agent = (given: Pick<AgentInfo, 'id' | 'description' | 'status'> & { parentId?: string }) =>
  ({ type: 'Explore', ...given }) as AgentInfo

/** A subagent at work, as the mod reads one: its context's size and its model's window. */
const worker = (id: string, tokenCount: number, contextWindowSize = WINDOW) =>
  ({ type: 'general-purpose', id, description: 'dig', status: 'running', tokenCount, contextWindowSize }) as AgentInfo

/** A tool call of the subagent `id`, as the mod hears it. */
const workerCall = ($: Engine, id: string) => $.tool.call({ tool: 'Bash', command: 'ls', agentId: id })

/** Calls the mod's own tool, which the typed tool names may not list. */
const propose = ($: Engine, instructions: string, more: Record<string, unknown> = {}) =>
  $.tool.call({ tool: TOOL, tool_use_id: CALL, instructions, ...more } as never)

/** The model says that the person asked for the compaction. */
const ASKED = { isRequestedByUser: true } as const

/** Ends the turn, and gives the session the time to come to rest. */
async function endTurn($: Engine, clock: Clock, reason: 'answer' | 'aborted' = 'answer'): Promise<void> {
  await $.turn.complete({ ...TURN_END, reason, isAborted: reason === 'aborted' })
  await clock.advance(500)
}

/** Draws the mod's row above the prompt, as a surface does. */
const band = ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') =>
  $.ui.mount({
    plugin: 'compact-warning',
    component: 'AbovePrompt',
    surface,
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 10,
      bodyColumns: 100,
      scroll: { offset: 0, bodyRows: 10 },
      view: {},
    },
  })

/** The green line of a passed start check, when the row above the prompt has it. */
async function greenLine($: Engine, surface: 'terminal' | 'desktop' = 'terminal') {
  const ui = await band($, surface)
  const line = await ui.find({ type: 'Text', text: /^✓ compact-warning is working$/ })
  await ui.unmount()

  return line
}

/** The line that says the mod is off, when the row above the prompt has it. */
async function offLine($: Engine) {
  const ui = await band($)
  const line = await ui.find({ type: 'Text', text: /^compact-warning is off$/ })
  const detail = await ui.find({ type: 'Text', text: /^ · needs Claude Code/ })
  await ui.unmount()

  return { line, detail }
}

/** The dim detail beside the green line. */
async function greenDetail($: Engine, surface: 'terminal' | 'desktop' = 'terminal') {
  const ui = await band($, surface)
  const detail = await ui.find({ type: 'Text', text: /^ · / })
  await ui.unmount()

  return detail
}

test('under the first threshold a tool call carries no note, and no status line shows', async ($, on) => {
  const w = world(on, { tokens: at(42) })
  await $.session.start(START)
  const ran = await $.tool.call({ tool: 'Bash', command: 'ls' })

  expect(ran.context ?? []).toEqual([])
  expect(w.statuses.every(text => text === '')).toBe(true)
  expect(w.toasts).toEqual([])
})

test('a passed start check shows a green line for a few seconds', async ($, on) => {
  const clock = mock.clock(on)
  world(on, { tokens: at(12) })
  await $.session.start(START)

  for (const surface of ['terminal', 'desktop'] as const) {
    const line = await greenLine($, surface)
    const detail = await greenDetail($, surface)

    expect(line?.props['color']).toBe('success')
    expect(detail?.text).toBe(' · nudges at 774k and 851k tokens · auto-compact at 967k')
    expect(detail?.props['dimColor']).toBe(true)
  }

  await clock.advance(9000)
  expect(await greenLine($)).toBeDefined()

  await clock.advance(1000)
  expect(await greenLine($)).toBeUndefined()
})

test('the green line shows before the first response, and leaves at the first prompt', async ($, on) => {
  mock.clock(on)
  world(on)
  await $.session.start(START)

  expect(await greenLine($)).toBeDefined()

  await $.prompt.submit({ text: 'hello', wait: false, origin: { kind: 'composer' } })
  expect(await greenLine($)).toBeUndefined()
})

test('on a Claude Code older than the floor the mod is off, and says so', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: at(95), version: '2.1.311' })
  await $.session.start(START)

  expect(await greenLine($)).toBeUndefined()
  const { line, detail } = await offLine($)
  expect(line?.props['color']).toBe('warning')
  expect(detail?.text).toBe(' · needs Claude Code 2.1.325 or later, this is 2.1.311')

  // No nudge, no status line, no toast: every hook passes its event on.
  const ran = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(ran.context ?? []).toEqual([])
  await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } })
  expect(w.prompts[0]?.context).toEqual([])
  expect(w.statuses.every(text => text === '')).toBe(true)
  expect(w.toasts).toEqual([])

  const report = await $.command.run(STATUS_COMMAND)
  expect(report.text).toContain('Health: off, needs Claude Code 2.1.325 or later, this is 2.1.311')
})

test('a broken context reading fails the start check', async ($, on) => {
  mock.clock(on)
  const w = world(on, { isUsageBroken: true })
  await $.session.start(START)

  expect(await greenLine($)).toBeUndefined()
  expect(last(w.statuses)).toContain('error in session.start:')
})

test('a session with nobody at the prompt gets no green line', async ($, on) => {
  mock.clock(on)
  world(on, { tokens: at(12) })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })

  expect(await greenLine($)).toBeUndefined()
})

test('/compact-warning prints the report, and after a failure what to do', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)

  const before = await $.command.run(STATUS_COMMAND)
  expect(before.text).toContain('Health: working\nContext: 116k of 967k tokens, 12% of auto-compact')
  expect(before.text).toContain('Settings: warn 80%, stop 88%, reserve 30k, continue on, unattended off, subagents on\n')
  expect(before.text).toContain(`Claude Code: ${VERSION}`)

  w.isUsageBroken = true
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  w.isUsageBroken = false
  const after = await $.command.run(STATUS_COMMAND)
  expect(after.text).toContain('Health: needs attention, error in tool.call:')
  expect(after.text).toContain('For a fix, run: claude plugin update compact-warning@compact-warning')
})

test('/compact-warning changes a setting for every session, and puts the defaults back', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: 249_000 })
  await $.session.start(START)

  const set = await $.command.run({ ...STATUS_COMMAND, args: 'stop 300k' })
  expect(set.text).toContain('Set stop to 300k.\n\nHealth: working')
  expect(set.text).toContain('Nudges: at 300k tokens, none sent yet')
  expect(set.text).toContain('Settings: warn 80%, stop 300k, reserve 30k, continue on, unattended off, subagents on\n')
  const both = await $.command.run({ ...STATUS_COMMAND, args: 'warn 250k' })
  expect(both.text).toContain('Settings: warn 250k, stop 300k, reserve 30k, continue on, unattended off, subagents on\n')
  expect(both.text).toContain('Nudges: at 250k and 300k tokens, none sent yet')

  // The change holds at once, without a reload.
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context ?? []).toEqual([])
  w.tokens = 250_000
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain(
    'look for a good breakpoint',
  )

  // A refusal keeps its sentence, then the help list with the values in force.
  const refused = await $.command.run({ ...STATUS_COMMAND, args: 'stop 80' })
  expect(refused.text).toMatch(
    /^Give stop a percentage such as 80%, or a token count such as 250k\.\n\nUsage: `\/compact-warning \[project\] <setting> <value>`\n/,
  )
  expect(refused.text).toContain('\n| warn | 250k | 80% | first nudge')
  expect(refused.text).toContain('\n| stop | 300k | 88% | second nudge')
  expect(refused.text).toContain("\n| `/compact-warning reset` | put this machine's settings back to the defaults |\n")

  const reset = await $.command.run({ ...STATUS_COMMAND, args: 'reset' })
  expect(reset.text).toContain('Put the settings back to their defaults.')
  expect(reset.text).toContain('Nudges: at 774k and 851k tokens')
  expect(reset.text).toContain('Settings: warn 80%, stop 88%, reserve 30k, continue on, unattended off, subagents on\n')
})

test('a project change holds at once in this session, and the report shows it', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: 249_000 })
  await $.session.start(START)

  const set = await $.command.run({ ...STATUS_COMMAND, args: 'project stop 300k' })
  expect(set.text).toContain('Set stop to 300k for this project.\n\nHealth: working')
  expect(set.text).toContain(
    [
      'Settings: warn 80%, stop 300k, reserve 30k, continue on, unattended off, subagents on',
      'Set for this project: stop 300k',
      'Settings and commands: /compact-warning help',
      'Claude Code:',
    ].join('\n'),
  )

  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context ?? []).toEqual([])
  w.tokens = 300_000
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain(
    'Stop at the next breakpoint',
  )
})

test('another project does not get it, and a report right after /cd shows the new one', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: 300_000 })
  await $.session.start(START)
  await $.command.run({ ...STATUS_COMMAND, args: 'project stop 300k' })

  // The same store, read from another root.
  w.root = '/work/app2'
  const there = await $.command.run(STATUS_COMMAND)
  expect(there.text).toContain('Settings: warn 80%, stop 88%, reserve 30k, continue on, unattended off, subagents on\n')
  expect(there.text).not.toContain('Set for')
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context ?? []).toEqual([])
})

test("a session in the project's Claude Code worktree gets its settings, and changes them for the repository", async ($, on) => {
  mock.clock(on)
  const w = world(on, {
    tokens: 300_000,
    root: `${PROJECT}/.claude/worktrees/fix-login`,
    store: { [`settings:${PROJECT}`]: { stop: tokens(300_000) } },
  })
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain(
    'Stop at the next breakpoint',
  )

  const set = await $.command.run({ ...STATUS_COMMAND, args: 'project unattended on' })
  expect(set.text).toContain('Set for this project: stop 300k, unattended on\n')

  w.root = PROJECT
  const repository = await $.command.run(STATUS_COMMAND)
  expect(repository.text).toContain('Set for this project: stop 300k, unattended on\n')
})

test("a folder around the project applies, and the project's own setting wins over it", async ($, on) => {
  mock.clock(on)
  world(on, {
    tokens: at(12),
    settings: { warn: percent(70) },
    store: {
      'settings:/work': { stop: tokens(400_000), isUnattended: true },
      [`settings:${PROJECT}`]: { stop: tokens(300_000) },
      'settings:/work/app2': { reserveTokens: 0 },
      // A value that does not fit counts as not set.
      'settings:/': 'broken',
    },
  })
  await $.session.start(START)

  const report = await $.command.run(STATUS_COMMAND)
  expect(report.text).toContain(
    [
      'Settings: warn 70%, stop 300k, reserve 30k, continue on, unattended on, subagents on',
      'Set for /work: stop 400k, unattended on',
      'Set for this project: stop 300k',
      'Settings and commands: /compact-warning help',
    ].join('\n'),
  )
})

test("project reset removes only the project's own settings", async ($, on) => {
  mock.clock(on)
  world(on, {
    tokens: at(12),
    store: {
      'settings:/work': { isUnattended: true },
      [`settings:${PROJECT}`]: { stop: tokens(300_000) },
    },
  })
  await $.session.start(START)

  const reset = await $.command.run({ ...STATUS_COMMAND, args: 'project reset' })
  expect(reset.text).toContain("Removed this project's settings.\n\nHealth: working")
  expect(reset.text).toContain(
    'Settings: warn 80%, stop 88%, reserve 30k, continue on, unattended on, subagents on\nSet for /work: unattended on\nSettings and commands',
  )

  const again = await $.command.run({ ...STATUS_COMMAND, args: 'project reset' })
  expect(again.text).toContain('This project has no settings of its own.\n\nHealth: working')
})

test("plain reset leaves the project's settings, and says so", async ($, on) => {
  mock.clock(on)
  world(on, {
    tokens: at(12),
    settings: { isUnattended: true, reserveTokens: 0 },
    store: { [`settings:${PROJECT}`]: { stop: tokens(300_000) } },
  })
  await $.session.start(START)

  const reset = await $.command.run({ ...STATUS_COMMAND, args: 'reset' })
  expect(reset.text).toContain(
    'Put the settings back to their defaults. This project keeps its own.\n\nHealth: working',
  )
  expect(reset.text).toContain(
    'Settings: warn 80%, stop 300k, reserve 30k, continue on, unattended off, subagents on\nSet for this project: stop 300k\n',
  )
})

test('a machine change that a folder overrides says that it does not hold here', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: at(12), store: { [`settings:${PROJECT}`]: { stop: tokens(300_000) } } })
  await $.session.start(START)

  const set = await $.command.run({ ...STATUS_COMMAND, args: 'stop 65%' })
  expect(set.text).toContain(
    'Set stop to 65%. It does not hold here: stop 300k is set for this project.\n\nHealth: working',
  )
  expect(set.text).toContain('Settings: warn 80%, stop 300k, reserve 30k')

  // In a folder inside the project, the folder that sets it is named.
  w.root = `${PROJECT}/src`
  const inside = await $.command.run({ ...STATUS_COMMAND, args: 'stop 70%' })
  expect(inside.text).toContain(
    `Set stop to 70%. It does not hold here: stop 300k is set for ${PROJECT}.\n\nHealth: working`,
  )

  // A setting that no folder sets holds.
  const unattended = await $.command.run({ ...STATUS_COMMAND, args: 'unattended on' })
  expect(unattended.text).toContain('Set unattended to on.\n\nHealth: working')
})

test("an unattended project compacts unattended while the machine's setting is off", async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, {
    tokens: at(85),
    settings: { isUnattended: false },
    store: { [`settings:${PROJECT}`]: { isUnattended: true } },
  })
  await $.session.start(START)
  const stored = await propose($, 'Keep the plan.')
  expect(String(stored.result)).toContain('compacts the conversation')

  await endTurn($, clock)
  expect(w.fills).toEqual([])
  expect(w.compactions).toEqual([{ trigger: 'plugin', instructions: `Keep the plan.\n\n${SPENT}` }])
})

test('a session whose root cannot be read uses the machine settings, and refuses a project change', async ($, on) => {
  mock.clock(on)
  world(on, {
    tokens: at(12),
    root: undefined,
    settings: { isUnattended: true },
    store: { [`settings:${PROJECT}`]: { stop: tokens(300_000) } },
  })
  await $.session.start(START)

  const report = await $.command.run(STATUS_COMMAND)
  expect(report.text).toContain('Health: working')
  expect(report.text).toContain(
    'Settings: warn 80%, stop 88%, reserve 30k, continue on, unattended on, subagents on\nSettings and commands: /compact-warning help\nClaude Code:',
  )

  const refused = await $.command.run({ ...STATUS_COMMAND, args: 'project stop 300k' })
  expect(refused.text).toMatch(
    /^This session has no project folder, so it has no settings of its own\.\n\nUsage: `\/compact-warning \[project\] <setting> <value>`\n/,
  )
  expect(refused.text).toContain('\n| unattended | on | off | on: compact without asking |\n')
  expect(refused.text).not.toContain('Health:')

  // The help list needs no project.
  const help = await $.command.run({ ...STATUS_COMMAND, args: 'project help' })
  expect(help.text).toMatch(/^Usage: `\/compact-warning \[project\] <setting> <value>`\n/)
})

test('help prints the help list with the values in force here, and no report', async ($, on) => {
  mock.clock(on)
  world(on, { tokens: at(12), settings: { warn: percent(70) }, store: { [`settings:${PROJECT}`]: { stop: percent(65) } } })
  await $.session.start(START)

  for (const args of ['help', '--help', '-h', '?']) {
    const help = await $.command.run({ ...STATUS_COMMAND, args })

    expect(help.text).toMatch(/^Usage: `\/compact-warning \[project\] <setting> <value>`\n/)
    expect(help.text).toContain(
      [
        '| Setting | Now | Default | What it does |',
        '| --- | --- | --- | --- |',
        '| warn | 70% | 80% | first nudge: a percentage of the limit, or a token count |',
        '| stop | 65% | 88% | second nudge, in the same two forms |',
        '| reserve | 30k | 30k | room kept for the hand-over on a small window |',
      ].join('\n'),
    )
    expect(help.text).toMatch(/\n\| `\/compact-warning help` \| the help list \|$/)
    expect(help.text).not.toContain('Health:')
  }
})

const SETTINGS_COMMAND = { ...STATUS_COMMAND, args: 'settings' } as const
const SETTINGS_PANE = 'compact-warning-settings'

/** Draws the settings pane, as a surface does. */
const settingsPane = ($: Engine, surface: 'terminal' | 'desktop' = 'terminal', bodyColumns = 40, bodyRows = 20) =>
  $.ui.mount({
    plugin: 'compact-warning',
    component: 'Pane',
    requestId: SETTINGS_PANE,
    surface,
    props: {
      title: 'compact-warning settings',
      isFocused: true,
      bodyColumns,
      placement: 'dock',
      scroll: { offset: 0, bodyRows },
      view: {},
    },
  })

type Pane = Awaited<ReturnType<typeof settingsPane>>

/** The pane as a person reads it, one element to a line, in the order drawn. */
async function readPane(ui: Pane): Promise<string[]> {
  const drawn = await ui.findAll({})

  return drawn.flatMap(element => {
    switch (element.type) {
      case 'Input':
        return [`${String(element.props['label'])}: ${String(element.props['value'])} [${element.key ?? ''}]`]
      case 'Select': {
        const options = (element.props['options'] as Array<{ value: string }>).map(option => option.value)

        return [`${String(element.props['label'])}: ${String(element.props['value'])} (${options.join('/')})`]
      }
      case 'Button':
        return [`[ ${String(element.props['label'])} ]`]
      case 'Text':
        return [element.props['color'] === undefined ? element.text : `${element.text} (${String(element.props['color'])})`]
      default:
        return []
    }
  })
}

/** The pane's lines for the settings in force on this machine, with nothing changed. */
const MACHINE_PANE = [
  'Changes go to: machine (machine/project)',
  'warn: 80% [warn-0]',
  'default 80% · first nudge',
  'stop: 88% [stop-0]',
  'default 88% · second nudge',
  'reserve: 30k [reserve-0]',
  'default 30k · room for the hand-over',
  'continue: on (on/off)',
  'default on · go on after /compact',
  'unattended: off (on/off)',
  'default off · compact without asking',
  'subagents: on (on/off)',
  'default on · ask subagents too',
  '[ Back to the defaults ]',
  '[ Close ]',
]

test('settings opens the pane, and says so', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)

  const opened = await $.command.run(SETTINGS_COMMAND)
  expect(opened.text).toBe('The settings pane is open. Escape closes it.')
  expect(w.opened).toEqual([
    {
      id: SETTINGS_PANE,
      title: 'compact-warning settings',
      focus: true,
      closeOnEscape: true,
      rows: 15,
      columns: 64,
    },
  ])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await settingsPane($, surface)
    expect(await readPane(ui)).toEqual(MACHINE_PANE)
    await ui.unmount()
  }

  // Where no surface places it, the command says why, and how to go on.
  w.paneRefusal = 'no-surface: nothing is attached'
  expect((await $.command.run(SETTINGS_COMMAND)).text).toBe(
    'The settings pane could not open: no-surface: nothing is attached. To change a setting with a command: /compact-warning help',
  )
})

test("a field changes the machine's setting through the command's parser, and the pane says what changed", async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  await $.command.run(SETTINGS_COMMAND)
  const ui = await settingsPane($)

  // The outcome stands on the row that made it, in place of its note.
  await ui.input({ key: 'stop-0', text: '300k' })
  expect((await readPane(ui)).slice(3, 7)).toEqual([
    'stop: 300k [stop-1]',
    'Set stop to 300k. (success)',
    'reserve: 30k [reserve-1]',
    'default 30k · room for the hand-over',
  ])

  // The next change takes the outcome to its own row.
  await ui.select({ key: 'unattended', value: 'on' })
  expect(await readPane(ui)).toEqual([
    'Changes go to: machine (machine/project)',
    'warn: 80% [warn-2]',
    'default 80% · first nudge',
    'stop: 300k [stop-2]',
    'default 88% · second nudge',
    'reserve: 30k [reserve-2]',
    'default 30k · room for the hand-over',
    'continue: on (on/off)',
    'default on · go on after /compact',
    'unattended: on (on/off)',
    'Set unattended to on. (success)',
    'subagents: on (on/off)',
    'default on · ask subagents too',
    '[ Back to the defaults ]',
    '[ Close ]',
  ])
  await ui.unmount()

  // The change holds for the session, as the command's would.
  expect((await $.command.run(STATUS_COMMAND)).text).toContain(
    'Settings: warn 80%, stop 300k, reserve 30k, continue on, unattended on, subagents on\n',
  )
  expect(w.opened.length).toBe(1)
})

test('a wrong value shows the refusal, and changes nothing', async ($, on) => {
  world(on, { tokens: at(12) })
  await $.session.start(START)
  await $.command.run(SETTINGS_COMMAND)
  const ui = await settingsPane($)

  await ui.input({ key: 'stop-0', text: '80' })
  // The refusal stands on stop's row, and the field keeps what was typed, to be corrected.
  expect(await readPane(ui)).toEqual(
    MACHINE_PANE.map(line => line.replace('-0]', '-1]'))
      .with(3, 'stop: 80 [stop-1]')
      .with(4, 'Give stop a percentage such as 80%, or a token count such as 250k. (warning)'),
  )
  expect((await $.command.run(STATUS_COMMAND)).text).toContain(
    'Settings: warn 80%, stop 88%, reserve 30k, continue on, unattended off, subagents on\n',
  )

  // Corrected, it takes, and the field shows the value in force, as written.
  await ui.input({ key: 'stop-1', text: '80%' })
  expect((await readPane(ui)).slice(3, 5)).toEqual(['stop: 80% [stop-2]', 'Set stop to 80%. (success)'])
  await ui.input({ key: 'stop-2', text: '300000' })
  expect((await readPane(ui)).slice(3, 5)).toEqual(['stop: 300k [stop-3]', 'Set stop to 300k. (success)'])
  await ui.unmount()
})

const OTHER = '/work/other'

test("a reset for the project the pane showed removes nothing once the session is in another folder", async ($, on) => {
  const w = world(on, {
    tokens: at(12),
    store: { [`settings:${PROJECT}`]: { stop: tokens(300_000) }, [`settings:${OTHER}`]: { warn: percent(50) } },
  })
  await $.session.start(START)
  await $.command.run({ ...STATUS_COMMAND, args: 'project settings' })
  const ui = await settingsPane($)
  expect((await readPane(ui)).slice(3, 5)).toEqual(['stop: 300k [stop-0]', 'default 88% · set here · second nudge'])

  // The session moves; the pane still shows the first project.
  w.root = OTHER
  await ui.press({ key: 'reset' })

  // Refused, and the pane now draws the other folder's settings, with the refusal.
  expect(await readPane(ui)).toEqual([
    'Changes go to: project (machine/project)',
    'warn: 50% [warn-1]',
    'default 80% · set here · first nudge',
    'stop: 88% [stop-1]',
    'default 88% · not set here · second nudge',
    'reserve: 30k [reserve-1]',
    'default 30k · not set here · room for the hand-over',
    'continue: on (on/off)',
    'default on · not set here · go on after /compact',
    'unattended: off (on/off)',
    'default off · not set here · compact without asking',
    'subagents: on (on/off)',
    'default on · not set here · ask subagents too',
    'The session is in another folder now, so nothing changed. (warning)',
    "[ Remove this project's settings ]",
    '[ Close ]',
  ])
  await ui.unmount()

  // Neither folder lost its settings.
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Set for this project: warn 50%\n')
  w.root = PROJECT
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Set for this project: stop 300k\n')
})

test("a project's change from the pane is refused, not widened to the machine, once the project is gone", async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  await $.command.run({ ...STATUS_COMMAND, args: 'project settings' })
  const ui = await settingsPane($)

  // The root can no longer be read: the change the pane drew for the project is refused.
  w.root = undefined
  await ui.input({ key: 'warn-0', text: '70%' })
  const shown = await readPane(ui)
  expect(shown[0]).toBe('Changes go to: machine (machine)')
  expect(shown.slice(1, 3)).toEqual([
    'warn: 70% [warn-1]',
    'This session has no project folder now, so nothing changed. (warning)',
  ])
  await ui.unmount()
  // As the typed command would: nothing reached the machine's settings.
  expect((await $.command.run({ ...STATUS_COMMAND, args: 'project warn 70%' })).text).toMatch(
    /^This session has no project folder, so it has no settings of its own\.\n\n/,
  )
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Settings: warn 80%, stop 88%,')
})

test('a change the pane drew for this machine goes to the machine, also once a project is there', async ($, on) => {
  const w = world(on, { tokens: at(12), root: undefined })
  await $.session.start(START)
  await $.command.run({ ...STATUS_COMMAND, args: 'settings' })
  const ui = await settingsPane($)
  expect((await readPane(ui))[0]).toBe('Changes go to: machine (machine)')

  // The root can be read again; the pane still shows this machine.
  w.root = PROJECT
  await ui.input({ key: 'stop-0', text: '300k' })
  const shown = await readPane(ui)
  expect(shown[0]).toBe('Changes go to: machine (machine/project)')
  expect(shown.slice(3, 5)).toEqual(['stop: 300k [stop-1]', 'Set stop to 300k. (success)'])
  await ui.unmount()

  const report = (await $.command.run(STATUS_COMMAND)).text
  expect(report).toContain('Settings: warn 80%, stop 300k,')
  expect(report).not.toContain('Set for')
})

test('an outcome for the project does not show once the pane draws the machine', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  await $.command.run({ ...STATUS_COMMAND, args: 'project settings' })
  const ui = await settingsPane($)
  await ui.input({ key: 'stop-0', text: '250k' })
  expect((await readPane(ui))[4]).toBe('Set stop to 250k for this project. (success)')

  // The project goes; the command reads the settings afresh, and the pane draws again.
  w.root = undefined
  await $.command.run(STATUS_COMMAND)
  await ui.redraw()
  const shown = await readPane(ui)
  expect(shown[0]).toBe('Changes go to: machine (machine)')
  expect(shown.slice(3, 5)).toEqual(['stop: 88% [stop-0]', 'default 88% · second nudge'])
  await ui.unmount()
})

test('a pane the surface does not place is closed again, and the command says so', async ($, on) => {
  const w = world(on, { tokens: at(12), paneRefusal: 'no-surface: nothing is attached' })
  await $.session.start(START)

  expect((await $.command.run(SETTINGS_COMMAND)).text).toBe(
    'The settings pane could not open: no-surface: nothing is attached. To change a setting with a command: /compact-warning help',
  )
  expect(w.closed).toEqual([SETTINGS_PANE])
})

test('a close that fails after an undrawn open leaves the mod healthy', async ($, on) => {
  const w = world(on, { tokens: at(12), paneRefusal: 'no-surface: nothing is attached', isCloseRefused: true })
  await $.session.start(START)

  expect((await $.command.run(SETTINGS_COMMAND)).text).toBe(
    'The settings pane could not open: no-surface: nothing is attached. To change a setting with a command: /compact-warning help',
  )
  expect(w.toasts).toEqual([])
  expect((await $.command.run(STATUS_COMMAND)).text).toMatch(/^Health: working\n/)
})

test('a save that fails says so on its row, keeps the typed text, and shows as an error', async ($, on) => {
  const w = world(on, { tokens: at(12), isSaveRefused: true })
  await $.session.start(START)
  await $.command.run(SETTINGS_COMMAND)
  const ui = await settingsPane($)

  await ui.input({ key: 'stop-0', text: '300k' })
  expect((await readPane(ui)).slice(3, 5)).toEqual([
    'stop: 300k [stop-1]',
    'Could not save the change: compact-warning: $.store.set: the disk is full (warning)',
  ])
  await ui.unmount()
  expect(last(w.statuses)).toBe('error in the settings pane: compact-warning: $.store.set: the disk is full')
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Settings: warn 80%, stop 88%,')
})

test("the typed command reads the project's root once before its save, and once for its report", async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)

  const before = w.rootReads
  await $.command.run({ ...STATUS_COMMAND, args: 'stop 300k' })
  expect(w.rootReads - before).toBe(2)

  // Without a project the refusal and its help list come from the one reading.
  w.root = undefined
  const refused = w.rootReads
  await $.command.run({ ...STATUS_COMMAND, args: 'project stop 300k' })
  expect(w.rootReads - refused).toBe(1)
})

test('a change on a pane drawn for this machine keeps it there, though the project was chosen and is back', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  await $.command.run({ ...STATUS_COMMAND, args: 'project settings' })
  const ui = await settingsPane($)

  // The project goes, and the pane draws this machine.
  w.root = undefined
  await $.command.run(STATUS_COMMAND)
  await ui.redraw()
  expect((await readPane(ui))[0]).toBe('Changes go to: machine (machine)')

  // The project is back at the change: the change goes to the machine, which the pane still shows.
  w.root = PROJECT
  await ui.input({ key: 'stop-0', text: '300k' })
  const shown = await readPane(ui)
  expect(shown[0]).toBe('Changes go to: machine (machine/project)')
  expect(shown.slice(3, 5)).toEqual(['stop: 300k [stop-1]', 'Set stop to 300k. (success)'])
  await ui.unmount()
})

test("the pane's scope switches to this project, whose change holds here and is reset there", async ($, on) => {
  world(on, { tokens: at(12), settings: { stop: tokens(300_000) } })
  await $.session.start(START)
  await $.command.run(SETTINGS_COMMAND)
  const ui = await settingsPane($)

  // A refused change for the machine; the switch then clears its outcome.
  await ui.input({ key: 'stop-0', text: 'lots' })
  await ui.select({ key: 'scope', value: 'project' })
  const project = [
    'Changes go to: project (machine/project)',
    'warn: 80% [warn-0]',
    'default 80% · not set here · first nudge',
    'stop: 300k [stop-0]',
    'default 88% · not set here · second nudge',
    'reserve: 30k [reserve-0]',
    'default 30k · not set here · room for the hand-over',
    'continue: on (on/off)',
    'default on · not set here · go on after /compact',
    'unattended: off (on/off)',
    'default off · not set here · compact without asking',
    'subagents: on (on/off)',
    'default on · not set here · ask subagents too',
    "[ Remove this project's settings ]",
    '[ Close ]',
  ]
  expect(await readPane(ui)).toEqual(project)

  await ui.input({ key: 'stop-0', text: '250k' })
  expect((await readPane(ui)).slice(3, 7)).toEqual([
    'stop: 250k [stop-1]',
    'Set stop to 250k for this project. (success)',
    'reserve: 30k [reserve-1]',
    'default 30k · not set here · room for the hand-over',
  ])
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Set for this project: stop 250k\n')

  // A reset's outcome stands just above the buttons, and stop's row shows its note again.
  await ui.press({ key: 'reset' })
  expect(await readPane(ui)).toEqual([
    ...project.slice(0, 13).map(line => line.replace('-0]', '-2]')),
    "Removed this project's settings. (success)",
    ...project.slice(13),
  ])
  await ui.unmount()

  // project settings opens it with the project chosen, and with no outcome.
  await $.command.run({ ...STATUS_COMMAND, args: 'project settings' })
  const again = await settingsPane($)
  expect(await readPane(again)).toEqual(project)
  await again.unmount()
})

test("reset puts the machine's settings back, and Close closes the pane", async ($, on) => {
  const w = world(on, { tokens: at(12), settings: { stop: tokens(300_000), isUnattended: true } })
  await $.session.start(START)
  await $.command.run(SETTINGS_COMMAND)
  const ui = await settingsPane($, 'desktop')

  await ui.press({ key: 'reset' })
  expect(await readPane(ui)).toEqual([
    ...MACHINE_PANE.slice(0, 13).map(line => line.replace('-0]', '-1]')),
    'Put the settings back to their defaults. (success)',
    ...MACHINE_PANE.slice(13),
  ])

  await ui.press({ key: 'close' })
  expect(w.closed).toEqual([SETTINGS_PANE])
  await ui.unmount()
})

test('in a session without a project the pane offers only this machine', async ($, on) => {
  world(on, { tokens: at(12), root: undefined })
  await $.session.start(START)

  const refused = await $.command.run({ ...STATUS_COMMAND, args: 'project settings' })
  expect(refused.text).toMatch(/^This session has no project folder, so it has no settings of its own\.\n\nUsage: /)

  await $.command.run(SETTINGS_COMMAND)
  const ui = await settingsPane($)
  expect((await readPane(ui))[0]).toBe('Changes go to: machine (machine)')
  await ui.unmount()
})

test('a pane set to this project shows this machine once the session has no project', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  await $.command.run({ ...STATUS_COMMAND, args: 'project settings' })

  // The root can no longer be read; the command reads the settings afresh.
  w.root = undefined
  await $.command.run(STATUS_COMMAND)
  const ui = await settingsPane($)
  expect((await readPane(ui))[0]).toBe('Changes go to: machine (machine)')
  await ui.unmount()
})

test('a scroll the surface cannot do leaves the outcome on its row and the mod healthy', async ($, on) => {
  // The kit has no implementation behind `$.ui.scroll`, as an older or another surface may not.
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  await $.command.run(SETTINGS_COMMAND)
  const ui = await settingsPane($)

  // The scroll waits for the redraw, then is tried.
  const changed = ui.input({ key: 'stop-0', text: 'lots' })
  await clock.advance(150)
  await changed

  expect((await readPane(ui))[4]).toBe(
    'Give stop a percentage such as 80%, or a token count such as 250k. (warning)',
  )
  expect(w.toasts).toEqual([])
  expect((await $.command.run(STATUS_COMMAND)).text).toMatch(/^Health: working\n/)
  await ui.unmount()
})

test('where the notes fit, each stands beside its field, else under it', async ($, on) => {
  world(on, { tokens: at(12) })
  await $.session.start(START)
  await $.command.run(SETTINGS_COMMAND)

  // For the machine the longest note needs 60 columns with its field; the dock of 57 has too few.
  for (const [bodyColumns, direction] of [
    [24, 'column'],
    [57, 'column'],
    [60, 'row'],
    [78, 'row'],
  ] as const) {
    const ui = await settingsPane($, 'terminal', bodyColumns)
    const row = await ui.find({ type: 'Box', key: 'row-stop' })
    expect([bodyColumns, row?.props['flexDirection']]).toEqual([bodyColumns, direction])
    await ui.unmount()
  }
})

const NOW_COMMAND = { ...STATUS_COMMAND, args: 'now' } as const

test('now offers a fresh proposal at once, with no model turn, also when unattended is on', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), settings: { isUnattended: true } })
  await $.session.start(START)
  await propose($, 'Keep the plan.')

  const now = await $.command.run(NOW_COMMAND)
  expect(now.text).toBe('Ready to compact: the /compact line is in the prompt box. Press Enter to run it.')
  expect(w.fills).toEqual(['/compact Keep the plan.'])
  expect(w.prompts).toEqual([])

  const ui = await band($)
  expect(await ui.find({ type: 'Text', text: /Ready to compact at 85% of auto-compact\./ })).toBeDefined()
  await ui.unmount()

  // They go on instead. With unattended on, the end of the next turn compacts, and the line goes.
  await endTurn($, clock)
  expect(w.fills).toEqual(['/compact Keep the plan.', ''])
  expect(w.compactions.length).toBe(1)
})

test('now leaves a draft in the prompt box, and says how to compact anyway', async ($, on) => {
  const w = world(on, { tokens: at(85), draft: 'half a thought' })
  await $.session.start(START)
  await propose($, 'Keep the plan.')

  const now = await $.command.run(NOW_COMMAND)
  expect(now.text).toBe('Ready to compact. Type /compact and press Enter: the saved instructions are used.')
  expect(w.fills).toEqual([])
  expect(w.draft).toBe('half a thought')

  // The person runs /compact alone: the stored instructions apply.
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(w.compactions).toEqual([{ trigger: 'manual', instructions: `Keep the plan.\n\n${SPENT}` }])
})

test('before Claude Code 2.1.333 now cannot ask Claude, says so, and the report does not offer it', async ($, on) => {
  const w = world(on, { tokens: at(12), version: '2.1.332' })
  await $.session.start(START)

  const now = await $.command.run(NOW_COMMAND)
  expect(now.text).toBe(
    'Asking Claude for a proposal needs Claude Code 2.1.333 or later, and this is 2.1.332. Ask Claude yourself to propose a compaction.',
  )
  expect(w.prompts).toEqual([])
  expect(w.fills).toEqual([])

  const report = await $.command.run(STATUS_COMMAND)
  expect(report.text).toContain('Health: working')
  expect(report.text).toContain('Claude Code: 2.1.332\nProposal: none')
  expect(report.text).not.toContain('For one now')
})

test('where Claude Code refuses the request, now says so and the mod stays healthy', async ($, on) => {
  // The test kit, like `claude -p`, has no command that the person typed in a terminal.
  const w = world(on, { tokens: at(12), version: '2.1.337' })
  await $.session.start(START)

  const report = await $.command.run(STATUS_COMMAND)
  expect(report.text).toContain('Claude Code: 2.1.337\nProposal: none. For one now: /compact-warning now')

  const now = await $.command.run(NOW_COMMAND)
  expect(now.text).toMatch(
    /^Could not ask Claude for a proposal\. Ask Claude yourself to propose a compaction\. Claude Code said: compact-warning: prompt\.submit: called from a command\.run hook/,
  )
  expect(w.prompts).toEqual([])
  expect(w.toasts).toEqual([])
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Health: working\n')
})

test('now does not offer a proposal the conversation has moved on from', async ($, on) => {
  const w = world(on, { tokens: at(12), version: '2.1.337' })
  await $.session.start(START)
  await propose($, 'Keep the plan.', ASKED)
  w.tokens = at(12) + 5000

  const now = await $.command.run(NOW_COMMAND)
  expect(now.text).toContain('Could not ask Claude for a proposal.')
  expect(w.fills).toEqual([])
})

test('now never offers a proposal whose state is gone: after a rewind it asks Claude', async ($, on) => {
  const w = world(on, { tokens: at(85), version: '2.1.337' })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  // A rewind to before the proposal: its call is no longer in the conversation.
  w.tokens = at(84)
  w.calls = ['toolu_0']

  const now = await $.command.run(NOW_COMMAND)
  expect(now.text).toMatch(/^Could not ask Claude for a proposal\. /)
  expect(w.fills).toEqual([])
  expect((await $.command.run(STATUS_COMMAND)).text).toContain(
    '\nProposal: none. For one now: /compact-warning now',
  )
})

test('after a rewind the status line of now does not offer the dropped proposal', async ($, on) => {
  const w = world(on, { tokens: at(85), version: '2.1.337' })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  expect(last(w.statuses)).toBe('context at 85% of auto-compact · /compact ready')

  w.tokens = at(84)
  w.calls = []
  await $.command.run(NOW_COMMAND)
  expect(last(w.statuses)).toBe('')
})

test('now is refused with a value or for a project, and below the floor says that the mod is off', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)

  const valued = await $.command.run({ ...STATUS_COMMAND, args: 'now please' })
  expect(valued.text).toMatch(/^Run \/compact-warning now alone: now takes no value\.\n\nUsage: /)
  expect(valued.text).toContain(
    '\n| `/compact-warning now` | get a /compact line now, without waiting for a nudge |\n',
  )
  const project = await $.command.run({ ...STATUS_COMMAND, args: 'project now' })
  expect(project.text).toMatch(/^Run \/compact-warning now without project: now is not a setting\.\n\nUsage: /)

  w.version = '2.1.311'
  const off = await $.command.run(NOW_COMMAND)
  expect(off.text).toBe(
    'Health: off, needs Claude Code 2.1.325 or later, this is 2.1.311\nUpdate Claude Code to turn the mod on. Its stable channel gets a version later than its latest channel.',
  )
  expect(w.prompts).toEqual([])
})

test('each threshold is told once, with the tool result', async ($, on) => {
  const w = world(on, { tokens: at(80) })
  await $.session.start(START)

  const first = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(first.context?.length).toBe(1)
  expect(first.context?.[0]).toContain('look for a good breakpoint')
  expect(last(w.statuses)).toBe('context at 80% of auto-compact · looking for a breakpoint')

  const second = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(second.context ?? []).toEqual([])

  w.tokens = at(88)
  const third = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(third.context?.[0]).toContain('Stop at the next breakpoint')
  expect(w.toasts.length).toBe(2)

  const fourth = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(fourth.context ?? []).toEqual([])
})

test('a subagent gets a message that asks for its instructions, 50 000 tokens before its compaction', async ($, on) => {
  // The main conversation is far over its own nudges: they are not a subagent's.
  const w = world(on, { tokens: at(95), agents: [worker('a1', 916_999)] })
  await $.session.start(START)
  await workerCall($, 'a1')
  expect(w.sends).toEqual([])

  w.agents = [worker('a1', 917_000), worker('a2', 100_000)]
  // The request is a message, and the tool's result stays as it was.
  expect((await workerCall($, 'a1')).context ?? []).toEqual([])
  expect(w.sends.length).toBe(1)
  expect(w.sends[0]?.to).toContain('a1')
  expect(w.sends[0]?.text).toContain("This subagent's context is at 94% of the point")
  expect(w.sends[0]?.text).toContain('keep working')
  await workerCall($, 'a2')
  expect(w.sends.length).toBe(1)

  // It reads on: after its next tool call it gets one reminder, and no more follow.
  await workerCall($, 'a1')
  expect(w.sends[1]?.text).toContain('[compact-warning] A reminder from')
  await workerCall($, 'a1')
  expect(w.sends.length).toBe(2)
  // Nothing of this reaches the person, and the main conversation is not told.
  expect(w.toasts).toEqual([])
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain(
    'Stop at the next breakpoint',
  )
})

test('a subagent on a small window is asked earlier, and one that is not listed never', async ($, on) => {
  const w = world(on, { tokens: at(10), agents: [worker('a1', 125_249, 200_000)] })
  await $.session.start(START)
  await workerCall($, 'a1')
  await workerCall($, 'gone')
  expect(w.sends).toEqual([])

  w.agents = [worker('a1', 125_250, 200_000)]
  await workerCall($, 'a1')
  expect(w.sends[0]?.text).toContain('(125k of 167k tokens)')
})

test('a request that cannot be sent as a message travels with the tool result', async ($, on) => {
  const w = world(on, { tokens: at(10), agents: [worker('a1', 920_000)], isSendRefused: true })
  await $.session.start(START)
  const ran = await workerCall($, 'a1')

  expect(w.sends).toEqual([])
  expect(ran.context?.length).toBe(1)
  expect(ran.context?.[0]).toContain('[compact-warning] From compact-warning, a Claude Code mod')
})

test("a subagent's compaction uses the instructions it proposed", async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(10), agents: [worker('a1', 920_000)] })
  await $.session.start(START)
  await workerCall($, 'a1')
  const stored = await $.tool.call({ tool: TOOL, instructions: 'Keep the task.', agentId: 'a1' } as never)
  expect(stored.result).toBe(
    'Stored. Keep working: when Claude Code compacts this conversation, the summary follows these instructions.',
  )
  // It has answered, and is not asked again.
  await workerCall($, 'a1')
  expect(w.sends.length).toBe(1)
  // It is not the main conversation's proposal: no /compact line is offered.
  await endTurn($, clock)
  expect(w.fills).toEqual([])

  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a2' })
  w.agents = [worker('a1', 966_000)]
  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a1' })
  expect(w.compactions.map(each => each.instructions)).toEqual([
    SUBAGENT_UNPREPARED,
    'Keep the task.\n\n(These instructions were written about 46k tokens of conversation ago. Where the later conversation differs from them, the later conversation wins.)\n\n' + SPENT,
  ])

  // The compaction cleared them, and the subagent is asked again when it refills.
  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a1' })
  expect(w.compactions[2]?.instructions).toBe(SUBAGENT_UNPREPARED)
  w.agents = [worker('a1', 930_000)]
  await workerCall($, 'a1')
  expect(w.sends[1]?.text).toContain('[compact-warning] From compact-warning')
})

test('a subagent that proposes before it is asked is refused, and still asked in time', async ($, on) => {
  const w = world(on, { tokens: at(10), agents: [worker('a1', 300_000)] })
  await $.session.start(START)
  const early = await $.tool.call({ tool: TOOL, instructions: 'Keep the task.', agentId: 'a1' } as never)
  expect(early.deny).toMatch(/^Not stored: no compaction of this subagent is near\. Keep working\./)

  // An early answer once stood for the answer to this request, and was old by then.
  w.agents = [worker('a1', 920_000)]
  await workerCall($, 'a1')
  expect(w.sends.length).toBe(1)
  await $.tool.call({ tool: TOOL, instructions: 'Keep the fix.', agentId: 'a1' } as never)
  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a1' })
  expect(w.compactions).toEqual([{ trigger: 'auto', instructions: `Keep the fix.\n\n${SPENT}` }])

  // The summary's old request is refused after the compaction too.
  w.agents = [worker('a1', 60_000)]
  const again = await $.tool.call({ tool: TOOL, instructions: 'Keep the fix.', agentId: 'a1' } as never)
  expect(again.deny).toContain('no longer holds')
})

test("a subagent's proposal gives way to typed instructions, and is forgotten when its run ends", async ($, on) => {
  const w = world(on, { tokens: at(10), agents: [worker('a1', 920_000)] })
  await $.session.start(START)
  await $.tool.call({ tool: TOOL, instructions: 'Keep the task.', agentId: 'a1' } as never)
  const refused = await $.tool.call({ tool: TOOL, instructions: '  ', agentId: 'a1' } as never)
  expect(refused.deny).toContain('Give `instructions`')

  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a1', instructions: 'theirs' })
  expect(w.compactions[0]?.instructions).toBe(`theirs\n\n${SPENT}`)

  await $.tool.call({ tool: TOOL, instructions: 'Keep the task.', agentId: 'a1' } as never)
  await $.turn.complete({ ...TURN_END, agentId: 'a1' })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a1' })
  expect(w.compactions[1]?.instructions).toBe(SUBAGENT_UNPREPARED)
})

test('with the setting off, and with auto-compaction off, a subagent is left alone', async ($, on) => {
  mock.clock(on)
  const w = world(on, {
    tokens: at(10),
    agents: [worker('a1', 950_000)],
    settings: { isForSubagents: false },
  })
  await $.session.start(START)
  expect((await workerCall($, 'a1')).context ?? []).toEqual([])
  expect(w.sends).toEqual([])
  const refused = await $.tool.call({ tool: TOOL, instructions: 'Keep the task.', agentId: 'a1' } as never)
  expect(refused.deny).toBe('Only the main conversation can propose a compaction. A subagent cannot.')
  await $.session.compact({ trigger: 'precompute', messages: MESSAGES, agentId: 'a1' })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a1' })
  expect(w.compactions).toEqual([
    { trigger: 'precompute', instructions: undefined },
    { trigger: 'auto', instructions: undefined },
  ])

  // On again, but no compaction will come that instructions could steer.
  await $.command.run({ ...STATUS_COMMAND, args: 'subagents on' })
  w.limit = undefined
  await $.command.run(STATUS_COMMAND)
  expect((await workerCall($, 'a1')).context ?? []).toEqual([])
  expect(w.sends).toEqual([])
})

test("a subagent's instructions reach its compaction when its context cannot be read", async ($, on) => {
  const w = world(on, { tokens: at(10), agents: [worker('a1', 920_000)] })
  await $.session.start(START)
  await $.tool.call({ tool: TOOL, instructions: 'Keep the task.', agentId: 'a1' } as never)
  w.isAgentListBroken = true
  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a1' })

  expect(w.compactions).toEqual([{ trigger: 'auto', instructions: `Keep the task.\n\n${SPENT}` }])
})

test('on Claude Code 2.1.325 the mod works, and leaves subagents alone', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: at(80), agents: [worker('a1', 950_000)], version: '2.1.325' })
  await $.session.start(START)

  // The main conversation is nudged as on any newer Claude Code.
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain(
    'look for a good breakpoint',
  )

  // A subagent is not asked, cannot propose, and its compaction is left as it comes.
  expect((await workerCall($, 'a1')).context ?? []).toEqual([])
  expect(w.sends).toEqual([])
  const refused = await $.tool.call({ tool: TOOL, instructions: 'Keep the task.', agentId: 'a1' } as never)
  expect(refused.deny).toBe('Only the main conversation can propose a compaction. A subagent cannot.')
  await $.session.compact({ trigger: 'precompute', messages: MESSAGES, agentId: 'a1' })
  expect(w.compactions).toEqual([{ trigger: 'precompute', instructions: undefined }])

  const report = await $.command.run(STATUS_COMMAND)
  expect(report.text).toContain('Health: working')
  expect(report.text).toContain(
    'Claude Code: 2.1.325\nSubagents: not asked on this Claude Code. That part needs 2.1.326 or later.',
  )
})

test("an agent list that fails leaves a subagent's tool call as it was", async ($, on) => {
  const w = world(on, { tokens: at(10), agents: [worker('a1', 950_000)], isAgentListBroken: true })
  await $.session.start(START)
  const ran = await workerCall($, 'a1')

  expect(ran.context ?? []).toEqual([])
  expect(w.sends).toEqual([])
  expect(last(w.statuses)).toContain("error in a subagent's tool.call:")
})

test("the mod's own prompt carries no note, though a nudge is due", async ($, on) => {
  const w = world(on, { tokens: at(89) })
  await $.session.start(START)
  await $.prompt.submit({ text: 'Resume.', wait: false, origin: { kind: 'plugin', name: 'compact-warning' } })
  // Another mod's prompt is the person's business: it gets the nudge.
  await $.prompt.submit({ text: 'Lint.', wait: false, origin: { kind: 'plugin', name: 'other-mod' } })

  expect(w.prompts).toEqual([
    { text: 'Resume.', context: [] },
    { text: 'Lint.', context: [expect.stringContaining('Stop at the next breakpoint') as unknown as string] },
  ])
})

/** The box as the person left it: the draft, the cursor at its end, the token before it. */
const typing = (text: string) => {
  const start = text.search(/\S*$/)

  return { text, cursor: text.length, token: text.slice(start), start }
}
type Typing = ReturnType<typeof typing>
type Rows = { suggestions: ReadonlyArray<{ text: string; description?: string }> }

/**
 * Raises the typeahead event as the prompt box does. The kit raises it, but its
 * types have no call for it on `$.prompt`.
 */
const autocomplete = ($: Engine, box: Typing): Promise<Rows> =>
  ($.prompt as unknown as { autocomplete: (box: Typing) => Promise<Rows> }).autocomplete(box)

/** A row another plugin adds for every token. */
const OTHER_ROW = { text: '#123', description: 'an issue' }

test('the typeahead adds rows for the words after the command, after the other plugins', async ($, on) => {
  world(on, { tokens: at(12), store: { [`settings:${PROJECT}`]: { stop: percent(65) } } })
  on('prompt.autocomplete', () => ({ suggestions: [OTHER_ROW] }))
  await $.session.start(START)

  expect((await autocomplete($, typing('/compact-warning s'))).suggestions).toEqual([
    OTHER_ROW,
    { text: 'stop ', description: 'second nudge · now 65%' },
    { text: 'subagents ', description: 'ask subagents too · now on' },
    { text: 'settings', description: 'change the settings in a pane' },
  ])
  expect((await autocomplete($, typing('/COMPACT-WARNING project unattended of'))).suggestions).toEqual([
    OTHER_ROW,
    { text: 'off', description: 'unattended off · now' },
  ])
  // A value typed freely gets no rows of the mod's.
  expect((await autocomplete($, typing('/compact-warning stop 3'))).suggestions).toEqual([OTHER_ROW])
})

test('the typeahead does no work for a draft that is not the command', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  on('prompt.autocomplete', () => ({ suggestions: [OTHER_ROW] }))
  // Nobody at the prompt: the start reads no settings, so none are kept yet.
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })

  await autocomplete($, typing('fix the stop s'))
  expect(w.rootReads).toBe(0)
  // The command's own draft does read them.
  await autocomplete($, typing('/compact-warning s'))
  expect(w.rootReads).toBe(1)
})

test('the typeahead leaves every other draft alone, and so does a mod that is off', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  on('prompt.autocomplete', () => ({ suggestions: [OTHER_ROW] }))
  await $.session.start(START)

  expect((await autocomplete($, typing('fix the stop s'))).suggestions).toEqual([OTHER_ROW])
  expect((await autocomplete($, typing('/compact s'))).suggestions).toEqual([OTHER_ROW])
  expect((await autocomplete($, typing('please /compact-warning s'))).suggestions).toEqual([OTHER_ROW])
  // The cursor in the command itself: the draft before the token is empty.
  const inCommand = '/compact-warning stop'
  expect((await autocomplete($, { text: inCommand, cursor: 5, token: '/comp', start: 0 })).suggestions).toEqual([
    OTHER_ROW,
  ])

  w.version = '2.1.311'
  await $.command.run(STATUS_COMMAND)
  expect((await autocomplete($, typing('/compact-warning s'))).suggestions).toEqual([OTHER_ROW])
})

test('a prompt carries the nudge too, and a slash command none', async ($, on) => {
  const w = world(on, { tokens: at(81) })
  await $.session.start(START)
  await $.prompt.submit({
    text: '/help',
    command: { name: 'help', args: '' },
    wait: false,
    origin: { kind: 'composer' },
  })
  await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } })

  expect(w.prompts[0]?.context).toEqual([])
  expect(w.prompts[1]?.context[0]).toContain('look for a good breakpoint')
})

test('a proposal becomes a /compact line when the turn ends', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  const stored = await propose($, '  Keep the plan.  ')

  expect(String(stored.result)).toContain('Stored.')
  expect(String(stored.result)).toContain('End your turn now')
  expect(String(stored.result)).not.toContain('Still running')
  expect(w.fills).toEqual([])

  await endTurn($, clock)
  expect(w.fills).toEqual(['/compact Keep the plan.'])
  expect(last(w.toasts)).toContain('Press Enter')
  expect(last(w.statuses)).toBe('context at 85% of auto-compact · /compact ready')

  // Offered once: a later turn end leaves the prompt box alone.
  w.draft = ''
  await endTurn($, clock)
  expect(w.fills.length).toBe(1)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await band($, surface)

    expect(await ui.find({ type: 'Text', text: /Ready to compact at 85% of auto-compact\./ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^ Run \/compact: the saved instructions apply\.$/ })).toBeDefined()
    // The proposal has the row: the green line of the start check gives way.
    expect(await ui.find({ type: 'Text', text: /is working/ })).toBeUndefined()
    expect(await ui.find({ type: 'Button', text: 'Hide' })).toBeDefined()
    await ui.press({ key: 'fill' })
    await ui.unmount()
  }

  expect(w.fills.length).toBe(3)
})

test('a proposal names the agents that are still running', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, {
    tokens: at(85),
    agents: [
      agent({ id: 'a1', description: 'Search the logs', status: 'running' }),
      agent({ id: 'a2', description: 'Read the docs', status: 'completed' }),
      // Spawned by a1: it reports to a1, not to the main conversation.
      agent({ id: 'a3', description: 'Count the lines', status: 'running', parentId: 'a1' }),
    ],
  })
  await $.session.start(START)
  const stored = await propose($, 'Keep the plan.')

  expect(String(stored.result)).toContain(
    'Still running, as far as the mod can tell: agent "Search the logs" (Explore, id a1). Each one may report',
  )
  expect(String(stored.result)).toContain('Then end your turn, with one or two lines')
  expect(String(stored.result)).not.toContain('a2')
  expect(String(stored.result)).not.toContain('a3')

  // The proposal is stored all the same.
  await endTurn($, clock)
  expect(w.fills).toEqual(['/compact Keep the plan.'])
})

test('a background task is named until the mod sees its end', async ($, on) => {
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)

  w.toolResult = { backgroundTaskId: 'b1' }
  await $.tool.call({ tool: 'Bash', command: 'npm run build', description: 'Build the site' })
  w.toolResult = { status: 'async_launched', taskId: 'w1', workflowName: 'review-changes' }
  await $.tool.call({ tool: 'Workflow', script: 'export const meta = {}' } as never)
  // A subagent's command reports to the subagent, not to the main conversation.
  w.toolResult = { backgroundTaskId: 'b2' }
  await $.tool.call({ tool: 'Bash', command: 'npm test', agentId: 'a1' })
  w.toolResult = {}

  const first = await propose($, 'Keep the plan.')
  expect(String(first.result)).toContain(
    'Still running, as far as the mod can tell: command "Build the site" (id b1); workflow "review-changes" (id w1). Each',
  )
  expect(String(first.result)).not.toContain('b2')

  // The command's notification says it ended.
  await $.prompt.submit({
    text: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>',
    wait: false,
    origin: { kind: 'task-notification' },
  })
  const second = await propose($, 'Keep the plan.')
  expect(String(second.result)).toContain('can tell: workflow "review-changes" (id w1). Each')

  // The model stops the workflow.
  w.toolResult = { message: 'Stopped', task_id: 'w1', task_type: 'local_workflow' }
  await $.tool.call({ tool: 'TaskStop', task_id: 'w1' } as never)
  const third = await propose($, 'Keep the plan.')
  expect(String(third.result)).not.toContain('Still running')
  expect(String(third.result)).toContain('End your turn now')
})

test('an agent list that fails holds no proposal back', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), isAgentListBroken: true })
  await $.session.start(START)
  const stored = await propose($, 'Keep the plan.')

  expect(String(stored.result)).toContain('Stored.')
  expect(last(w.statuses)).toContain('error in the agent list:')
  expect(w.toasts.join('\n')).toContain('Error in the agent list')

  await endTurn($, clock)
  expect(w.fills).toEqual(['/compact Keep the plan.'])
})

test('a draft the person is typing is kept', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), draft: 'half a thought' })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)

  expect(w.fills).toEqual([])
  expect(w.draft).toBe('half a thought')
  expect(last(w.toasts)).toContain('Type /compact')
})

test('instructions that are empty are refused', async ($, on) => {
  world(on, { tokens: at(85) })
  await $.session.start(START)
  const ran = await propose($, '   ')

  expect(ran.deny).toContain('Give `instructions`')
})

test('an automatic compaction uses the stored instructions', async ($, on) => {
  const w = world(on, { tokens: at(90) })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })

  expect(w.compactions).toEqual([{ trigger: 'auto', instructions: `Keep the plan.\n\n${SPENT}` }])

  // The compaction cleared the proposal and the nudges.
  w.tokens = undefined
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(w.compactions[1]).toEqual({ trigger: 'auto', instructions: UNPREPARED })

  w.tokens = at(80)
  const ran = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(ran.context?.[0]).toContain('look for a good breakpoint')
})

test("instructions the person typed win, and a subagent gets none of the main conversation's", async ($, on) => {
  const w = world(on, { tokens: at(90) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a1' })
  await $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'my own' })

  expect(w.compactions).toEqual([
    { trigger: 'auto', instructions: SUBAGENT_UNPREPARED },
    // Their words stand, and the summary is told that the mod's notes are over.
    { trigger: 'manual', instructions: `my own\n\n${SPENT}` },
  ])
})

test('Enter on the filled line counts as the stored instructions', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  await $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'Keep the plan.' })

  expect(w.compactions).toEqual([{ trigger: 'manual', instructions: `Keep the plan.\n\n${SPENT}` }])
})

test('a proposal the conversation has moved on from is used with a caveat', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)

  w.tokens = at(85) + 20_000
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(last(w.statuses)).toBe(
    'context at 87% of auto-compact · /compact ready, saved 20k tokens ago',
  )

  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(w.compactions[0]?.instructions).toContain('Keep the plan.\n\n(These instructions were written about 20k tokens')
})

test('no summary is computed ahead of time', async ($, on) => {
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')

  const ahead = await $.session.compact({ trigger: 'precompute', messages: MESSAGES })
  expect(ahead.skip).toContain('the summary is written when the compaction runs')
  expect(w.compactions).toEqual([])

  // Nor for a subagent: its instructions come late.
  const early = await $.session.compact({ trigger: 'precompute', messages: MESSAGES, agentId: 'a1' })
  expect(early.skip).toContain('the summary is written when the compaction runs')
  expect(w.compactions).toEqual([])

  // The proposal is still there for the compaction that comes.
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(w.compactions[0]).toEqual({ trigger: 'auto', instructions: `Keep the plan.\n\n${SPENT}` })
})

test('with no proposal a compaction is told what a summary keeps', async ($, on) => {
  const w = world(on, { tokens: at(97) })
  await $.session.start(START)
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })

  expect(w.compactions).toEqual([{ trigger: 'auto', instructions: UNPREPARED }])
})

test('unattended, the mod compacts and tells the session to go on', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), settings: { isUnattended: true } })
  await $.session.start(START)
  const stored = await propose($, 'Keep the plan.')

  expect(String(stored.result)).toContain('compacts the conversation')

  await $.turn.complete(TURN_END)
  expect(w.fills).toEqual([])
  expect(w.compactions).toEqual([])

  await clock.advance(1000)
  expect(w.compactions).toEqual([{ trigger: 'plugin', instructions: `Keep the plan.\n\n${SPENT}` }])
  expect(w.prompts.map(prompt => prompt.text)).toEqual([
    expect.stringMatching(GO_ON) as unknown as string,
  ])
})

test('the percentages are settings', async ($, on) => {
  mock.clock(on)
  world(on, { tokens: at(21), settings: { warn: percent(10), stop: percent(20) } })
  await $.session.start(START)
  const ran = await $.tool.call({ tool: 'Bash', command: 'ls' })

  expect(ran.context?.[0]).toContain('Stop at the next breakpoint')
})

test('a nudge set as a token count comes at that size', async ($, on) => {
  mock.clock(on)
  const w = world(on, {
    tokens: 249_000,
    settings: { warn: tokens(250_000), stop: tokens(300_000) },
  })
  await $.session.start(START)

  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context ?? []).toEqual([])

  w.tokens = 250_000
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain(
    'look for a good breakpoint',
  )

  w.tokens = 300_000
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain(
    'Stop at the next breakpoint',
  )
})

test('on a small window the nudges come earlier, and the green line says where', async ($, on) => {
  mock.clock(on)
  // A 200k window: auto-compaction fires at 167 000 tokens.
  const w = world(on, { tokens: 113_000, limit: 167_000 })
  await $.session.start(START)

  expect((await greenDetail($))?.text).toBe(
    ' · nudges at 124k and 137k tokens · auto-compact at 167k',
  )
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context ?? []).toEqual([])

  // 82% of the point: 30 000 tokens remain for the hand-over.
  w.tokens = 137_000
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain(
    'Stop at the next breakpoint',
  )
})

test('with auto-compaction off the mod measures against the window', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: 100_000, limit: undefined })
  await $.session.start(START)

  // The window is 1M tokens: the nudges come at 80% and 88% of it.
  expect((await greenDetail($))?.text).toBe(
    ' · nudges at 800k and 880k tokens · auto-compact is off',
  )

  w.tokens = 800_000
  const ran = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(ran.context?.[0]).toContain('The context window is 80% full (800k of 1M tokens)')
  expect(last(w.statuses)).toBe('context window 80% full · looking for a breakpoint')
})

test('a failure inside the mod shows, and the tool call still answers', async ($, on) => {
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  w.isUsageBroken = true
  const ran = await $.tool.call({ tool: 'Bash', command: 'ls' })

  expect(ran.deny).toBeUndefined()
  expect(last(w.statuses)).toContain('error in tool.call:')
  expect(last(w.toasts)).toContain('Error in tool.call:')
  expect(last(w.toasts)).toContain('Run /compact-warning for what to do.')
})

test('a /clear forgets the proposal', async ($, on) => {
  const w = world(on, { tokens: at(90) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })

  expect(w.compactions).toEqual([{ trigger: 'auto', instructions: UNPREPARED }])
})

/** A turn that starts and ends with no word of the mod's, on a prompt of the person. */
const say = ($: Engine, words = 'go on') =>
  $.prompt.submit({ text: words, wait: false, origin: { kind: 'composer' } })

/** Raises what the prompt box raises when the engine writes it, as after a rewind. The kit's types lack the call. */
const engineFills = ($: Engine, words: string): Promise<unknown> =>
  ($.prompt as unknown as { change: (box: object) => Promise<unknown> }).change({
    text: words,
    cursor: words.length,
    origin: { kind: 'engine' },
  })

test('a call that nothing asked for is refused, and offers no compaction', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: 211_000 })
  await $.session.start(START)
  // Too long as well: the draft is not worth a second one, so the first reason comes first.
  const ran = await propose($, 'x'.repeat(4517))

  expect(ran.deny).toMatch(/^Not stored: no compaction is due, .* The context is at 21% of the point/)
  await endTurn($, clock)
  expect(w.fills).toEqual([])
  expect(w.toasts).toEqual([])
  expect(w.statuses.every(line => line === '')).toBe(true)
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('\nProposal: none')
})

test('right after a compaction an old request to call again is refused, also unattended', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(90), settings: { isUnattended: true } })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })

  // Before the first response after it, the size is not known either.
  w.tokens = undefined
  expect((await propose($, 'Keep the plan.')).deny).toMatch(/^Not stored: no compaction is due/)
  w.tokens = at(21)
  expect((await propose($, 'Keep the plan.')).deny).toMatch(/^Not stored: no compaction is due/)
  await endTurn($, clock)
  expect(w.compactions.length).toBe(1)
})

test('a compaction the person asked for in words is offered far below the nudges', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(21) })
  await $.session.start(START)
  expect(String((await propose($, 'Keep the plan.', ASKED)).result)).toContain('Stored. The context is at 21%')
  await endTurn($, clock)
  expect(w.fills).toEqual(['/compact Keep the plan.'])

  // They go on instead. No automatic compaction is near, so the model is not asked to renew it.
  w.draft = ''
  await say($)
  expect(w.prompts[0]?.context).toEqual([])
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Proposal: ready for /compact\nKeep the plan.')
})

test('only the word true says that the person asked', async ($, on) => {
  world(on, { tokens: at(21) })
  await $.session.start(START)

  for (const isRequestedByUser of [false, 'false', 'true', 1, null]) {
    expect((await propose($, 'Keep the plan.', { isRequestedByUser })).deny).toMatch(/^Not stored/)
  }
})

test('while a proposal waits the model renews it, and the person is not offered it again', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(81), calls: ['toolu_1', 'toolu_2', 'toolu_3'] })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  expect(w.fills).toEqual(['/compact Keep the plan.'])
  const toasts = w.toasts.length
  expect(last(w.toasts)).toContain('is in the prompt box. Press Enter')

  // The person empties the box and goes on.
  w.draft = ''
  w.tokens = at(81) + 500
  await say($)
  expect(w.prompts[0]?.context).toEqual([expect.stringContaining('This note is for this turn only.') as unknown as string])
  const renewed = await propose($, 'Keep the new plan.', { tool_use_id: 'toolu_2' })
  expect(String(renewed.result)).toMatch(/^Stored, in place of the earlier proposal\. .* Go on with your turn\.$/)
  await endTurn($, clock)
  expect(w.fills.length).toBe(1)
  expect(w.toasts.length).toBe(toasts)

  // The second nudge is a new reason: the next proposal is offered.
  w.tokens = at(88)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the newest plan.', { tool_use_id: 'toolu_3' })
  await endTurn($, clock)
  expect(w.fills).toEqual(['/compact Keep the plan.', '/compact Keep the newest plan.'])

  // Asked for while the line waits, the offer takes the line's place, and says so.
  await propose($, 'Keep the last plan.', { ...ASKED, tool_use_id: 'toolu_3' })
  await endTurn($, clock)
  expect(w.draft).toBe('/compact Keep the last plan.')
  expect(last(w.toasts)).toContain('is in the prompt box. Press Enter')
})

test('Hide holds while a proposal is renewed', async ($, on) => {
  const clock = mock.clock(on)
  world(on, { tokens: at(81) })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  const ui = await band($)
  await ui.press({ key: 'hide' })
  await propose($, 'Keep the new plan.')
  await endTurn($, clock)

  expect(await ui.find({ type: 'Text', text: /Ready to compact/ })).toBeUndefined()
  await ui.unmount()
})

test('a line that waits in the prompt box follows the proposal that is renewed', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(81) })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)

  // A report starts a turn; the line still waits in the box.
  await propose($, 'Keep the new plan.')
  expect(w.draft).toBe('/compact Keep the new plan.')

  // A line the person has changed is theirs.
  w.draft = '/compact Keep the new plan. And the tests.'
  await propose($, 'Keep the newest plan.')
  expect(w.draft).toBe('/compact Keep the new plan. And the tests.')
})

test('a /compact that waited in the queue with an older line uses the newest instructions', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(81) })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)

  // The person presses Enter while a turn runs, and the proposal is renewed in it.
  w.draft = ''
  await propose($, 'Keep the new plan.')
  await $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'Keep the plan.' })
  expect(w.compactions).toEqual([{ trigger: 'manual', instructions: `Keep the new plan.\n\n${SPENT}` }])
})

test('an automatic compaction takes the line out of the prompt box, and a queued one does not compact again', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(90) })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  expect(w.draft).toBe('/compact Keep the plan.')
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(w.draft).toBe('')

  w.tokens = at(10)
  const late = await $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'Keep the plan.' })
  expect(late.skip).toContain('this /compact line is from an earlier proposal that no longer holds')
  expect(w.compactions.length).toBe(1)

  // The person's own /compact runs, with their words or none, and so does an automatic one.
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  await $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'my own' })
  await $.session.compact({ trigger: 'auto', messages: MESSAGES, instructions: 'Keep the plan.' })
  expect(w.compactions.slice(1)).toEqual([
    { trigger: 'manual', instructions: UNPREPARED },
    { trigger: 'manual', instructions: `my own\n\n${SPENT}` },
    { trigger: 'auto', instructions: `Keep the plan.\n\n${SPENT}` },
  ])
})

test('a draft of the person outlives a compaction', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(90) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  w.draft = 'half a thought'
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })

  expect(w.draft).toBe('half a thought')
})

test('a compaction that is skipped keeps the proposal and its line', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(90), compactionSkip: 'on hold' })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })

  expect(w.draft).toBe('/compact Keep the plan.')
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Proposal: ready for /compact')
})

test('the hand-over waits while the next message has started a turn', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await $.turn.start({ text: 'one', turnId: 't1' })
  await propose($, 'Keep the plan.')
  await $.turn.complete(TURN_END)
  // The message the person had queued starts at once.
  await clock.advance(20)
  await $.turn.start({ text: 'two', turnId: 't2' })
  await clock.advance(1000)
  expect(w.fills).toEqual([])

  // A subagent's turns are no turns of this conversation: they neither hold it up nor end its turn.
  await $.turn.complete({ ...TURN_END, turnId: 't9', agentId: 'a1' })
  await clock.advance(1000)
  expect(w.fills).toEqual([])
  await $.turn.complete({ ...TURN_END, turnId: 't2' })
  await $.turn.start({ text: 'dig', turnId: 't3', agentId: 'a1' })
  await clock.advance(499)
  expect(w.fills).toEqual([])
  await clock.advance(1)
  expect(w.fills).toEqual(['/compact Keep the plan.'])
})

test('a turn the person stopped leaves the prompt box to them', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock, 'aborted')

  expect(w.fills).toEqual([])
  expect(last(w.toasts)).toBe('Ready to compact. Type /compact and press Enter: the saved instructions are used.')
  const ui = await band($)
  await ui.press({ key: 'fill' })
  expect(w.fills).toEqual(['/compact Keep the plan.'])
  await ui.unmount()
})

test('a rewind to before the proposal takes it back, its line too, and the nudge comes again', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), calls: ['toolu_0', CALL] })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)

  // Its size alone does not tell: the context is hardly smaller.
  w.tokens = at(84)
  w.calls = []
  w.draft = 'the message again'
  await engineFills($, 'the message again')
  expect(last(w.statuses)).toBe('')
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('\nProposal: none')

  await say($)
  expect(w.prompts[0]?.context).toEqual([
    expect.stringContaining('Keep working, and look for a good breakpoint.') as unknown as string,
  ])
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(w.compactions).toEqual([{ trigger: 'manual', instructions: UNPREPARED }])
})

test('a proposal survives a rewind that keeps its call, and a transcript that cannot be read', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  w.tokens = at(82)
  await engineFills($, 'the message again')
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Proposal: ready for /compact')

  w.isTranscriptBroken = true
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Proposal: ready for /compact')
})

test('once the limit grows a nudge no longer holds, and what it asked for goes', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: 150_000, limit: 167_000 })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  expect(w.draft).toBe('/compact Keep the plan.')

  // The person switches to a model with a large window: 15% of its point. The model still
  // reads the nudge above, so it is told.
  w.limit = LIMIT
  w.tokens = 150_500
  await say($)
  expect(w.prompts[0]?.context).toEqual([
    '[compact-warning] The earlier note about the context no longer holds: no compaction is due now. Go on as you would without it. If the user has asked for a compaction themselves, their request still stands.',
  ])
  expect(w.draft).toBe('')
  expect(last(w.statuses)).toBe('')
})

for (const reason of ['clear', 'resume'] as const) {
  test(`after /${reason} the proposal, its line and the nudge are forgotten`, async ($, on) => {
    const clock = mock.clock(on)
    const w = world(on, { tokens: at(90) })
    await $.session.start(START)
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await propose($, 'Keep the plan.')
    await endTurn($, clock)
    await $.session.end({ reason, sessionId: 's1', resume: { id: 's1' } })

    expect(w.draft).toBe('')
    const report = (await $.command.run(STATUS_COMMAND)).text
    expect(report).toContain('none sent yet\n')
    expect(report).toContain('\nProposal: none')
  })
}

test('an unattended compaction tells the summary when its instructions are old', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), settings: { isUnattended: true } })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await $.turn.complete(TURN_END)
  // A report starts a turn before the compaction, and the conversation moves on in it.
  await $.turn.start({ text: 'report', turnId: 't2' })
  await clock.advance(500)
  expect(w.compactions).toEqual([])
  w.tokens = at(85) + 20_000
  await $.turn.complete({ ...TURN_END, turnId: 't2' })
  await clock.advance(500)

  expect(w.compactions.map(each => each.instructions)).toEqual([
    `Keep the plan.\n\n(These instructions were written about 20k tokens of conversation ago. Where the later conversation differs from them, the later conversation wins.)\n\n${SPENT}`,
  ])
})

for (const isUnattended of [false, true]) {
  const mode = isUnattended ? 'unattended' : 'attended'

  test(`a hand-over that was put off does not come back after the person stops the next turn, ${mode}`, async ($, on) => {
    const clock = mock.clock(on)
    const w = world(on, { tokens: at(85), settings: { isUnattended } })
    await $.session.start(START)
    await $.turn.start({ text: 'one', turnId: 't1' })
    await propose($, 'Keep the plan.')
    await $.turn.complete(TURN_END)
    await clock.advance(20)
    await $.turn.start({ text: 'two', turnId: 't2' })
    await clock.advance(280)
    await $.turn.complete({ ...TURN_END, turnId: 't2', reason: 'aborted', isAborted: true })
    await clock.advance(1000)

    expect(w.fills).toEqual([])
    expect(w.compactions).toEqual([])
    expect(w.toasts).toEqual(['Ready to compact. Type /compact and press Enter: the saved instructions are used.'])
  })

  test(`nothing is handed over while a compaction runs, ${mode}`, async ($, on) => {
    const clock = mock.clock(on)
    const w = world(on, { tokens: at(85), settings: { isUnattended } })
    await $.session.start(START)
    await propose($, 'Keep the plan.')
    await $.turn.complete(TURN_END)

    // The person's /compact was queued: it starts as the turn ends, and takes a while.
    let release = () => {}
    w.compactionHold = new Promise(done => {
      release = done
    })
    const running = $.session.compact({ trigger: 'manual', messages: MESSAGES })
    await clock.advance(1000)
    expect(w.fills).toEqual([])
    expect(w.toasts).toEqual([])
    release()
    await running
    await clock.advance(1000)

    expect(w.fills).toEqual([])
    expect(w.compactions.map(each => each.trigger)).toEqual(['manual'])
    expect(w.prompts).toEqual([])
  })
}

test('a turn whose end is heard after the next one began does not hand over into it', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await $.turn.start({ text: 'one', turnId: 't1' })
  await propose($, 'Keep the plan.')
  await $.turn.start({ text: 'two', turnId: 't2' })
  await $.turn.complete(TURN_END)
  await clock.advance(1000)

  expect(w.fills).toEqual([])
})

test('a compaction the person cancels leaves the proposal, and the prompt box to them', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), compactionError: 'Request was aborted.' })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await $.turn.complete(TURN_END)
  await $.session.compact({ trigger: 'manual', messages: MESSAGES }).catch(() => undefined)
  await clock.advance(1000)

  expect(w.fills).toEqual([])
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Proposal: ready for /compact\nKeep the plan.')
})

test('an unattended compaction that fails is offered to the person, and tried again at the end of the next turn', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), settings: { isUnattended: true }, compactionError: 'Connection error.' })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  expect(last(w.toasts)).toBe('Ready to compact. Type /compact and press Enter: the saved instructions are used.')
  expect(w.fills).toEqual([])

  // A report of a subagent starts and ends a turn.
  w.compactionError = undefined
  await endTurn($, clock)
  expect(w.compactions.length).toBe(1)
})

test('the request of now holds for the turn that its prompt starts, and no longer', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(21) })
  await $.session.start(START)
  const asked = 'The compact-warning plugin sent a message:\n[compact-warning] The user ran /compact-warning now: they want to compact'

  // Claude answers in words, and the person lets it go. A later call is nobody's request.
  await $.turn.start({ text: asked, turnId: 't1' })
  await $.turn.complete(TURN_END)
  await $.turn.start({ text: 'never mind', turnId: 't2' })
  expect((await propose($, 'Keep the plan.')).deny).toMatch(/^Not stored/)
  await $.turn.complete({ ...TURN_END, turnId: 't2' })

  await $.turn.start({ text: asked, turnId: 't3' })
  expect(String((await propose($, 'Keep the plan.')).result)).toContain('Stored.')
  await $.turn.complete({ ...TURN_END, turnId: 't3' })
  await clock.advance(500)
  expect(w.fills).toEqual(['/compact Keep the plan.'])

  // Asked again, the person gets a new offer, in place of the old line.
  await $.turn.start({ text: asked, turnId: 't4' })
  await propose($, 'Keep the new plan.')
  await $.turn.complete({ ...TURN_END, turnId: 't4' })
  await clock.advance(500)
  expect(w.draft).toBe('/compact Keep the new plan.')
  expect(w.toasts.length).toBe(2)
})

test('settings that cannot be read take no proposal back', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: 260_000, settings: { warn: tokens(250_000), stop: tokens(300_000) } })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')

  // The next reading of the store fails, and the defaults hold for a while: 260k is far under them.
  w.isStoreBroken = true
  await $.command.run(STATUS_COMMAND)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  w.isStoreBroken = false
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Keep the plan.')
})

test('a call that the transcript does not list is offered all the same', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), calls: ['toolu_script'] })
  await $.session.start(START)
  // Made inside a script, the call has an id of its own.
  await propose($, 'Keep the plan.', { tool_use_id: 'toolu_inner' })
  w.tokens = at(85) + 900
  await endTurn($, clock)

  expect(w.fills).toEqual(['/compact Keep the plan.'])
})

test('a rewind is noticed at the next step, whichever comes first', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  const rewind = async (): Promise<void> => {
    w.calls = [CALL]
    w.draft = ''
    await propose($, 'Keep the plan.', ASKED)
    await endTurn($, clock)
    expect(last(w.statuses)).toContain('/compact ready')
    w.draft = ''
    w.calls = []
  }

  // The person's /compact: it gets no instructions from before.
  await rewind()
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(w.compactions).toEqual([{ trigger: 'manual', instructions: UNPREPARED }])

  // The report.
  await rewind()
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('\nProposal: none')

  // A prompt.
  await rewind()
  await say($)
  expect(last(w.statuses)).not.toContain('/compact ready')

  // The button of the row.
  await rewind()
  const fills = w.fills.length
  const ui = await band($)
  await ui.press({ key: 'fill' })
  await ui.unmount()
  expect(w.fills.length).toBe(fills)
  expect(last(w.statuses)).not.toContain('/compact ready')
})

test('a rewind in the moment before the hand-over leaves nothing to hand over', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await $.turn.complete(TURN_END)
  w.calls = []
  await clock.advance(500)

  expect(w.fills).toEqual([])
  expect(w.toasts).toEqual([])
})

test('what the person asked for stays when the context is far under the nudges', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: 150_000, limit: 167_000 })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  // They ask for the one a nudge brought up. Then the limit grows.
  await $.command.run(NOW_COMMAND)
  w.limit = LIMIT
  await $.command.run(STATUS_COMMAND)
  await say($)
  expect(w.draft).toBe('/compact Keep the plan.')

  // Renewed by the model, it is still theirs.
  await propose($, 'Keep the new plan.')
  await say($)
  expect(w.draft).toBe('/compact Keep the new plan.')
})

test('unattended, a proposal that is renewed after an offer compacts at the end of the turn', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), settings: { isUnattended: true } })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  // Offered to the person, who then walks away.
  await $.command.run(NOW_COMMAND)
  const renewed = await propose($, 'Keep the new plan.')
  expect(String(renewed.result)).toContain('End your turn now. The mod compacts the conversation')
  await endTurn($, clock)

  expect(w.compactions).toEqual([{ trigger: 'plugin', instructions: `Keep the new plan.\n\n${SPENT}` }])
})

test('a subagent that was asked can answer when its size cannot be read, and one that did not answer gets the shape alone', async ($, on) => {
  const w = world(on, { tokens: at(10), agents: [worker('a1', 920_000), worker('a2', 920_000)] })
  await $.session.start(START)
  await workerCall($, 'a1')
  await workerCall($, 'a2')
  w.isAgentListBroken = true
  const late = await $.tool.call({ tool: TOOL, instructions: 'Keep the task.', agentId: 'a1' } as never)
  expect(String(late.result)).toMatch(/^Stored\. Keep working/)

  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a2' })
  expect(w.compactions).toEqual([{ trigger: 'auto', instructions: SUBAGENT_UNPREPARED }])
})

test('with nobody at the prompt the model is not told to end its turn for the user', async ($, on) => {
  const w = world(on, { tokens: at(89) })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  const ran = await $.tool.call({ tool: 'Bash', command: 'ls' })
  const stored = await propose($, 'Keep the plan.')

  expect(w.fills).toEqual([])
  expect(`${ran.context?.[0]}\n${String(stored.result)}`).not.toMatch(/and end your turn|End your turn now|the user presses Enter/)
})

test('one failed reading does not stand once readings work again', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  w.isUsageBroken = true
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(last(w.statuses)).toContain('error in tool.call:')

  w.isUsageBroken = false
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  const report = (await $.command.run(STATUS_COMMAND)).text
  expect([last(w.statuses), report?.split('\n')[0]]).toEqual(['', 'Health: working'])
})

test('a rewind that takes the nudge out of the conversation lets it come again', async ($, on) => {
  const w = world(on, { tokens: at(88), calls: ['toolu_0'] })
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain('Stop at the next breakpoint')

  // No proposal was stored. The person rewinds to before the nudge.
  w.calls = []
  w.tokens = at(79)
  w.draft = 'the message again'
  await engineFills($, 'the message again')
  await say($)
  const line = last(w.statuses)
  w.tokens = at(89)
  const again = (await $.tool.call({ tool: 'Bash', command: 'ls' })).context ?? []
  expect([line, again.length]).toEqual(['', 1])
})

test('a nudge that is moved later stands down, and comes at its new place', async ($, on) => {
  const w = world(on, { tokens: at(88) })
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.command.run({ ...STATUS_COMMAND, args: 'warn 94%' })
  await $.command.run({ ...STATUS_COMMAND, args: 'stop 96%' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  const line = last(w.statuses)

  w.tokens = at(96)
  const again = (await $.tool.call({ tool: 'Bash', command: 'ls' })).context ?? []
  expect([line, again.length]).toEqual(['', 1])
})

test('the model is not told of an auto-compaction that was just turned off', async ($, on) => {
  const w = world(on, { tokens: at(70) })
  await $.session.start(START)
  w.limit = undefined
  w.tokens = at(81)
  const ran = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(ran.context?.[0] ?? '').not.toContain('the point where auto-compaction fires')
})

test('a limit that was lowered is noticed before it is reached', async ($, on) => {
  const w = world(on, { tokens: 300_000 })
  await $.session.start(START)
  // CLAUDE_CODE_AUTO_COMPACT_WINDOW or autoCompactWindow in the settings: 400k.
  w.limit = 367_000
  w.tokens = 340_000
  await say($)
  expect(w.prompts[0]?.context[0]).toContain('The context is at 92% of the point')
})

test('unattended turned on while a proposal waits compacts at the end of the next turn', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(89) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  await $.command.run({ ...STATUS_COMMAND, args: 'unattended on' })
  await endTurn($, clock)
  expect(w.compactions.length).toBe(1)
})

test('unattended, a proposal whose turn died on an API error compacts at the end of the next turn', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(89), settings: { isUnattended: true } })
  await $.session.start(START)
  expect(String((await propose($, 'Keep the plan.')).result)).toContain('The mod compacts the conversation')
  await $.turn.complete({ ...TURN_END, reason: 'error' })
  await clock.advance(500)
  await endTurn($, clock)
  expect(w.compactions.length).toBe(1)
})

test('with auto-compaction off the tool promises no automatic compaction', async ($, on) => {
  world(on, { tokens: 890_000, limit: undefined })
  await $.session.start(START)
  expect(String((await propose($, 'Keep the plan.')).result)).not.toContain('automatic compaction')
})

test('the row and the status line give the same age', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  w.tokens = at(85) + 9000
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  const ui = await band($)
  const hint = await ui.find({ type: 'Text', text: /^ Run \/compact/ })
  await ui.unmount()
  expect(last(w.statuses)).toContain('saved 9k tokens ago')
  expect(hint?.text).toContain('saved 9k tokens ago')
})

test('a subagent that did not answer is asked again once a larger limit fills', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(10), limit: 367_000, agents: [worker('a1', 330_000)] })
  await $.session.start(START)
  await workerCall($, 'a1')
  await workerCall($, 'a1')
  const asked = w.sends.length
  w.limit = LIMIT
  await clock.advance(6 * 60 * 1000)
  await $.command.run(STATUS_COMMAND)
  await workerCall($, 'a1')
  w.agents = [worker('a1', 930_000)]
  await workerCall($, 'a1')
  expect([asked, w.sends.length]).toEqual([2, 3])
})

test('the green line does not stand beside an error', async ($, on) => {
  mock.clock(on)
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  w.isUsageBroken = true
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(last(w.statuses)).toContain('error in tool.call:')
  expect(await greenLine($)).toBeUndefined()
})

test('the row does not offer a compaction that is running', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(89) })
  let finish: () => void = () => undefined
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  w.draft = ''
  w.compactionHold = new Promise<void>(resolve => {
    finish = resolve
  })
  // Enter on the line.
  const running = $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'Keep the plan.' })
  await clock.advance(1000)
  const ui = await band($)
  const row = await ui.find({ type: 'Text', text: /Ready to compact/ })
  await ui.unmount()
  const line = last(w.statuses)
  finish()
  await running
  expect(row?.text).toBeUndefined()
  expect(line).toBe('')
})

test('a reload in the middle of a compaction does not hold back later offers', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(89) })
  await $.session.start(START)
  // The reload takes the hook that would have noted the end of this compaction.
  w.compactionHold = new Promise<void>(() => undefined)
  void $.session.compact({ trigger: 'manual', messages: MESSAGES })
  await clock.advance(100)
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)

  expect(w.fills).toEqual(['/compact Keep the plan.'])
})

test('the open settings pane follows a change made by the command', async ($, on) => {
  mock.clock(on)
  world(on, { tokens: at(12) })
  await $.session.start(START)
  await $.command.run({ ...STATUS_COMMAND, args: 'settings' })
  const ui = await $.ui.mount({
    plugin: 'compact-warning',
    component: 'Pane',
    requestId: 'compact-warning-settings',
    surface: 'terminal',
    props: { bodyColumns: 100 },
  } as never)
  await $.command.run({ ...STATUS_COMMAND, args: 'stop 70%' })
  const shown = JSON.stringify(await (ui as { findAll: (q: object) => Promise<unknown[]> }).findAll({ type: 'Input' }))
  expect(shown).toContain('70%')
})

/** A conversation that holds a note of the mod's from before. */
const NOTED: SessionMessage[] = [
  { role: 'user', text: '[compact-warning] A compaction proposal is stored: call propose_compact again if the state changes.', toolUses: [] },
]

test('after claude --resume the first compaction still says that the old notes are over', async ($, on) => {
  const w = world(on, { tokens: undefined })
  await $.session.start(START)
  // Claude Code compacts a resumed conversation before its first message, or the person types /compact.
  await $.session.compact({ trigger: 'auto', messages: NOTED })
  expect(w.compactions[0]?.instructions ?? '').toContain(SPENT)
})

test('a nudge taken back by a larger limit is still in the conversation when it is compacted', async ($, on) => {
  const w = world(on, { tokens: 150_000, limit: 167_000 })
  await $.session.start(START)
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context?.[0]).toContain('Stop at the next breakpoint')
  w.limit = LIMIT
  await $.command.run(STATUS_COMMAND)
  const next = (await $.tool.call({ tool: 'Bash', command: 'ls' })).context ?? []
  await $.session.compact({ trigger: 'auto', messages: NOTED })
  // The model is told that the nudge is off, and the summary that the notes are over.
  expect([next.length, w.compactions[0]?.instructions]).toEqual([1, UNPREPARED])
})

test('a nudge on a prompt that a hook dropped comes again with the next one', async ($, on) => {
  const w = world(on, { tokens: at(81), isPromptDropped: true })
  await $.session.start(START)
  await say($)
  expect(w.prompts).toEqual([])
  w.isPromptDropped = false
  await say($)
  expect(w.prompts[0]?.context[0]).toContain('look for a good breakpoint')

  // It is given once: the context grows with it.
  w.tokens = at(81) + 500
  await say($)
  expect(w.prompts[1]?.context).toEqual([])
})

test('nobody at the prompt is handed nothing, also with unattended on, and a drawing surface counts as somebody', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), settings: { isUnattended: true } })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  expect([w.fills, w.toasts, w.compactions]).toEqual([[], [], []])

  // An app that draws the session has attached.
  w.surfaces = ['desktop']
  expect(String((await propose($, 'Keep the plan.')).result)).toContain('The mod compacts the conversation')
  await endTurn($, clock)
  expect(w.compactions.length).toBe(1)
})

test('with nobody at the prompt and auto-compaction off the model is not disturbed', async ($, on) => {
  world(on, { tokens: 890_000, limit: undefined })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  expect((await $.tool.call({ tool: 'Bash', command: 'ls' })).context ?? []).toEqual([])
})

test('a call right after a rewind is refused, also when no prompt of the person came between', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(21) })
  await $.session.start(START)
  await propose($, 'Keep the plan.', ASKED)
  await endTurn($, clock)
  // A skill that the person typed starts the next turn: such a prompt carries no notes.
  w.calls = []
  expect((await propose($, 'Keep the plan.', { tool_use_id: 'toolu_2' })).deny).toMatch(/^Not stored/)
})

/** A nudge, a proposal, and the line in the prompt box: where the person presses Enter. */
async function nudged($: Engine, clock: Clock): Promise<void> {
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
}

/** The person presses Enter on the line, and the compaction runs. */
async function enterLine($: Engine, w: World): Promise<void> {
  w.draft = ''
  await $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'Keep the plan.' })
}

test('after the /compact of a nudge Claude is told to go on, once', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await nudged($, clock)
  await enterLine($, w)
  await clock.advance(499)
  expect(w.prompts).toEqual([])
  await clock.advance(1)
  expect(w.prompts).toEqual([{ text: expect.stringMatching(GO_ON) as unknown as string, context: [] }])
  await clock.advance(5000)
  expect(w.prompts.length).toBe(1)
})

test('what comes next is left to a queued message, a report, or a person who writes', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await nudged($, clock)
  await enterLine($, w)
  await clock.advance(20)
  await $.turn.start({ text: 'continue as you were', turnId: 't2' })
  await clock.advance(5000)
  expect(w.prompts).toEqual([])
  await $.turn.complete({ ...TURN_END, turnId: 't2' })

  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  await enterLine($, w)
  w.draft = 'first look at'
  await clock.advance(5000)
  expect(w.prompts).toEqual([])
})

test('Claude is not told to go on when no nudge had stopped it', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(21) })
  await $.session.start(START)

  // The person asked for it, at a point of their own.
  await propose($, 'Keep the plan.', ASKED)
  await endTurn($, clock)
  await enterLine($, w)
  await clock.advance(5000)

  // Their own words, at a nudge with no proposal.
  w.tokens = at(85)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'my own' })
  await clock.advance(5000)

  // An automatic one, in a turn or of an idle session.
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await propose($, 'Keep the plan.')
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  await clock.advance(5000)
  expect(w.compactions.length).toBe(3)
  expect(w.prompts).toEqual([])
})

test('with continue off, and after a cancelled compaction, nothing is sent', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), compactionError: 'Request was aborted.' })
  await nudged($, clock)
  await enterLine($, w).catch(() => undefined)
  await clock.advance(5000)
  expect(w.prompts).toEqual([])

  w.compactionError = undefined
  expect((await $.command.run({ ...STATUS_COMMAND, args: 'continue off' })).text).toContain('Set continue to off.')
  await enterLine($, w)
  await clock.advance(5000)
  expect(w.compactions.length).toBe(1)
  expect(w.prompts).toEqual([])
})

test('unattended goes on also with continue off and past a draft that was left behind', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), draft: 'half a thought', settings: { isUnattended: true, isContinuing: false } })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  await clock.advance(500)

  expect(w.compactions.length).toBe(1)
  expect(w.prompts.length).toBe(1)
  expect(w.draft).toBe('half a thought')
})

test('unattended turned on while a proposal waits compacts at once, and not while a turn runs', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await nudged($, clock)
  await $.turn.start({ text: 'report', turnId: 't2' })
  await $.command.run({ ...STATUS_COMMAND, args: 'unattended on' })
  await clock.advance(5000)
  expect(w.compactions).toEqual([])

  // Turned off and on again when the session is idle: the person leaves now.
  await $.command.run({ ...STATUS_COMMAND, args: 'unattended off' })
  await $.turn.complete({ ...TURN_END, turnId: 't2' })
  await clock.advance(5000)
  expect(w.compactions).toEqual([])
  await $.command.run({ ...STATUS_COMMAND, args: 'project unattended on' })
  await clock.advance(1000)
  expect(w.compactions.map(each => each.trigger)).toEqual(['plugin'])
  expect(w.prompts.length).toBe(1)
  expect(w.draft).toBe('')
})

test('a proposal that an older version took far below the nudges goes at the next step', async ($, on) => {
  const clock = mock.clock(on)
  // As one real session held it after an update: taken at 21%, offered, and 301k tokens old.
  // At 56% the context is within the margin of the first nudge, which was never given.
  const w = world(on, { tokens: at(56), settings: { warn: percent(60) } })
  const old = { instructions: 'Keep the plan.', tokens: 211_000, isHandedOver: true }
  let isSeeding = true
  on('state.set', { plugin: 'compact-warning', key: 'proposal' }, (_, e, next) =>
    next(isSeeding ? { ...e, value: old as never } : e),
  )
  await propose($, 'Keep the plan.', ASKED)
  isSeeding = false
  // The reload.
  await $.session.start(START)
  expect(last(w.statuses)).toBe('context at 56% of auto-compact · /compact ready, saved 331k tokens ago')

  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(last(w.statuses)).toBe('')
  await endTurn($, clock)
  expect(w.fills).toEqual([])
  expect(w.toasts).toEqual([])
})

/** The mod's notes on each prompt, in a word each. */
const noteWord = (text: string): string =>
  /no longer holds/.test(text) ? 'OFF' : /proposal from earlier/.test(text) ? 'STALE' : /Stop at/.test(text) ? 'stop' : 'warn'
const notes = (w: World) => w.prompts.map(each => each.context.map(noteWord))
const kind = (ran: { context?: readonly string[] }) => (ran.context ?? []).map(noteWord)
const bash = ($: Engine) => $.tool.call({ tool: 'Bash', command: 'ls' })
const NOW_TEXT = 'The compact-warning plugin sent a message:\n[compact-warning] The user ran /compact-warning now: they want to compact'

test('messages that the person queues during one step bring the nudge once', async ($, on) => {
  const w = world(on, { tokens: at(81) })
  await $.session.start(START)
  await $.turn.start({ text: 'zero', turnId: 't0' })

  for (const words of ['one', 'two', 'three']) {
    await say($, words)
    // Such a message goes into the running turn, and the conversation's rows do not list it.
    w.entered = []
  }

  expect([notes(w), w.toasts.length]).toEqual([[['warn'], [], []], 1])
})

test('a context that is a little smaller at each prompt is not nudged again', async ($, on) => {
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)

  for (const size of [85, 84.7, 84.4, 84.1]) {
    w.tokens = at(size)
    await say($)
  }

  expect([notes(w), w.toasts.length]).toEqual([[['warn'], [], [], []], 1])
})

test('a completion that the person accepts during a turn takes no nudge back', async ($, on) => {
  const w = world(on, { tokens: at(81) })
  await $.session.start(START)
  await say($)
  await $.turn.start({ text: 'go on', turnId: 't1' })
  await engineFills($, 'a completion')
  const line = last(w.statuses)
  w.tokens = at(81) + 3000
  expect([line, kind(await bash($)), w.toasts.length]).toEqual(['context at 81% of auto-compact · looking for a breakpoint', [], 1])
})

test('a nudge that stood down to the first one is told once', async ($, on) => {
  const w = world(on, { tokens: at(88) })
  await $.session.start(START)
  await say($)
  w.tokens = at(82)
  const down = kind(await bash($))
  w.tokens = at(82) + 2000
  await say($)
  expect([down, notes(w)]).toEqual([['warn'], [['stop'], []]])
})

test('on a small window a swing of 9k tokens takes neither the nudge nor the proposal back', async ($, on) => {
  const w = world(on, { tokens: 124_100, limit: 167_000 })
  await $.session.start(START)
  const seen: string[] = []
  for (let turn = 0; turn < 3; turn += 1) {
    w.tokens = 124_100
    seen.push(...kind(await bash($)))
    await propose($, 'Keep the plan.')
    w.tokens = 115_000
    seen.push(...kind(await bash($)))
  }
  const report = (await $.command.run(STATUS_COMMAND)).text ?? ''
  expect([seen, w.toasts.length, report.includes('Proposal: none')]).toEqual([['warn'], 1, false])
})

test('in the turn of now the model does not read that no compaction is due', async ($, on) => {
  const w = world(on, { tokens: 150_000, limit: 167_000 })
  await $.session.start(START)
  await bash($)
  w.limit = LIMIT
  await $.command.run(STATUS_COMMAND)
  await $.turn.start({ text: NOW_TEXT, turnId: 't1' })
  expect(kind(await bash($))).toEqual([])
})

test('after an automatic compaction in the turn of now a call is refused', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(95) })
  await $.session.start(START)
  await $.turn.start({ text: NOW_TEXT, turnId: 't1' })
  await propose($, 'Keep the plan.')
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  w.tokens = at(5)
  const again = await propose($, 'Keep the plan.', { tool_use_id: 'toolu_2' })
  w.calls = ['toolu_2']
  await endTurn($, clock)
  expect([again.deny?.slice(0, 11), w.fills]).toEqual(['Not stored:', []])
})

test('an agent list that stays broken gives one toast', async ($, on) => {
  const w = world(on, { tokens: at(10), agents: [worker('a1', 950_000)], isAgentListBroken: true })
  await $.session.start(START)

  for (let i = 0; i < 4; i += 1) {
    await workerCall($, 'a1')
    await bash($)
  }

  expect(w.toasts.length).toBe(1)
})

test('a size that stays unreadable gives one toast at the ends of turns', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(10) })
  await $.session.start(START)
  w.isUsageBroken = true

  for (let i = 0; i < 4; i += 1) {
    await endTurn($, clock)
  }

  expect(w.toasts.length).toBe(1)
})

test('a rewind to a point that is larger than the size at the call takes the proposal back', async ($, on) => {
  const clock = mock.clock(on)
  // The turn before ended at 86%. Its thinking left with the next prompt, so the call was made at 85%.
  const w = world(on, { tokens: at(85) })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  w.tokens = at(86)
  w.calls = []
  await engineFills($, 'the message again')
  expect((await $.command.run(STATUS_COMMAND)).text).toContain('Proposal: none')
})

test('the result and the error of a compaction pass, also when the mod fails after it', async ($, on) => {
  const w = world(on, { tokens: at(85), compactionError: 'Request was aborted.' })
  await $.session.start(START)
  w.isUsageBroken = true
  await expect($.session.compact({ trigger: 'manual', messages: MESSAGES })).rejects.toThrow('no implementation for session.compact')
  w.compactionError = undefined
  w.compactionSkip = 'on hold'
  expect(await $.session.compact({ trigger: 'manual', messages: MESSAGES })).toEqual({ skip: 'on hold' })
  w.compactionSkip = undefined
  expect((await $.session.compact({ trigger: 'manual', messages: MESSAGES })).messages).toEqual(MESSAGES)
})

test('the first report after a command that failed says that it works', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  w.isUsageBroken = true
  await $.command.run(STATUS_COMMAND)
  w.isUsageBroken = false
  expect((await $.command.run(STATUS_COMMAND)).text).toMatch(/^Health: working/)
})

test('parallel calls while the size is unreadable give one toast', async ($, on) => {
  const w = world(on, { tokens: at(12) })
  await $.session.start(START)
  w.isUsageBroken = true

  for (let i = 0; i < 4; i += 1) {
    await Promise.all([bash($), bash($), bash($)])
  }

  expect(w.toasts.length).toBe(1)
})

test('a valid proposal stays when the context is a little under the nudge that a prompt carried', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(80.2) })
  await $.session.start(START)
  await say($)
  await $.turn.start({ text: 'go on', turnId: 't1' })
  await propose($, 'Keep the plan.')
  await $.turn.complete(TURN_END)
  await clock.advance(500)
  const line = w.draft
  w.tokens = at(79.8)
  await say($, 'and the tests')
  expect([line, w.draft]).toEqual(['/compact Keep the plan.', '/compact Keep the plan.'])
})

test('unattended, a compaction that fails is tried again by itself, a few times', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), settings: { isUnattended: true }, compactionError: 'Connection error.' })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)
  await clock.advance(59_000)
  w.compactionError = undefined
  expect(w.compactions).toEqual([])
  await clock.advance(2000)
  expect(w.compactions.length).toBe(1)
  await clock.advance(500)
  expect(w.prompts.length).toBe(1)
})

test('unattended, a compaction that keeps failing is left after five more tries', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), settings: { isUnattended: true }, compactionError: 'Connection error.' })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  await endTurn($, clock)

  for (let minute = 0; minute < 6; minute += 1) {
    await clock.advance(61_000)
  }

  w.compactionError = undefined
  await clock.advance(10 * 60_000)
  expect(w.compactions).toEqual([])
})

test('no prompt to go on is sent into a compaction that the person starts right after', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85) })
  await nudged($, clock)
  await enterLine($, w)
  w.compactionHold = new Promise<void>(() => undefined)
  void $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'my own' })
  await clock.advance(5000)
  expect(w.prompts).toEqual([])
})

test('another setting leaves a proposal that waits where it is', async ($, on) => {
  const clock = mock.clock(on)
  const w = world(on, { tokens: at(85), settings: { isUnattended: true } })
  await $.session.start(START)
  await propose($, 'Keep the plan.')
  // Offered to the person, who is at the prompt and changes something else.
  await $.command.run(NOW_COMMAND)
  await $.command.run({ ...STATUS_COMMAND, args: 'stop 90%' })
  await clock.advance(5000)
  expect(w.compactions).toEqual([])
})

test('with no proposal the summary is told by id what is running', async ($, on) => {
  const w = world(on, {
    tokens: at(21),
    agents: [
      agent({ id: 'a1', description: 'Search the logs', status: 'running' }),
      agent({ id: 'a2', description: 'Read the docs', status: 'completed' }),
    ],
  })
  await $.session.start(START)
  w.toolResult = { backgroundTaskId: 'b1' }
  await $.tool.call({ tool: 'Bash', command: 'npm run build', description: 'Build the site' })
  // Claude Code compacts a session that has been idle for an hour.
  await $.session.compact({ trigger: 'auto', messages: MESSAGES })
  expect(w.compactions[0]?.instructions).toContain(
    'back-and-forth. Running as the compaction starts, as far as the mod can tell: agent "Search the logs" (Explore, id a1); command "Build the site" (id b1). Where the user',
  )

  // Typed words stand alone, for a subagent too, and a list that fails holds nothing back.
  await $.session.compact({ trigger: 'auto', messages: MESSAGES, agentId: 'a1', instructions: 'theirs' })
  expect(w.compactions.pop()?.instructions).toBe(`theirs\n\n${SPENT}`)
  await $.session.compact({ trigger: 'manual', messages: MESSAGES, instructions: 'my own' })
  expect(w.compactions[1]?.instructions).toBe(`my own\n\n${SPENT}`)
  w.isAgentListBroken = true
  await $.session.compact({ trigger: 'manual', messages: MESSAGES })
  expect(w.compactions[2]?.instructions).toContain('can tell: command "Build the site" (id b1). Where')
})
