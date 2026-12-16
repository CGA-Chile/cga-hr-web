# Afternoon shift: phase 2 plan

Working document for the three parallel workstreams that finish the afternoon shift. The rules are
in `docs/DOMAIN.md` §5e and `docs/adr/0025`; this file only fixes the **contracts** between the
workstreams and **who owns which file**, so three agents in three worktrees do not collide. Delete it
once phase 3 merges.

Base branch: `feat/afternoon-shift` (schema migration `20261215130000_add_afternoon_shift.sql`,
already committed). Each workstream branches from it:

| Workstream | Branch | Local Supabase |
|---|---|---|
| A. Pure calculation | `feat/afternoon-shift-calc` | never |
| B. Database functions | `feat/afternoon-shift-db` | the only one that uses it |
| C. UI and admin | `feat/afternoon-shift-ui` | never |

Every workstream works test-first (`implement` and `tdd` skills). Every change to `src/domain/` has a
test that fails without it (`CONTRIBUTING.md` §8). No real amounts in tests: fixtures only.

## A premise corrected

The brief said `deriveScheme` looks at every eligible assignment, task holders included. It does not:
`calculateDailyBonus` passes it `onLine`, already filtered by `earnsDailyBonus`, so tasks and
incomplete days are already out of the scheme. Taking afternoons out of the line is therefore one
change, in `earnsDailyBonus`, and the scheme, `n`, the cap and the duplicates follow from it.

## The decision that shapes the contracts

**An afternoon is listed in the line's `perEmployee` at amount 0, exactly like a task holder.** That
keeps three things unchanged:

- `close_period`'s check that every paid assignment is in the plan: the afternoon is stamped on the
  line at 0, like a task holder, which also locks the row to the admin after the close.
- The cell and the report still find the person in the line's result, and say why it is 0.
- The owed-afternoons view is a copy of `bonus_task_owed_days`: what the line froze for that date is
  what the afternoon deducts.

Under the day rate the same holds: the afternoon is listed at 0 and paid by the afternoon rate. That
is the "weekend afternoon pays the afternoon rate" assumption, still to confirm with HR.

## Contract 1: domain types (`src/domain/bonus/types.ts`, owned by A)

Defined in the domain, never derived from `database.ts` (the file's own rule).

```ts
export type Shift = "MORNING" | "AFTERNOON";

export type BonusAssignment = {
  // ...as today
  /** MORNING unless the cell says otherwise. An afternoon is off the carding line. */
  shift: Shift;
};

export type BonusSettings = {
  // ...as today
  /** Null on a version that predates the afternoon shift: pricing an afternoon there throws. */
  afternoonRate: number | null;
};

export type EmployeeBonus = {
  // ...as today
  shift: Shift; // listed at 0 when AFTERNOON, like bonusTaskId
};

/** What an afternoon pays one person, outside the line's total and its cap. */
export type AfternoonBonus = { employeeId: string; positionId: string; amount: number };

export type DailyBonusResult = {
  // ...as today
  afternoonBonuses: AfternoonBonus[];
};
```

Rules the calculation implements:

- `earnsDailyBonus` adds `shift === "MORNING"`. Scheme, `n`, cap and duplicates follow.
- `payAfternoons`: every assignment with `shift === "AFTERNOON"`, no `bonusTaskId` and a non-absence
  position, at `afternoonRate(settings)`. Late and early marks do not matter. A task wins, so a task
  holder on an afternoon is in `taskBonuses` only.
- `afternoonRate(settings)` in `src/domain/bonus/afternoonRate.ts` throws on null, like `taskRate`.
- Computed on day-rate dates too, like `taskBonuses`.

The two assumptions to confirm live in one place each, named and commented with
`docs/DOMAIN.md §5e, to confirm with HR`: duplicates through `earnsDailyBonus`, the weekend through
`payDayRate` listing the afternoon at 0.

## Contract 2: sheet model (`src/sections/sheet/sheetModel.ts`, owned by A)

```ts
export type BonusBasis =
  | /* ...as today */
  | { scheme: "AFTERNOON" };

export type SheetRow = { /* ...as today */ afternoon: number };

/** Order: duplicate > task colour > afternoon colour > position tone (null). */
export function cellPaint(
  cell: Pick<SheetCell, "assignment" | "duplicated">,
  colors: { task: (bonusTaskId: string) => string | null; afternoon: string },
): CellPaint | null;

export type ColumnCopy = { from: IsoDate; cells: { employeeId: string; positionId: string; shift: Shift }[] };
```

`cellBonus` returns the task first, then the afternoon, then the line. `PanelAssignment` adds
`shift`. `Assignment` in `src/sections/day/queries.ts` selects `shift`.

## Contract 3: SQL (second migration, owned by B)

Name: `supabase/migrations/<timestamp>_write_and_settle_afternoon_shift.sql`. Signatures are fixed
here; C codes against them.

```sql
-- Null keeps the stored shift. An absence is stored as a morning by the trigger, whatever is passed.
apply_assignment_operation(..., p_clear_bonus_task boolean default false,
                           p_shift public.shift default null) returns void

-- Every date gets p_shift. A date already on that position and shift stays the same; a change of
-- shift alone is a change. The answer adds previous_shift, so "Deshacer" can put it back.
apply_assignment_range(p_employee_id uuid, p_dates date[], p_position_id uuid default null,
                       p_note text default null, p_shift public.shift default 'MORNING')
  returns table (..., previous_bonus_task_id uuid, previous_shift public.shift)

-- The afternoons no close has paid: shift AFTERNOON, no task, not an absence, live, and no row in
-- afternoon_settlements for that person and date. paid_amount is what the line, a task settlement
-- or an earlier afternoon settlement already froze for that person and date.
view afternoon_owed_days (assignment_id, date, employee_id, paid_amount) -- security_invoker

-- p_afternoon_settlements: [{ "assignment_id": uuid, "amount": int }, ...], every afternoon owed on
-- or before the period's end. Absent is none, which refuses the close as soon as one is owed.
close_period(p_period_id, p_settlements, p_next_name, p_next_end, p_period_bonuses default null,
             p_task_settlements default null, p_afternoon_settlements jsonb default null)
```

Also B:

- `bonus_task_owed_days.paid_amount` adds what `afternoon_settlements` froze, so neither can pay a date
  twice.
- The review list adds a change of shift on a date of a closed period.
- `set_afternoon_rate` and `create_bonus_settings_version(p_afternoon_rate)` already exist (phase 1).
- Database tests for cases 43 to 45, the close, the carry-over, the range and the review list.
- Regenerates `src/types/database.ts`.

**B's first commit is the migration with these signatures, its types regenerated, pushed at once.**
C merges that commit before touching an RPC call; until then C leaves the call sites for last.

## What the UI reads (owned by C)

- `shift_settings.afternoon_color`, every member, for the sheet, the legend and the panel.
- `bonus_settings.afternoon_rate`, admin only, shown and edited with the other rates.
- `afternoon_settlements` for the report's afternoon column, like the task column.
- `SheetRow.afternoon`, `BonusBasis` `AFTERNOON` and `cellPaint` from A.

## File ownership

One owner per file. A file not listed belongs to whoever needs it first; say so in the PR.

| File | Owner | Notes |
|---|---|---|
| `src/domain/bonus/*` | A | `afternoonRate.ts` new |
| `src/domain/settlement/*` | A | `planAfternoonSettlements.ts` new, like `planTaskSettlements` |
| `src/domain/periodBonus/*` | A | tests P22 and P23 only, no expected code change |
| `src/sections/bonus/toBonus.ts`, `dailyBonuses.ts` | A | map `shift`, load `afternoon_rate` |
| `src/sections/sheet/sheetModel.ts`, `personBonuses.ts` | A | |
| `src/sections/day/queries.ts` | A | select `shift` |
| `src/sections/periods/closePlan.ts`, `closePreview.ts` | A | reads `afternoon_owed_days` |
| `src/app/(app)/cierres/actions.ts` | A | passes `p_afternoon_settlements` |
| `supabase/migrations/*` (new) | B | |
| `src/types/database.ts` | B | regenerated, never hand-edited |
| `tests/db/*` | B | |
| `src/sections/sheet/*.tsx`, `*.module.css`, `rangePlan.ts` | C | |
| `src/sections/admin/*`, `src/schemas/admin.ts` | C | |
| `src/app/(app)/administracion/*` | C | |
| `src/app/(app)/planilla/page.tsx` | C | reads `shift_settings` |
| `src/sections/report/*` | C | |
| `src/sections/day/CellDrawer.tsx`, `movementText.ts` | C | |
| `src/hooks/usePendingWrites.tsx`, `useAssignmentWriter.ts`, `src/utils/pendingWrites/store.ts` | C | `PendingOperation.shift?: Shift`, undefined keeps it |
| `src/copy/*` | C | the only owner of user-facing strings |
| `docs/DOMAIN.md`, `CLAUDE.md`, `CONTEXT.md`, `docs/adr/*` | phase 3 | each workstream lists what it needs changed in its PR |

## Phase 3

Merge A, then B, then C into `feat/afternoon-shift`. Run `npm run lint`, `npx tsc --noEmit`,
`npm run build`, `npm run test`, `npm run test:db`, then a code review. Open the preview and click
through the sheet before asking for the merge.
