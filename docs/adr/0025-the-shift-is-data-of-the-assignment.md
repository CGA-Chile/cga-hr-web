# 0025: The shift is data of the assignment

Date: 2026-12-15
Status: Accepted

## Context

The plant is starting an afternoon shift on some days of the week. It is not permanent yet. The
person on the afternoon usually takes the ACM, which the morning crew also holds, so today the sheet
would mark the ACM as duplicated. Whoever works the afternoon earns only an afternoon bonus, a fixed
amount per person and day, which replaces every other bonus of the day, including the carding line's.

`docs/adr/0024` assumed the afternoon would be modelled as a bonus task (`docs/adr/0021`), and gave
tasks a colour so the afternoon could be told apart on the sheet. Three ways were weighed:

- **A. The afternoon as a bonus task.** No schema change, but a shift is not a one-off job: it is
  the context of the whole day, it needs its own place in the report, and a person on an afternoon
  task could not also hold a real task.
- **B. Afternoon positions** (`ACM_TARDE`, ...). Doubles the catalogue for every position that
  can be worked in the afternoon, and every rule that reads a position would have to learn which
  ones are afternoons.
- **C. The shift as data of each assignment.** One column, one rule in the calculation.

The maintainer chose C: it scales to every position and to a third shift, and it is the least of a
patch.

## Decision

- `assignments.shift` is an enum, `MORNING` by default (every row that exists is a morning) or
  `AFTERNOON`. Still one assignment per person and date: the unique index `(date, employee_id)`
  does not change, so nobody works both shifts on the same day.
- An enum, not a catalogue table: each shift brings its own pay rule, which is code, so a catalogue
  row could not add a shift on its own. A third shift is `alter type ... add value` plus its rule.
- An absence works no shift. A trigger stores it as `MORNING` rather than refusing the write, like
  the marks and the task are cleared on an absence.
- Every work position can be assigned in the afternoon.
- The **afternoon rate** is a fixed amount per person and day, the same for any position, kept in
  `bonus_settings.afternoon_rate` and versioned with the other rates. It is the person's only bonus
  that day: no line rate, no equal share, no day rate. The first amount goes into every version
  that has none (`set_afternoon_rate`), as a new task's amount does, since no date was an afternoon
  before; a later change is a new version.
- The afternoon is **off the carding line**: it does not count in `n`, does not enter the cap, is
  not an occupant when looking for duplicates and does not trigger `EQUAL_SHARE`. The scheme is
  derived from the morning assignments only.
- A late or early mark on an afternoon **does not** take the afternoon rate away, and still counts
  as a strike for the period's compliance bonus. An afternoon day counts for the period bonuses
  like a morning, by the position of the cell.
- A bonus task on an afternoon wins: the task is the only bonus (`docs/adr/0021`).
- The close settles the afternoon once per person and date, in `afternoon_settlements`, with the
  same carry-over rule as `bonus_task_settlements`: the rate less what the date already paid, never
  below zero. A change of shift on a date of a closed period is a review item. The supervisor never
  sees the amount (`docs/adr/0013`).
- The single-cell write takes `p_shift`, null keeping the stored shift, so a queued write from
  before the shift existed changes nothing. A range takes the shift for every date, and a change of
  shift alone replaces the date like a change of position: marks and task go, and undo brings them
  back. `review_history` carries `previous_shift` and `new_shift`.
- The admin picks the afternoon's colour in `shift_settings`, a single row with the same format as
  `bonus_tasks.color`. A cell's paint resolves in one order: duplicate, then task colour, then
  afternoon colour, then the position's tone.
- On the cell panel the position buttons stay the morning's. An "afternoon" section with the same
  buttons sits below, folded by default, and opens by itself on a cell that is already an afternoon.
  Nine assignments in ten are mornings, and that path gets no extra noise.

Not confirmed with HR yet, and kept easy to change:

- Two people on the same position in the afternoon are not a duplicate.
- An afternoon on a Saturday, Sunday or holiday pays the afternoon rate, not the day rate.

## Consequences

- An afternoon on any position, or a new shift, needs no new position and no new task.
- `docs/adr/0024` stands for what it decided, colours for tasks. Its context, which expected the
  afternoon to be a task, is superseded by this record.
- A day's pay now comes from three tables: the line's stamp, the task's and the afternoon's. The
  report and the close preview read all three.
- The schema lands before the functions that write it: until the second migration, nothing on
  screen writes an afternoon, and every existing reader keeps seeing mornings.
- If someone needs to work both shifts on one day, the unique index is the constraint to revisit,
  and with it the guarantee that nobody earns two daily bonuses.
