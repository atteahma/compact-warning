# Changelog

Each release names the Claude Code versions it was checked on. Claude Code ships almost
daily, so a release can stop working on a later version. The daily check in this repository
shows when that happens.

## 0.9.0

Checked on Claude Code 2.1.358. The tests also pass on 2.1.325, the oldest version it runs
on.

- **A compaction without a proposal gets instructions too.** Claude Code compacts a session
  that was idle for about an hour, at any size and often before the first nudge. The mod now
  tells every such summary what to keep: the plan, where the state stands, the decisions and
  what is still owed. It names the agents and background tasks that are running, by id. The
  same holds when you run `/compact` alone, and for a subagent that wrote no instructions.

## 0.8.0

Checked on Claude Code 2.1.358. The tests also pass on 2.1.325, the oldest version it runs
on.

- **Claude goes on after the compaction.** When you confirm the `/compact` line of a nudge,
  the mod tells Claude to go on with its work. The message says that it comes from the mod
  and approves nothing: what waits for your decision still waits. Nothing is sent when you
  have queued a message or begun to type. `/compact-warning continue off` turns it off.
- **`unattended on` takes a waiting proposal at once.** Before, it waited for the end of the
  next turn.
- **An unattended compaction that fails is tried again,** every minute, up to five times.
- **An unattended compaction leaves room for your message.** If you had queued one, Claude
  gets it alone, and not the mod's as well.

## 0.7.0

Checked on Claude Code 2.1.358. The tests also pass on 2.1.325, the oldest version it runs
on.

- **A compaction is offered only when there is a reason:** a nudge, `/compact-warning now`,
  or your own words. Before, the mod took any proposal, so an old note that a summary had
  carried over could bring up a compaction right after one
  ([issue 1](https://github.com/atteahma/compact-warning/issues/1)). With `unattended on` it
  would have run by itself.
- **Summaries no longer carry the mod's notes over.** Every summary is told that they are
  over.
- **The `/compact` line leaves the prompt box with its proposal.** After an automatic
  compaction it stayed there, and Enter compacted a second time.
- **The `/compact` line is the newest one.** When Claude renewed a proposal, the old line
  stayed in the prompt box, and Enter used the old instructions.
- **The line no longer lands between your messages.** With a message queued, the mod filled
  the prompt box just before that message's turn began. It now waits until the session is at
  rest. When you stop a turn, it leaves the box alone.
- **A rewind takes a proposal back** when it goes to before it. So does `/resume`, and a
  switch to a model with a larger window.
- **One offer for each nudge.** A proposal that Claude renews while you keep working no
  longer fills the prompt box again, and `Hide` holds.
- **A subagent's instructions are fresh.** One that proposed too early was not asked again,
  and its compaction used the early instructions.
- **`claude -p` runs to its end.** At a nudge Claude was told to end its turn for a person
  who was not there. It now stores its instructions and keeps working.
- **A nudge is taken back when it no longer holds,** after a rewind or when you move it with
  `warn` or `stop`. It then comes again at its place. Before, it could stay silent up to the
  automatic compaction.
- **A change of model or of the auto-compaction window counts from the next prompt on.** It
  could take five minutes.
- **`unattended on` also takes a proposal that already waits.** The end of the next turn
  compacts. So does one after a turn that ended in an error.
- **Nothing is offered while a compaction runs,** in the prompt box, above it or under it.
- **An error leaves the status line and the report** once the same work succeeds again.

## 0.6.0

Checked on Claude Code 2.1.337 and 2.1.354. The tests also pass on 2.1.325, the oldest
version it runs on.

- **A settings pane.** `/compact-warning settings` opens a pane with a row for each setting:
  its field, its default and what it is. Changes go to this machine or to this project.
  After a change, the setting's row says what changed or why a value was refused, also in
  the few rows the pane has on a small terminal. A refused value stays in its field, to be
  corrected. `project settings` opens it with the project chosen.
- **The typeahead knows the command.** As you type the words after `/compact-warning`, it
  offers the ones that fit: the settings with their values now, `now`, `help`, `reset`,
  `project` and `settings`, and `on` and `off` for `unattended` and `subagents`. Tab takes
  a row.
- **The status line of `now` matches.** When `now` drops a proposal whose state is gone,
  the status line no longer offers `/compact` for it.

## 0.5.0

Checked on Claude Code 2.1.337. The tests also pass on 2.1.325, the oldest version it runs
on, and on 2.1.332 and 2.1.333.

- **Compact now.** `/compact-warning now` asks Claude to write down its state and propose a
  compaction, without waiting for a nudge. When Claude's turn ends, the `/compact` line is
  in the prompt box. With `unattended on`, the mod compacts by itself.
- **A fresh proposal is used at once.** If one is stored and the conversation has not
  moved on, `now` puts its `/compact` line in the prompt box without asking Claude.
- **Asking Claude needs Claude Code 2.1.333 or later.** Older versions refuse a prompt from
  a mod's command. There `now` uses only a fresh proposal, and says why it cannot ask.
- **The report says how to get a proposal.** From Claude Code 2.1.333, its `Proposal:` line
  names `/compact-warning now` when no proposal is stored, or when the stored one is old.
- **A proposal whose state is gone is never offered.** After a rewind, `now` asks Claude
  for a new proposal.
- **The toast at the hand-over says where the line is:** "Ready to compact: the /compact
  line is in the prompt box."
- **A help list.** `/compact-warning help` shows the settings in a table: each with its
  value in this session, its default, and what it does. Under it come the other commands.
  `--help`, `-h` and `?` show the same.
- **A refusal shows the help list.** A word the command does not know gets its sentence, then
  the list, in place of the old eight lines.
- **The report points at the list.** One line, `Settings and commands: /compact-warning
  help`, replaces the two lines on how to change a setting.

## 0.4.0

Checked on Claude Code 2.1.332. The tests also pass on 2.1.325, the oldest version it runs
on.

- **Settings for one project.** `/compact-warning project stop 300k` changes a setting for
  the project you are in. It also holds in the folders inside it, and in a worktree that
  Claude Code made of it.
- **A project's setting wins over the machine's.** Where projects nest, the nearest one
  wins, setting by setting.
- **Nothing is written into the project.** Its settings stay in the mod's store on this
  machine.
- **`/compact-warning project reset` removes them.** Plain `reset` puts only the machine's
  settings back, and says when a project keeps its own.
- **The report shows them,** one line for each folder that sets something. A change to the
  machine's setting says when a project's setting overrides it.

## 0.3.1

Checked on Claude Code 2.1.330. The tests also pass on 2.1.325, the oldest version it runs
on.

- **The mod works on Claude Code 2.1.325 again.** Release 0.3.0 raised the floor to 2.1.326
  for its subagent part, and so turned the whole mod off on 2.1.325. Now only the subagent
  part needs 2.1.326. On 2.1.325, `/compact-warning` says that subagents are not asked.

## 0.3.0

Checked on Claude Code 2.1.328 and 2.1.330. The tests also pass on 2.1.326, the oldest
version it runs on.

- **A subagent's compaction follows the subagent's own instructions.** When 50k tokens
  remain before Claude Code compacts a subagent, the mod asks the subagent what the summary
  must keep. The subagent answers and keeps working, and the compaction uses its answer.
  Before, a subagent's compaction ran without instructions.
- **A setting turns that off.** `/compact-warning subagents off` leaves subagents alone.
- **Claude Code 2.1.326 or later.** Older versions do not tell a mod how full a subagent's
  context is. On Claude Code 2.1.325, an update keeps release 0.2.1.
- **The live check covers subagents.** `tools/live-check` runs a third session, and takes
  the names of the checks to run.

## 0.2.1

Checked on Claude Code 2.1.328.

- **The report says how updates arrive.** `/compact-warning` shows `Updates: automatic`, or
  `Updates: by hand` with the way to turn auto-update on. A fix for a break that a new
  Claude Code causes reaches nobody who updates by hand.
- **One notice about updates.** A copy that is updated by hand says so once, when a
  session starts.
- **The fix command names your marketplace.** When a hook fails, the report shows the
  update command for the marketplace your copy came from.
- **Proposals pass on the first try.** Claude is told to aim for 3,000 characters, and the
  tool takes up to 4,500. Before, it refused every proposal over 4,000, which was half of
  them: Claude writes up to the number it is given, and a little over.

## 0.2.0

The first public release. Checked on Claude Code 2.1.328.

- **Install with one line.** The mod needs no setup and asks for nothing.
- **Settings in the mod's own command.** `/compact-warning <setting> <value>` changes
  `warn`, `stop`, `reserve` or `unattended` for every session. `warn` and `stop` take a
  percentage or a token count.
- **Room for the hand-over.** On a small context window both nudges come earlier, so that
  30k tokens remain before auto-compaction.
- **Auto-compaction off.** The mod then measures against the whole context window.
- **Claude Code 2.1.325 or later.** On an older one the mod turns itself off and says why.
- **No new files.** If a project has no place for the session's state, Claude is told to
  create none.
- **Shorter texts.** Token counts read as Claude Code writes them (774k).

## 0.1.0

The first version, used privately. It warned at 80% and 88% of the auto-compaction point,
took a proposal through the `propose_compact` tool, and filled the prompt box with
`/compact <instructions>`.
