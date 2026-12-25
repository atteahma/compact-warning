# Development

This page is for someone who changes the mod. It assumes you know TypeScript and Claude
Code's [mod API](https://code.claude.com/docs/en/plugins/mods/reference).

## Work on a local copy

1. Clone the repository.
2. Install the mod from the clone, so that Claude Code reads the folder itself:

   ```sh
   claude plugin marketplace add "$PWD"
   claude plugin install compact-warning@compact-warning --scope user
   ```

3. Run `tools/check`.
4. After an edit, run `/reload-plugins` in each open session.

For the editor's types, run `claude --plugin-dir .` in the clone once and exit. Claude Code
then writes its API types to `.claude-plugin/types/`.

## The checks

| Script | What it does | Cost |
|---|---|---|
| `tools/check` | Runs `claude plugin validate --strict`, which also checks the types, and the tests. It needs no login. | A few seconds, free |
| `tools/live-check` | Runs four headless Haiku sessions. The first starts a background command and proposes twice: the tool must name the command while it runs, and not after it ended. The second proposes a compaction, then reads a large file until Claude Code compacts by itself: that compaction must receive the proposal. The third starts a subagent that reads until Claude Code compacts it: the subagent must be asked for its instructions, and its compaction must receive them. The fourth calls the tool with no reason, as an old summary can make a session do: the tool must refuse, and the session must go on. It needs a login. `tools/live-check subagents` runs one check alone. | About five minutes, about ten cents |
| `tools/version-guard <commit>` | Fails when the mod's code changed since that commit and its version did not. | Free |

- **`tools/check` after every change.** The tests run against stand-ins, so they are fast.
- **`tools/live-check` before a release.** Only a real session shows a change in Claude
  Code's own behavior. It uses the installed mod. To check another copy, name its folder in
  `CLAUDE_CODE_PLUGIN_DIRS`.
- **To look at the mod in a real session,** use the driver in
  `.claude/skills/run-compact-warning/`. Its `SKILL.md` has the commands, and Claude Code
  offers it as the skill `/run-compact-warning` in this repository.

## Releases

Every commit on `main` that changes the mod's code is a release. An installed copy moves
only when the version changes, so such a commit must raise it.

1. In the commit that changes `hooks/`, `types/` or the manifest, raise `version` in
   `.claude-plugin/plugin.json` and add the release to `CHANGELOG.md`.
2. Land it on `main`.
3. Run `tools/release`. It runs both checks and tags the commit `compact-warning--v<version>`.
4. Run `tools/release --push`, or push `main` and the tag by hand.

The tag matters. When a later release needs a newer Claude Code, a person on an older one
still gets the newest tagged release that fits. Claude Code looks up to five tags back.

A change to the README or the docs needs no release.

## The daily check

`.github/workflows/check.yml` runs `tools/check` on every push, and once a day, against
Claude Code's `latest` and `stable` channels. Claude Code ships almost daily. A red run on
a day without a push means that a new Claude Code broke the mod: fix it, and release.

The workflow also runs `tools/version-guard` on a push and on a pull request.

**The tests alone can stay green while a real session fails.** They run against stand-ins.
So the workflow has a third job, the live check. It runs `tools/live-check` once a day and
when you start the workflow by hand. It needs a login, which a repository secret gives:

```sh
claude setup-token
gh secret set CLAUDE_CODE_OAUTH_TOKEN
```

The first command makes a long-lived token for a Claude subscription. The second asks for
it and stores it as the secret. Without the secret the job says that it did not run, and
passes. Each run costs what four short Haiku sessions cost, against that subscription:
about ten cents at API prices.

**The schedule can stop.** In a public repository, GitHub turns scheduled workflows off
after 60 days without activity in the repository. Its docs give the reason: "to prevent
unnecessary workflow runs". To turn the schedule on again, open the Actions tab, or run
`gh workflow enable check.yml`.

- **The workflow has no step that keeps itself alive, on purpose.** GitHub has taken down
  the best-known action that did that, for a violation of its terms.
- **While the schedule is off, the badge in the README shows the last run,** however old
  it is. `tools/release` still runs the same checks before every release.

## Which Claude Code the mod runs on

The floor is stated twice, and `tools/check` fails when the two differ:

- **`engines` in the manifest.** From 2.1.323, Claude Code does not install, update or load
  a mod outside its range.
- **`MIN_VERSION` in `hooks/logic.ts`.** An older Claude Code does not read `engines` and
  loads the mod anyway. There the mod turns itself off: its hooks pass every event on, the
  start line says `compact-warning is off`, and `/compact-warning` says why.

**A part that needs a newer Claude Code gates itself.** The subagent part needs 2.1.326
(`SUBAGENTS_MIN_VERSION`): from that version, `$.agent.list()` tells a mod how full a
subagent's context is. On 2.1.325 the rest of the mod works, subagents are left alone, and
the report says so. Do not raise the floor of the whole mod for one part. Release 0.3.0
did, and turned the mod off in every session that still ran 2.1.325: a session keeps the
Claude Code it started with, for days.

`/compact-warning now` gates itself the same way. It asks the model only from 2.1.333
(`CONSENT_MIN_VERSION`). [Compact now](#compact-now) says why.

The code must pass `tools/check` on the floor and on the newest Claude Code. A field that
the floor's types lack is read through a type of its own, as `Sized` in
`hooks/register.tsx` does.

On a Claude Code older than the floor, `tools/check` checks the manifest only.

At a session start the mod runs a start check: it registers its tool and command, and reads
the context's size and limit. The green line shows only when all of that worked.

## How a fix reaches someone who installed

It does not, by itself. For a marketplace like this one, Claude Code's auto-update is off
until each person turns it on, the install command has no flag for it, and
`marketplace.json` has no field for it. So:

- **The README's Install section has the step,** with the label Claude Code shows.
- **One notice at a session start,** once per person, when their copy is updated by hand.
- **The report says how updates arrive.** An installed copy sits under
  `<config>/plugins/cache/<marketplace>/`, which gives the mod its marketplace's name. The
  switch has two homes: `extraKnownMarketplaces` in the settings, and Claude Code's own
  `plugins/known_marketplaces.json`. The settings win. A copy that Claude Code reads from a
  folder gets no such line.

## When a proposal is taken, and when it goes

A proposal needs a reason, and it is kept only while it can still be used. Until 0.7.0 the
mod checked neither. It took any call of its tool, so a call in an almost empty context
offered a compaction ([issue 1](https://github.com/atteahma/compact-warning/issues/1)).

**What brings a call about without a reason.** The mod's notes stand in the conversation, so
a summary can carry them over a compaction. A note that said "if this turn changes the
state, call the tool again" became the standing order "if the state changes, call it again".
Of ten real compactions with such a note before them, four summaries kept the order, and two
of those led to a call. So three things hold together:

- **The tool refuses a call without a reason** (`isDue`). It takes one while a nudge stands,
  after `/compact-warning now`, when the model says that the person asked
  (`isRequestedByUser`), and while a proposal waits, which the call then renews. The refusal
  says that an earlier note, or a summary that repeats it, no longer holds.
- **A note says how long it holds.** `STALE_NOTE` is for its turn only.
- **Every summary is told that the notes are over** (`NOTES_ARE_SPENT`). That is added to
  typed instructions too: their words stay. The mod cannot tell whether the conversation
  holds a note, because it can come from before a resume. In three Opus sessions with the
  sentence, no summary named the mod. In three without it, all did.

**Why the model states that the person asked.** People ask in their own words, or give a
standing rule such as "compact at a clean point to save usage". Only the model can read
that. The mod knows the rest by itself, so nothing else rests on the model's word.

**When a proposal goes.** `withdraw` drops it, and takes its line out of the prompt box:

| What happened | How the mod notices |
|---|---|
| A compaction ran | `session.compact` |
| `/clear`, or `/resume` in the same process | `session.end` |
| A rewind to before the proposal | The conversation no longer holds the tool call that stored it (`isGone`). |
| The context shrank, or its limit grew, as with a larger model | It is far under the first nudge (`standingOf`). A proposal that the person asked for stays. |

`liveProposal` checks the conversation where a turn starts or has ended, because a
conversation loses a part of itself only between turns. A rewind raises no event on 2.1.325.
It puts the rewound message in the prompt box, and that `prompt.change` makes the mod look.

**A nudge goes the same way.** `toldAt` holds the tool call or the prompt that carried it. When
the conversation has lost it, it can come again (`isNudgeGone`). `$.session.messages()` lists a
typed prompt and a report with their text, and not a message that was queued and went into a
running turn (seen on 2.1.358). So a nudge also counts as held once the context has grown. When a setting or the limit moves its place, the model still reads the old
note, so the mod tells it what holds now: the weaker nudge, or `NUDGE_IS_OFF`.

**The line in the prompt box belongs to the proposal.**

- **The mod knows its own line again** by the box's text right after the fill
  (`FilledLine`). A line that the person changed is theirs, and stays.
- **A renewed proposal changes the line.** Before, the old line stayed in the box, and in all
  five real cases the person submitted the oldest instructions.
- **A `/compact` that waits in the queue can hold an older line.** It gets the newest
  instructions. When its proposal is gone, it does not run, and says why: it would compact
  a second time, by instructions that are used up. An automatic compaction always runs.

**A proposal is offered once for each nudge and each request** (`isRenewal`). In between, a
new one takes its place without a word to the person: they have the offer already.

With `unattended` on, an offer to the person does not hold up the compaction
(`isToHandOver`): the end of the next turn compacts, also when the compaction failed. One
that the person cancelled is theirs to start. The two are told apart by the words of Claude
Code's error (`isCancelled`), which the test kit does not pass on: check a cancel in a real
session.

**With nobody at the prompt nothing is handed over.** In a `claude -p` run, or under an SDK
host that draws nothing (`isAlone`), the end of a turn can end the run. So the model is asked
to store its instructions and to keep working, as a subagent is, and the automatic compaction
uses them. With auto-compaction off it is asked for nothing.

**The hand-over waits until the session is at rest** (`REST_MS`), with no turn and no
compaction running. A message that the person
queued starts its turn about 20 ms after the last one ended. Without the wait the line landed
in the prompt box between two of their messages. After a turn that the person stopped, the
box stays theirs: only the row above the prompt shows.

## Going on after a compaction

After a compaction between two turns Claude never goes on by itself: 52 of 52 real ones ended
in silence. A nudge had stopped the work, so the mod sends `RESUME_PROMPT` (`goOnAtRest`).

- **After a `/compact` that used a proposal while a nudge stood** (`Plan.isInterruption`),
  with `continue` on, and after every unattended compaction. Not after a compaction that the
  person asked for: they had a reason to stop there. Not after an automatic one: in the
  middle of a turn Claude goes on by itself, and in an idle session nothing was interrupted.
- **Only when the session is at rest.** The mod waits `REST_MS`. A message the person had
  queued, or a subagent's report, starts a turn within that time, and then nothing is sent.
  In 41 real cases a report came first in 14 and a queued message in 12. A draft in the
  prompt box also holds it back, unless `unattended` is on.
- **The text approves nothing, and says so.** In three real cases a bare "continue" was taken
  for the person's consent: after one, Claude started what it had said would need their word.
  In two Opus sessions with this text Claude finished the open steps, and left the one that
  was marked as the user's.
- **The prompt goes out from a timer.** That starts a turn in a real session, on 2.1.358.

Turning `unattended` on hands over a proposal that already waits, once the session is at
rest: who turns it on is about to leave. An unattended compaction that fails is tried again
every minute, five times at most (`RETRY_MS`, `MAX_TRIES`).

## A compaction with no proposal

Claude Code also compacts a long conversation that has been idle for about an hour, at any
size (`idleCompaction` in its settings; `false` turns it off). Below the first nudge the mod has
asked the model for nothing by then. Of 13 automatic compactions in one person's sessions, 11
were of this kind. A person can also run `/compact` alone at any time.

- **The summary then gets the shape that the model would have been asked for**
  (`unpreparedText`, `SESSION_KEEPS`): the role and plan, where the state stands, what is
  running, and so on. The tool's description uses the same words. A subagent that did not
  answer gets its own shape (`SUBAGENT_UNPREPARED`).
- **What is running is named by id,** from Claude Code's list of agents and the mod's own list
  of background tasks. The mod knows them for sure, and a summary easily loses an id.
- **Typed instructions stand alone.** So does a proposal.
- **What it changes, measured:** three Opus sessions each, about 60k tokens long, with ten
  planted facts and a bare `/compact`. Both ways every fact survived. With the instructions
  all three summaries named the document to read first, and without them none did. They were
  also about a sixth shorter. Longer sessions were not measured.

## The length of a proposal

The tool's description tells the model to aim for 3,000 characters. The tool takes up to
4,500, and the model is never told that number.

- **The model writes up to the number it is given.** In 49 real proposals against a stated
  4,000, the drafts ran from 3,700 to 4,858 characters: up to a fifth over.
- **A refusal at the stated number fails half the time.** 24 of those 49 were refused, each
  a full draft written twice while the context was nearly full.
- **Only a runaway draft is refused,** with a share to cut, which is easier to hit than a
  count of characters.

## Compact now

`/compact-warning now` gets the person a `/compact` line without waiting for a nudge.
`compactNow` in `hooks/register.tsx` decides:

1. **A fresh proposal is offered at once.** A proposal is fresh while the context has grown
   by less than `STALE_TOKENS` since it was stored. The mod then does what the end of a
   turn does: it fills an empty prompt box, marks the proposal as handed over, and shows
   the row above the prompt. No model turn runs. This holds with `unattended` on too: the
   person is at the prompt.
2. **Otherwise the model is asked.** The hook submits the text of `nowText` with
   `$.prompt.submit`, before it returns. In the turn that starts with that text
   (`isNowTurn`), the tool takes a proposal at any size of the context. When the model's turn ends, `turn.complete` hands
   the proposal over as after a nudge: to the prompt box, or with `unattended` on, to a
   compaction.

How Claude Code takes that prompt:

- **Only with `consent`, from a command that the person typed in the terminal.** Claude
  Code refuses a prompt from a `command.run` hook: "it would wait on the turn this hook is
  holding". From 2.1.333 it makes one exception. The prompt carries `consent`, and the
  person typed the command in this terminal. The turn then counts as the person's. On
  2.1.337, a command typed while Claude works is queued, and the exception still holds
  when it runs.
- **2.1.325 to 2.1.332 refuse it, with or without `consent`.** Their host check has no such
  exception, and their types have no `consent` field. There `now` offers only a fresh
  proposal, and says why it cannot ask. The report does not offer `now` there.
- **A submit from a timer is no way around.** It passes the test kit, but in a real 2.1.337
  session it started no turn.
- **`consent` is typed apart.** The floor's types lack the field, so the prompt is built as
  `Consented`, the way `Sized` reads the agent list.
- **A refusal is no failure.** Under `claude -p`, Claude Code refuses the prompt. The
  command says so, with Claude Code's reason, and the mod's health stays as it was.
- **The model reads the prompt under the mod's name.** The terminal shows "Prompt from the
  compact-warning plugin". `asUser` is not set: the text is the mod's, not the person's.
- **The mod's own prompt gets no notes.** The mod's `prompt.submit` hook hears the prompt it
  submitted: the debug log shows it nested in the command's dispatch. The prompt says what
  the model needs, so the hook adds no nudge and no reminder. The prompt that resumes the
  work after an unattended compaction is the mod's own too, and gets no notes either.
- **A proposal whose state is gone is never offered.** `now` drops it and asks Claude.
  [When a proposal is taken, and when it goes](#when-a-proposal-is-taken-and-when-it-goes)
  says how the mod knows.

What checks it:

- **The tests cannot reach the ask path.** The test kit's `$.command.run` is not a command
  typed in a terminal, so the kit refuses the prompt, as `claude -p` does. The tests cover
  the parse, the texts, the fresh path, a proposal whose state is gone, the version gate
  and the refusal.
- **A test reaches the guard on the mod's own prompts.** It submits a prompt with the mod's
  origin, `{ kind: 'plugin', name: 'compact-warning' }`, while a nudge is due, and expects no
  notes.
- **`tools/live-check` cannot either.** Its sessions are headless. The driver in
  `.claude/skills/run-compact-warning/` checks `now` in a real terminal session: its
  `SKILL.md` has the commands.

## The settings

The mod declares no `userConfig`, because Claude Code asks for every such option at
install, also for one with a default. The settings live in the mod's store instead.

| Key | What it holds | Set by |
|---|---|---|
| `settings` | The machine's settings. | `/compact-warning stop 300k` |
| `settings:<folder>` | The settings of one folder, such as `settings:/Users/sam/repos/app`. | `/compact-warning project stop 300k`, for the session's project |

- **The project is the session's root,** `$.session.root()`. A worktree that Claude Code
  made, `<repo>/.claude/worktrees/<name>`, counts as its repository: `projectOf` cuts the
  path at the first such segment, with either slash. When the root cannot be read, there is
  no project: the machine's settings apply, and a `project` command is refused.
- **The settings come in layers,** each over the one before: the defaults, the machine's,
  then each folder that is the project or contains it, outermost first. So the nearest
  folder wins, setting by setting. `foldersFor` finds the folders among `$.store.keys()`.
  A folder matches on whole path segments: `/work/app` holds in `/work/app/src`, and not
  in `/work/app2`.
- **Each folder has a key of its own.** A change reads, merges and writes one key. With all
  folders under one key, two sessions in different projects could overwrite each other's
  change.
- **The store holds only what the person changed.** A setting they never touched follows the
  default of a later release.
- **Every session reads the store and its root again after ten seconds,** so a change
  reaches them all. `/compact-warning` reads them at once, so that its report after a `/cd`
  shows the new project.
- **A value that does not fit is left out** when the store is read: the store outlives a
  release. A folder with nothing valid left is skipped.
- **A read that fails holds no nudge back.** If the root, the keys or a value cannot be
  read, that part counts as not set.

### One home for each fact about a setting

`SETTING_FACTS` in `hooks/logic.ts` holds each setting once: the word the person types,
what it does, the values it takes, how to read a typed value, and how to write a value.
The default is in `DEFAULT_SETTINGS`. The parser, its refusals, `settingsText`, the help
list, the typeahead and the pane all read these. A new setting needs an entry in both, its
field in `Settings`, and its check in `storedOf`, which reads the store.

The other commands live in `COMMAND_MEANINGS`, each with what it does. The help list lists
them all. The typeahead's rows name which commands stand first, and which after `project`;
each takes its description from the record, through `meaningOf`, whose argument is typed by
the record's keys, so a word the record lacks is a type error. A test checks that every word
a typeahead row writes is one the parser takes in that place.

### The help list

`/compact-warning help` (or `--help`, `-h`, `?`, also after `project`) prints `helpText`.
The list shows how to change a setting, then a table of the settings, then a table of the
other commands. The settings table shows each setting's value in force in this session
beside its default. A refusal prints its sentence, then the same list.

- **Claude Code draws a command's text as markdown.** The types say so for the row of a
  command's output (`CommandOutput.text`). So the list is two markdown tables, and the
  `<setting>` of the usage line sits in a code span, where markdown takes no tag.
- **The terminal draws a markdown table as a boxed table.** At 80 columns it wraps a long
  cell inside its box, and the columns stay in line.
- **A fenced block does not work there.** Claude Code puts the mod's name in front of the
  text, on the line of the fence, so the fence never opens and its backticks show. Columns
  made of spaces also break where a line wraps.
- **A blank line shows as one.** The terminal draws a blank line after a refusal's sentence,
  after the usage lines, and between the two tables. Lines with no blank line between them,
  such as the report's, draw one under the other.

### The typeahead

While the person types the words after `/compact-warning`, the `prompt.autocomplete` hook
adds rows to the typeahead. `suggestionsFor` in `hooks/logic.ts` decides which:

| Where the word stands | Rows |
|---|---|
| First word | The six settings, `now`, `help`, `reset`, `project`, `settings`. |
| After `project` | The six settings, `reset`, `settings`. |
| The value of `continue`, `unattended` or `subagents` | `on` and `off`, the current one marked `· now`. |
| Anywhere else | None. |

- **The rows start at the first letter.** Claude Code raises the event only for a token that
  is not empty (`PromptAutocompleteInput.token`: "never empty"), so after
  `/compact-warning ` and nothing more the person sees only the argument hint.
- **A setting's row shows its summary and its value now,** such as `second nudge · now
  88%`. Taking it writes the word and a space, so the value comes next. A word that ends
  the command, such as `now` or `off`, is written without the space.
- **The event fires on every keystroke of every prompt.** The hook passes any draft on at
  once, reading nothing, unless the text before the token starts with `/compact-warning`, in
  any case and after optional whitespace, followed by whitespace (`isCommandDraft`). So
  `/compact-warning project ` counts, and the cursor inside the command's own name gets no
  rows of the mod's. A test counts the readings of the
  settings to show that another draft costs none.
- **The rows join what the other plugins gave,** after theirs. A failure keeps theirs, and
  shows as an error in the status line, as any hook of the mod does. No test reaches that
  guard: the settings it reads count anything unreadable as not set, and the rest is pure.
- **What the terminal does with them, seen on 2.1.337.** The rows draw dim above the prompt
  box, unhighlighted. Tab takes the first row. Down puts a pointer on a row, and Tab takes
  that one. The dim argument hint goes once a letter is typed, so it never meets the rows.
- **The test kit raises the event, but its types have no call for it** on `$.prompt`. The
  tests reach it through a cast, which the test file says.
- **No version gate.** The types of 2.1.325 take the hook, and its engine has the event and
  its checks. Only 2.1.337 and 2.1.354 were seen drawing the rows.

### The settings pane

`/compact-warning settings` opens a pane in which the person changes the settings with
fields. `project settings` opens it with this project chosen.

- **One path for a change.** A field's handler builds the command's words (`paneArgs`), reads
  them with the command's parser (`paneRequestOf`, which answers a change or a refusal), and
  saves them with `applyChange`, which the command uses too. So a wrong value gets the
  parser's refusal, and nothing changes.
- **A change goes where the pane last drew, or is refused.** `scopeIn` gives the scope the
  pane draws: the one the person chose, but the machine when the session has no project. The
  render's handlers carry the scope and project it drew. A change reads the project afresh
  (`applyChange` takes that reading); when the pane drew a project and the session is in
  another folder now, or in none, the change is refused (`drawnRequestOf`): nothing is saved,
  and the pane draws again for where the session is. A change for the machine goes to the
  machine wherever the session is. The person acted on what the pane showed, so after a
  change the chosen scope is the one drawn.
- **An outcome shows only where it was made.** `PaneResult.place` records the scope and
  project the pane draws after the change; a later drawing for another place leaves it out.
- **No event tells the mod of a `/cd`.** The types of 2.1.337 and 2.1.325 take a hook on
  `classic.CwdChanged`, but in a real 2.1.337 session a `/cd` did not raise it for the mod.
  The pane draws the new folder at its next redraw once the settings are read again: the
  cache lasts 10 seconds, and a change or a command reads afresh. Until then the refusal
  above keeps a change from going anywhere the pane did not show.
- **A save that fails says so on its row.** The field keeps the typed text, and the failure
  shows in the status line, as any failure of the mod does.
- **What it shows.** A `Select` for where a change goes (this machine, or this project when
  the session has one), then each setting in the order of `SETTING_FACTS`: an `Input` for
  `warn`, `stop` and `reserve`, a `Select` of on and off for the other three. For the
  machine, a field shows the machine's value, the default where it sets none; for the
  project, the value in force here. A dim note gives the default, whether this project sets
  the value itself (`set here` or `not set here`, project only), and the setting's summary.
  Then a Button that resets the chosen scope, and one that closes.
- **Inline, the pane shows few rows.** `rows` asks for the body's rows, and the pane opens that
  tall, up to what the layout spares. On 2.1.337 the layout spared 6 body rows at 24
  terminal rows, 11 at 40, about 15 at 50. The pane asks for its tallest tree, 15 rows (each
  note under its field, and an outcome); the frame fits a shorter tree, with no blank rows.
  The surface keeps the focused element in view and moves the window by the least it can.
  So a line on another row than the focused element can be out of view.
- **So the outcome of a change stands on the row that made it,** in place of that setting's
  note, in the success or warning color. A reset's outcome stands on its own line just above
  the buttons: inserted there, it pushes the focused Button down, and the surface follows the
  Button, so the line shows. (Beside the buttons it wrapped under them and stayed hidden.)
  `PaneResult.row` records the row.
- **One row per setting where the notes fit.** A field takes 22 cells, then 2 of gap, then the
  note. `isNoteBeside` checks the longest note of the scope shown: 36 for the machine, 51 for
  the project, so 60 and 75 body columns. An 80-column terminal gives the inline body 78, so
  both scopes take one row a setting, 8 rows in all: at 80×24 the scope and five of six fields
  show at open, and Tab brings in the rest. A pane docks beside the transcript only in
  the fullscreen layout, from 110 columns (`UiOpenResult`), and is inline otherwise, at any
  width. Docked in a 130-column terminal it has 57 columns, so there each note stands under
  its field; the dock has the height for it.
- **A scroll as a safety net.** An outcome beside its field can wrap to a second line, under
  the field. After a change the mod calls `$.ui.scroll` to the row's key, with `nearest`, so
  that the row shows whole without moving the focused field out of view. A scroll asked at
  once scrolls the tree before the redraw and does nothing, so it waits `REVEAL_AFTER_MS`
  (150 ms) first. The pane works without it: a failure is caught. The test kit has no
  implementation behind `$.ui.scroll`, so the tests show only that.
- **State.** The chosen scope and the last outcome live in the `settingsPane` atom
  (`SettingsPane` in `types/index.d.ts`). Opening the pane clears the outcome; so does a new
  scope.
- **A refused field keeps what the person typed.** `PaneResult.typed` holds it, and the field
  draws it, with the refusal on its row. The cursor stands where the person left it, so they
  correct their own text: after `80` is refused, `%` and Enter give `Set stop to 80%.` After
  a change that took, a new scope or a new opening, a field shows the value in force.
- **Each `Input` is keyed by a count of the changes (`serial`).** The terminal empties an
  `Input` when it submits, and draws its `value` again only when the hook draws a different
  one. Under a new key it draws the value it is given. The keyboard stays on the field. The
  cursor keeps its offset, cut to the end of the new text: after `300000` is written as
  `300k`, it stands at the end.
- **A pane the surface does not place is closed again.** `$.ui.open` answers `isPlaced: false`
  for a pane that stays open, undrawn, until a surface that places it attaches. The command
  then closes it, and says it could not open.
- **A failure draws one line.** The render hook is guarded: a failure shows in the status
  line, and the pane draws one line that names it and says what to do. No test reaches it:
  the test kit skips a stand-in that throws and answers in its place.
- **Labels are bare words.** The surface writes a field's label followed by `: `.
- **The scope `Select` takes no `autoFocus`.** Focused, it draws its choices open, two rows
  more. The first Tab reaches it.
- **Keys, seen on 2.1.337 and 2.1.354.** Tab and Shift+Tab walk the fields. On a `Select`,
  Down and Enter pick. In an `Input`, Enter submits. On a Button, Enter presses it. Escape
  closes the pane (`closeOnEscape`).
- **No version gate.** The types of 2.1.325 take `$.ui.open`, the `Pane` hook and the
  elements, and its engine has `ui.open`. Only 2.1.337 and 2.1.354 were seen drawing the
  pane.

## The files

| File | What it holds |
|---|---|
| `hooks/register.tsx` | The hooks: every call to Claude Code. |
| `hooks/logic.ts` | The decisions, and every text the mod shows. It makes no calls to Claude Code, so the tests can check it alone. |
| `types/index.d.ts` | The contract for the values the mod keeps in the session's state. |
| `tests/logic.test.ts` | The tests of the decisions. |
| `tests/register.test.ts` | The tests of the hooks, run against Claude Code's test kit. |
| `docs/compact-breakpoint.md` | An optional rule for the model. The mod works without it. |
| `tools/` | The checks and the release script. |
| `.claude/skills/run-compact-warning/` | A driver that runs the mod in a real Claude Code session, and its instructions. |
| `.github/workflows/check.yml` | The daily check. |

## The hooks

| Hook event | What the mod does there |
|---|---|
| `session.start` | Registers the command and the tool, checks the floor, runs the start check, shows the start line. |
| `tool.call` | Reads the context after each tool, and adds a nudge to the result. Notes the background tasks that tools start. After a subagent's tool, reads the subagent's context and sends it the request for its instructions. Stores a proposal: the main conversation's, or a subagent's under its id. |
| `prompt.submit` | Does the same at a prompt, and reminds the model while a proposal waits and an automatic compaction is near. A prompt that the mod sent itself gets no notes. Forgets a background task when its notification says it ended. |
| `prompt.autocomplete` | Adds typeahead rows for the words after `/compact-warning`. Passes every other draft on at once. |
| `prompt.change` | After a rewind, drops a proposal whose state is gone. |
| `turn.start` | Notes that a turn runs, so that the hand-over waits. |
| `turn.complete` | Once the session is at rest, hands the proposal over: fills the prompt box, or compacts when `unattended` is on. At the end of a subagent's run, forgets what it held for that subagent. |
| `session.compact` | Passes the proposal on when you typed no instructions, and a subagent's proposal to that subagent's compaction. Tells the summary that the mod's notes are over. Refuses a summary computed ahead of time, and a `/compact` with a line that is used up. Clears the state afterwards. The mod's own compaction does not pass this hook: `compactUnattended` does the same. |
| `session.end` | Clears the state on `/clear` and `/resume`. |
| `session.measure` | Redraws the status line. |
| `command.run` | Answers `/compact-warning`: the report, a change to a setting of the machine or of the project, `now`, the help list, or `settings`, which opens the settings pane. For `now` it offers a fresh proposal at once, or asks the model for one. A refusal answers with the help list. |
| `ui.render` | Draws the start line, the "Ready to compact" row, and the settings pane. |

A failure stands in the status line and the report until the same work succeeds again
(`errors`, by place).

The mod keeps the auto-compaction point for five minutes at most. It reads it afresh at each
prompt, because the person can have changed the model or a setting, and before a nudge.

Every hook passes its event on unchanged when the mod's own work fails. The settings pane has
no event to pass on: there the failure draws one line that names it.

## Where the nudges come

`thresholdsOf` in `hooks/logic.ts` decides, in this order:

1. A nudge set as a percentage comes at that share of the limit. One set as a token count
   comes at that size, and never later than its default percentage.
2. If fewer than `reserve` tokens would remain after the second nudge, both nudges come
   earlier by the same amount. The reserve takes a quarter of the limit at most.
3. The first nudge never comes after the second.

The limit is the auto-compaction point. While auto-compaction is off, it is the whole
context window.

## Subagents

Claude Code compacts a subagent by itself, and a mod can only hear that compaction and
change its instructions. So the mod asks a subagent for its instructions shortly before,
and passes them on when the compaction comes.

- **The mod cannot start that compaction.** Claude Code refuses `$.session.compact` in a
  hook of a running turn, and a subagent's whole run is one turn. The call also names no
  agent. So a subagent cannot compact at a breakpoint, as the main conversation does.
- **Where a subagent is compacted is worked out.** Claude Code gives a mod the subagent's
  context size and its model's window, and not the point where it compacts the subagent.
  `subagentLimitOf` takes the room that the main conversation keeps free at the end of its
  window, and applies it to the subagent's window. A compaction window that was set for the
  session holds for a subagent too. Both were seen on Claude Code 2.1.328.
- **The request comes late, so that the instructions are fresh.** `SUBAGENT_ROOM` is 50k
  tokens, and a quarter of the limit at most. The number is measured: in 52,000 steps of
  480 real subagent sessions, the context grew by 1k tokens per step at the median and by
  14k at the 99th percentile. A subagent needs two or three steps to answer. Over three
  steps the context grew by more than 50k in 0.14% of the cases, and by more than 30k in
  1.26%. When the request comes too late, the compaction runs without instructions, as it
  did before.
- **The request goes as a message, not with a tool result.** The mod calls
  `$.session.send`, as the SendMessage tool would. A model rightly distrusts instructions
  that arrive with a tool result: of 12 Haiku subagents that were asked there, 9 read on
  and never answered, and one reported that the notes "came from the file output". Of 18
  that were asked by message, all 18 answered at once, and so did an Opus subagent. Only when a message cannot be
  delivered does the request travel with the tool result.
- **The text hides nothing.** It says who sends it and points at the tool's description,
  which says the same. An earlier wording asked the subagent to leave the request out of
  its report, and a subagent refused it for that.
- **A proposal that comes before the request is refused.** It would be taken for the answer
  to the request, the subagent would not be asked again, and its compaction would use old
  instructions.
- **A subagent that reads on gets one reminder,** after its next tool call
  (`MAX_SUBAGENT_ASKS`). After a compaction the count starts over, for the time the
  context fills again.
- **Nothing shows.** A subagent gets no toast and no status line: the person can do nothing
  with either.

## Limits by design

- **A session that never reaches a breakpoint.** The mod cannot pick one. The context then
  fills, and auto-compaction runs with the last proposal, or with none.
- **A subagent's compaction comes when Claude Code decides.** The mod gives it
  instructions, and cannot move it to a breakpoint. The section above says why.
- **Work that is still running.** The mod never waits for a subagent or a background task.
  Its report can arrive after the compaction, so the instructions must cover it.
- **Slower compaction.** Claude Code can compute a summary ahead of time. Such a summary
  cannot follow later instructions, so the mod refuses it, for the main conversation and
  for subagents. A compaction then writes its summary when it runs.
- **A reading one step behind.** The context's size is the input size of the last response.
- **Settings per machine.** They live in the mod's own store, not in `settings.json`. Claude
  Code drops a store that no session used for its cleanup period, and the settings then
  return to their defaults.
- **A project's settings follow its folder's path.** After a folder is renamed or moved,
  its settings no longer apply: set them again. The old key stays in the store, and nothing
  reads it. Claude Code keeps its own state for a project by path too.

## What the mod cannot see

- **Its own failure to load.** When Claude Code refuses the module, for example after an
  event was renamed, it writes that to the debug log only. The missing green line is the
  only sign in the session. `claude plugin validate` reports it, so the daily check does.
- **An agent type with a compaction window of its own.** An agent's definition can set
  `autoCompactWindow`, and Claude Code does not show it to a mod. Such a subagent is
  compacted earlier than the mod expects. It is then asked too late or not at all, and its
  compaction runs without instructions.
- **Background tasks.** Claude Code gives a mod a list of the session's agents, but none of
  its background commands, workflows and monitors. The mod keeps its own list from the tool
  results that start them and the notifications that end them. The list starts empty when
  the mod loads, so it misses a task that was started before.
- **The text of a notification.** Claude Code does not document it. If an update changes
  it, a finished task stays listed as still running. `tools/check` cannot see that, and
  `tools/live-check` can.
