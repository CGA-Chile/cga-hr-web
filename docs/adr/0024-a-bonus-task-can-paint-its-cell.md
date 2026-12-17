# 0024: A bonus task can paint its cell

Date: 2026-12-15
Status: Accepted

## Context

The plant is starting an afternoon shift on some days of the week, not every day and not for good
yet. It will be modelled as a bonus task (`docs/adr/0021`): the person keeps their position on the
sheet, usually the ACM, and the task is their only bonus that day. That already solves the pay and
the duplicate: a task holder is not an occupant when looking for duplicates, so two people on the
ACM, one of them on the afternoon task, raise no mark.

What it does not solve is reading the sheet. A task shows only as a small icon in the corner of the
cell, the same icon for every task, so a supervisor cannot tell at a glance who worked the
afternoon. Every cell colour until now was fixed in CSS per position tone (line, trigger, other,
absence), and the team wants the next case like this to need no deploy.

## Decision

- `bonus_tasks` gets a nullable `color`, a lowercase `#rrggbb` enforced by a CHECK constraint.
  Null keeps the position's tone, so every existing task looks exactly as before. The admin sets it
  when creating the task (`create_bonus_task` takes `p_color`) and changes it like the name, through
  the existing RLS: every member reads it, only the admin writes it.
- The admin picks one of a few curated swatches, chosen to stay apart from the sheet's own tones,
  or any colour from the browser's native picker, or no colour.
- On the sheet, a cell whose task has a colour takes that colour as its background. The text colour
  is computed, not chosen: white or black, whichever has the higher WCAG contrast ratio against the
  background, which always reaches at least 4.58:1, above AA for normal text. The corner icons take
  the text colour, so they stay visible on any background, as they already do on a duplicate.
- The duplicate's strong paint wins over a task's colour. By `docs/adr/0021` the two cannot meet,
  since a task holder is never a duplicate occupant; the resolution keeps the order anyway, in one
  pure function (`cellPaint`), so a future change to that rule cannot hide a duplicate.
- The legend lists each active task that has a colour, by name. The cell panel shows the colour
  beside the task's button.
- The colour is presentation only. It does not enter any calculation, settlement or report.

## Consequences

- A new kind of task, or a new shift modelled as one, is told apart on the sheet without a deploy,
  and without adding anything to the cell beyond its background.
- The admin can pick a colour that clashes with the position tones, for example the line's blue.
  The curated swatches steer away from that, and the legend names the task, but nothing forbids it.
  That is deliberate: a short list of allowed colours would bring the deploy back.
- The colour is applied inline, because it is data. The position tones stay in CSS. If they become
  configurable too, the same column and the same `cellPaint` resolution extend to `positions`, and
  the fixed tones become the fallback.
- The range panel's tiles do not show tasks today, so they are not painted. If they start showing
  them, they should use `cellPaint` rather than a second rule.
