# CGA Bonus App

Internal app for CGA Chile, a cotton products manufacturing plant. It replaces the Google
Sheets grid used to record which worker was assigned to which position each day, and computes
the daily carding-line bonus that HR reports at month close.

Single repository. Next.js on Vercel, PostgreSQL on Supabase.

Chilean team. **Conversation and product documents in Spanish; everything inside the code in
English.** `docs/DOMAIN.md` is the versioned source of truth for domain rules and stays in
Spanish — this file, the code, and the database are in English.

@CONTRIBUTING.md
@AGENTS.md

---

## Working rules (always)

1. **Language split, no mixing inside a file.**
   - **English:** variable, function, class, type, enum, file and folder names; comments and
     JSDoc; log and exception messages; table and column names; commit messages; this file;
     `CONTRIBUTING.md`; ADRs.
   - **Spanish:** conversation with the team, `docs/DOMAIN.md`, and every string the end user
     sees on screen.
   - A Spanish comment inside a `.ts` file is a bug to fix, even if the file already has others.
   - **Exception — domain proper nouns.** Position codes name real machines and real jobs on
     the floor: `RIETER`, `ACM`, `ENCAJADOR_ACM`, `ALIMENTADOR_RIETER`, `PACKING_ACM`,
     `FALU_N1`, `CARDA_VIEJA`. They stay in Spanish, uppercase, unaccented. Translating them
     would break the match with what people actually say in the plant, and the whole point is
     that the screen reads like the sheet it replaces. Everything *around* them —
     `Position`, `code`, `bonusEligible` — is English.

2. **No i18n framework.** One language on screen, Spanish. User-facing copy lives in
   `src/copy/` as typed constants, not scattered across components — the terminology has to
   stay consistent because the users are matching it against a sheet they know by heart.
   Neutral Spanish, short sentences, no technical jargon.

3. **Good programming practices.** Readable and maintainable over clever. Explicit names,
   short single-responsibility functions, no dead code, no comments explaining the obvious.

4. **TypeScript, strict.** Never `any`. Use `unknown` and narrow with type guards. Avoid `as`
   assertions unless justified. Prefer derived types (`ReturnType`, `Pick`, `Omit`, generics)
   over duplicated definitions. Database types are generated with
   `supabase gen types typescript` — never hand-write a table type that already exists there.

5. **DRY.** Before writing something new, look for it: components in `src/components/`, hooks
   in `src/hooks/`, helpers in `src/utils/`, Zod schemas in `src/schemas/`. If a block repeats
   twice, extract it.

6. **Git — full repository access.** The workflow is in `CONTRIBUTING.md`, imported above. In
   this repository you have complete git access and do not need to ask each time: create
   branches, commit, push, commit to and push `main`, merge pull requests, rebase, amend, and
   force-push when the situation genuinely calls for it. `docs/adr/0005` records why.

   One prohibition remains, and it is not about git access:
   - **Never commit anything on the "never commit" list in `CONTRIBUTING.md` §7.** The
     repository is public. A `service_role` key or a real RUT that is pushed is burned even
     if the commit is deleted a minute later — removing it from history does not un-scrape it.

   **Migrations you may apply**, with a backup taken first and after saying what you are about to
   apply and why. There is one Supabase project and it is production, so the announcement is not
   a formality. `docs/adr/0009` explains what changed and what did not.

   Access is not the same as judgment. Before anything destructive or history-rewriting, say
   what you are about to do and why, then do it. Prefer a branch and a PR when the change is
   worth reading before it lands — which is most changes that touch behaviour, and few that
   touch configuration or documentation.

7. **Explain every change until it is understood.** Start with the technical explanation, in
   precise terms and not vague metaphors, then the reasoning behind the decision. The goal is
   to learn, not just to ship. This applies to the PR description as much as to conversation.

8. **Minimalist aesthetic.** Clear visual hierarchy, generous spacing, little colour, no
   ornament. Respect the existing theme tokens instead of introducing ad-hoc styles.

9. **This repository is public.** Never commit real employee data, real bonus amounts, `.env`
   files, or the Supabase `service_role` key. Amounts belong in the database, not in source —
   which is already rule "no hardcoded rates" below, and here is a second reason for it.
   `CONTRIBUTING.md` §7 has the full list.

---

## Domain glossary

The database and the code use these terms. The UI uses the Spanish column.

| English (code) | Español (UI) | Meaning |
|---|---|---|
| `Employee` | Trabajador | Someone on the payroll. |
| `Position` | Puesto | Where an employee works that day: a machine, bodega, aseo, or an absence marker. |
| `Assignment` | Asignación | One employee, one date, one position. The atomic record. |
| `shift` | turno | `MORNING` or `AFTERNOON`, carried by each assignment. Still one assignment per person and date. |
| `afternoon shift` | turno tarde | An assignment with `shift = AFTERNOON`. Off the carding line; earns only the afternoon rate. |
| `afternoon rate` | monto de tarde | Fixed amount per person and afternoon, versioned in `bonus_settings`. The person's only bonus that day. |
| `carding line` | línea de cardas | Rieter + ACM. The only line that generates this bonus. |
| `inline packing` | packing en línea | Packing done on the ACM itself. Switches the bonus scheme. |
| `bonus scheme` | esquema de bono | `POSITION_RATE` or `EQUAL_SHARE`. Derived, never set by hand. |
| `POSITION_RATE` | Tarifa por puesto | Fixed amount per position. Default scheme. |
| `EQUAL_SHARE` | Reparto igualitario | Everyone on the line earns the same, capped. Triggered by inline packing. |
| `daily cap` | tope diario | The ceiling on what one day may **settle**, and an input to the `EQUAL_SHARE` formula. It is not a ceiling on what the calculation returns. See below. |
| `scheme trigger` | disparador de esquema | A position whose presence forces `EQUAL_SHARE`. Carried as data in `positions`, never recognised by code. |
| `Period` | Cierre / Período | The settlement window HR reports. Roughly the 25th to the 24th, not a calendar month. |
| `settlement` | liquidación | Stamping a bonus day as paid in a given period. |
| `carry-over` | arrastre | A bonus day from a closed period, entered late, paid in the next one. |
| `anomaly` | anomalía | Derived state suggesting a mistake — a duplicated rate position, an over-cap total. Recomputed, never recorded, never acknowledged. |
| `review item` | ítem de revisión | Recorded event: a settled day was changed, or a new day landed inside a closed period. Acknowledged, not corrected. |
| `close gate` | compuerta de cierre | The check that stops a period closing while a day it would settle still carries a correctable anomaly. |
| `validated excess` | exceso validado | An admin's recorded approval to settle one day above the cap, when the excess cannot be corrected. |

Do not invent alternative translations. If a term is missing here, ask before naming it.

---

## Database conventions

PostgreSQL on Supabase. Migrations live in `supabase/migrations/`, applied with the Supabase
CLI. Never modify the schema from the dashboard: if it is not in a migration, it does not exist.
Migration process and its constraints: `CONTRIBUTING.md` §6.

- Table names in English, plural, `snake_case`. Column names `snake_case`.
- **Every table carries the same base columns:** `id uuid`, `created_at`, `updated_at`,
  `deleted_at`. Soft delete everywhere — nothing is physically removed.
- `updated_at` is maintained by a trigger, not by application code.
- **Unique indexes must be partial: `WHERE deleted_at IS NULL`.** Without that, soft-deleting a
  row and recreating it collides with the constraint. This bites specifically on
  `assignments (date, employee_id)`.
- Row Level Security enabled on every table. No table ships without a policy. In a public
  repository with a public `anon` key, RLS *is* the access control model — a table without a
  policy is a table anyone on the internet can read.
- History tables are append-only and populated by triggers, never by application code, so that
  auditing does not depend on someone remembering to log.

---

## Bonus calculation

The calculation lives in `src/domain/bonus/` as **pure functions**: no database access, no
network, no dates read from the system clock. Input is the day's assignments plus the settings
in force; output is the amount per employee.

This is the one module that cannot be wrong — it decides what people get paid. Every rule in
`docs/DOMAIN.md` has a test, including the fourteen mandatory cases. A change to these rules
without a test that fails without the change does not get merged.

Amounts are integers in Chilean pesos. No floats, no decimals, no currency library. Division
truncates downward so the `EQUAL_SHARE` distribution is never exceeded by rounding.

Bonus rates are **never hard-coded**, in source or in tests. They come from `bonus_settings`
and `bonus_position_rates`, versioned by effective date. Each day is calculated with the
settings in force on that date, so closed periods do not change when rates do. Tests build
their own fixture settings; they never import production values.

**The daily cap constrains what is settled, not what is calculated.** Inside the calculation it
appears only in the `EQUAL_SHARE` formula. Under `POSITION_RATE` the day's total is the plain sum
of the rates of the positions actually filled, and if a data-entry error makes that sum exceed
the cap, the calculation returns the real sum. It is not clamped and the write is not blocked —
the daily summary marks the day so the user sees it. Rule 5 in "UI patterns" explains why.

The cap is enforced later, by a person: a period cannot close while a day it would settle still
has a correctable anomaly. That is the close gate, and it is the only place the app refuses to
proceed. The one excess that survives it is a carry-over onto a day whose amounts are already
frozen, which cannot be corrected and instead requires the admin's recorded validation.
`docs/adr/0006` and `docs/adr/0008` carry the reasoning; `src/domain/bonus/` stays out of it and
keeps returning the plain sum.

---

## Stack and structure

- **Next.js (App Router) + TypeScript**, deployed on Vercel.
- **Supabase** for PostgreSQL, Auth and RLS. Access via `supabase-js` with generated types —
  no second ORM layer on top.
- **react-hook-form + Zod** for forms and validation.
- **IndexedDB** for the pending-writes queue (see `docs/DOMAIN.md`, "Conexión intermitente").
- **No Redux.** Four users and one screen of state; server components plus local state are
  enough. Do not add a global state library without discussing it first.

```
src/
  app/          routes; pages only orchestrate
  sections/     composed views per feature
  components/   reusable, domain-agnostic
  domain/       business rules — pure, tested, no I/O
  schemas/      Zod
  types/        shared types and generated DB types
  copy/         user-facing Spanish strings
  utils/
  hooks/
```

---

## UI patterns

1. **Web first, adapts to mobile.** The main use is on a computer; the phone has to work well
   but does not drive the design.
2. **Screens open editable.** There is no read mode to unlock. What protects pay is the change
   history, the admin-only lock on paid days and the close gate, not a toggle. `docs/adr/0017`.
3. **A write takes a deliberate choice.** On the sheet a click opens a panel and choosing in the
   panel saves; a click on the grid alone never writes.
4. **Side drawers, not floating modals**, for creating, editing or showing entity detail. Modal
   dialogs only for destructive confirmations, and a confirmation dialog never contains a form.
5. **Nothing blocks the user; anomalies are shown, not prevented.** No modal alerts, no
   disabled save buttons, no validation that refuses a write because the numbers look odd.
   Getting it right is the user's responsibility; the app's job is to make what happened
   visible and unmissable. The daily summary states which scheme is active and why, who earns
   what, and the day's total — and marks the total when it is above the daily cap, or when a
   line position has more than one occupant. A wrong total shows itself.
6. Copy is written for someone with limited digital literacy. "Sin conexión — 12 cambios
   guardados en este dispositivo", not "Sync error: queue length 12".

---

## Commands

```
npm run dev
npm run build
npm run lint
npm run test
npm run test:db        # integration tests; resets the LOCAL database first
npx tsc --noEmit

npx supabase start
npx supabase db reset
npx supabase migration new <name>
npx supabase gen types typescript --local > src/types/database.ts

npx supabase db push
```

`npx supabase db push` applies to the one project, which is production. Take a backup first and
say what you are about to apply. `CONTRIBUTING.md` §6 and `docs/adr/0009`.

---

## Before writing code

Read `docs/DOMAIN.md`. It holds the domain rules, the data model and the decisions already
made, and it is versioned — it is what a fresh clone gets.

Read `CONTEXT.md` too. It is the glossary for the terms that carry the rules — the ones where
the wrong word produces the wrong amount, like the difference between an anomaly and a review
item. The table above covers the base entities; `CONTEXT.md` covers the rest.

`BRIEF-app-bonos-carda.md` is the internal product document. It has the real bonus amounts and
real names, so it is gitignored and exists only on the maintainer's machine. When it is
present, read it too, but for what it alone holds: it wins on **real amounts and real names**,
and nothing else. On rules and the data model, `docs/DOMAIN.md` and the ADRs win — the brief
predates decisions 0006 to 0008 and was never updated to match. `docs/adr/0010` records why.
When it is not present, `docs/DOMAIN.md` is complete enough to work from.

When something is covered by neither, **ask instead of inventing** — this app computes wages,
and a plausible-looking guess is worse than a question.

---

## Agent skills

Configuration the engineering skills read. Edit these files directly to change how the skills
behave; they are configuration, not documentation of it.

### Issue tracker

Issues live in GitHub Issues on `CGA-Chile/cga-hr-web`, driven through the `gh` CLI.
See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical roles, each label string equal to its name. All five exist in the repository.
See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repo root, plus `docs/DOMAIN.md` for the rules
themselves. See `docs/agents/domain.md`.
