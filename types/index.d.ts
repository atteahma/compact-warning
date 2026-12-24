/** The strongest nudge the model has had since the context last shrank. */
export type Told = 'none' | 'warn' | 'stop'

/**
 * The compaction the model proposed. It is kept while it can still be used: until
 * a compaction runs, or its state leaves the conversation, or none is due.
 *
 * A mod that is reloaded keeps its state. So a field that a later version added
 * can be absent, in a proposal that an older version stored.
 */
export type Proposal = {
  /** What the summary must keep and drop, as the model wrote it. */
  instructions: string
  /** The context's size in tokens when it was proposed; null when unknown. */
  tokens: number | null
  /**
   * The strongest nudge the model had had when the /compact line was offered to
   * the person; null or absent while it was not offered.
   */
  offeredAt?: Told | null
  /**
   * True when the person asked for it. It then waits for them, however empty the
   * context is. One that a nudge asked for goes when the nudge no longer holds.
   */
  isAsked?: boolean
  /**
   * The id of the tool call that stored it. A rewind that takes the call out of
   * the conversation takes the proposal's state with it.
   */
  callId?: string
  /** True once the mod has found that call in the conversation: from then on its absence tells. */
  isListed?: boolean
  /** True when the person cancelled its compaction: with `unattended` on, it is then theirs to start. */
  isDeclined?: boolean
}

/** Where the model got its strongest nudge: how the mod knows whether the conversation still holds it. */
export type NudgePlace = {
  /** The context's size in tokens when the nudge was given. */
  tokens: number
  /** The id of the tool call whose result carried it. */
  callId?: string
  /** How the prompt that carried it begins; absent when a tool call did. */
  prompt?: string
}

/** The /compact line the mod last put in the prompt box. */
export type FilledLine = {
  /** The instructions in it. */
  instructions: string
  /** The box's text right after: how the mod knows its own line again. */
  text: string
}

/** What the mod holds for a subagent whose context is close to its compaction. */
export type SubagentState = {
  /** The compaction it proposed; null while it was asked and has not answered. */
  proposal: Pick<Proposal, 'instructions' | 'tokens'> | null
  /** How often the mod has asked it for one since its context last filled. */
  asked: number
}

/** One reading of the context against its limit. */
export type Gauge = {
  /** Input tokens of the last response. */
  tokens: number
  /**
   * The token count the context is measured against: where auto-compaction
   * fires, or the whole window while auto-compaction is off.
   */
  limit: number
  /** `tokens` as a whole percentage of `limit`. */
  percent: number
  /**
   * False while auto-compaction is off. Absent in a reading that an older
   * version of the mod stored, which counts as true.
   */
  isAutoCompact?: boolean
}

/** The line of the start check, shown for a few seconds. */
export type Greeting = {
  text: string
  /** The rest of the line, drawn dim. Absent in a value of an older version. */
  detail?: string
  /** True when the line says that the mod is off on this Claude Code. */
  isOff?: boolean
  /** When the line leaves, in milliseconds since the epoch. */
  until: number
}

/** Where the settings pane drew: its scope, and for the project scope, which project. */
export type PanePlace = {
  scope: Scope
  /** The project's folder; null for the machine's scope. */
  project: string | null
}

/** The result of the last change made in the settings pane. */
export type PaneResult = {
  /**
   * Where the pane draws after the change. It shows the result only while it
   * draws there: an outcome for a project is not shown for the machine.
   */
  place: PanePlace
  /**
   * The row that made the change, where the result shows: a setting's name, or
   * `buttons` for a reset. Inline the pane shows few rows, and the surface keeps
   * only the focused element in view, so the result stands on its row.
   */
  row: string
  /** The sentence the command would print for it, or the parser's refusal. */
  text: string
  /** True when the change was refused, and nothing changed. */
  isRefused: boolean
  /**
   * What the person typed into the field, when it was refused; null after a
   * change that took, and for a pick. The field then keeps that text, so that
   * the person corrects it, with the cursor where they left it.
   */
  typed: string | null
  /**
   * How many changes the pane has made since it opened, this one included. The
   * fields are keyed by it: the terminal empties a field when it submits, and
   * a field drawn under a new key shows its value again.
   */
  serial: number
}

/** Where a change to the settings goes: the machine's settings, or the project's. */
export type Scope = 'machine' | 'project'

/** What the settings pane keeps while it is open. */
export type SettingsPane = {
  /** Where the person chose a change to go; `scopeIn` gives where it goes. */
  scope: Scope
  /** The last change since the pane opened; null before the first. */
  result: PaneResult | null
}

declare module 'claude-code' {
  interface PluginState {
    'compact-warning': {
      told: Told
      toldAt: NudgePlace | null
      proposal: Proposal | null
      /** Kept after the line has left the box: a /compact that waits in the queue can still hold it. */
      filledLine: FilledLine | null
      /** True while the main conversation is compacted: nothing is offered then. */
      isCompacting: boolean
      gauge: Gauge | null
      isRowHidden: boolean
      greeting: Greeting | null
      /** By agent id. An entry goes when its subagent is compacted or ends its run. */
      subagents: Record<string, SubagentState>
      settingsPane: SettingsPane
    }
  }
}
