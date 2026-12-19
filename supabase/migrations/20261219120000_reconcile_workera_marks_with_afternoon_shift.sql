-- Reconcile the Workera-derived marks (#81) with the afternoon shift.
--
-- #81 (20261112120000_derive_attendance_marks.sql) rewrote record_assignment_history,
-- apply_assignment_operation and review_history to carry the history `source` and to derive the
-- incomplete-day marks from Workera on the stage it covers. It was written before the afternoon
-- shift. The afternoon shift later rewrote the same three objects on main
-- (20261215130000_add_afternoon_shift.sql and 20261216120000_write_and_settle_afternoon_shift.sql),
-- adding the `shift` column to each. Because those migrations run after #81's, merging the two
-- branches leaves the afternoon-shift versions in force and drops #81's work: the trigger stops
-- stamping `source`, the write stops deriving from Workera, and the view loses `source`.
--
-- This migration re-establishes the three objects as the union of both features. Nothing new is
-- decided here; it only puts back what the merge order would otherwise erase. Forward-only, like
-- every migration (CONTRIBUTING §6): the branch state never reached production, so there is no data
-- shaped by the intermediate definitions.
--
-- 1. record_assignment_history: carries both `shift` (afternoon) and `source` (#81).
-- 2. guard_history_acknowledgement: both join the immutable tuple.
-- 3. apply_assignment_operation: writes the shift and, on the stage #81 covers, derives the marks.
-- 4. review_history: the afternoon-shift view with `source` appended.

-- 1 -------------------------------------------------------------------------------------------

-- The afternoon shift's body, with `source` stamped from the transaction flag as #81 added it.
create or replace function private.record_assignment_history() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was_live boolean := tg_op = 'UPDATE' and old.deleted_at is null;
  is_live boolean := new.deleted_at is null;
  previous_position uuid := case when was_live then old.position_id end;
  new_position uuid := case when is_live then new.position_id end;
  previous_late boolean := case when was_live then old.late end;
  new_late boolean := case when is_live then new.late end;
  previous_late_notified boolean := case when was_live then old.late_notified end;
  new_late_notified boolean := case when is_live then new.late_notified end;
  previous_left_early boolean := case when was_live then old.left_early end;
  new_left_early boolean := case when is_live then new.left_early end;
  previous_bonus_task uuid := case when was_live then old.bonus_task_id end;
  new_bonus_task uuid := case when is_live then new.bonus_task_id end;
  previous_shift public.shift := case when was_live then old.shift end;
  new_shift public.shift := case when is_live then new.shift end;
begin
  if (previous_position, previous_late, previous_late_notified, previous_left_early, previous_bonus_task, previous_shift)
     is distinct from (new_position, new_late, new_late_notified, new_left_early, new_bonus_task, new_shift) then
    insert into public.assignment_history
      (assignment_id, date, employee_id, previous_position_id, new_position_id, previous_late, new_late,
       previous_late_notified, new_late_notified, previous_left_early, new_left_early,
       previous_bonus_task_id, new_bonus_task_id, previous_shift, new_shift, changed_by, source)
    values
      (new.id, new.date, new.employee_id, previous_position, new_position, previous_late, new_late,
       previous_late_notified, new_late_notified, previous_left_early, new_left_early,
       previous_bonus_task, new_bonus_task, previous_shift, new_shift, auth.uid(),
       coalesce(nullif(current_setting('app.history_source', true), ''), 'MANUAL'));
  end if;
  return null;
end;
$$;

-- 2 -------------------------------------------------------------------------------------------

create or replace function private.guard_history_acknowledgement() returns trigger
language plpgsql as $$
begin
  if old.acknowledged_at is not null then
    raise exception 'History row % is already acknowledged', old.id;
  end if;
  if new.acknowledged_at is null then
    raise exception 'The only permitted change to a history row is acknowledging it';
  end if;
  if (new.assignment_id, new.date, new.employee_id, new.previous_position_id, new.new_position_id,
      new.previous_late, new.new_late, new.previous_late_notified, new.new_late_notified,
      new.previous_left_early, new.new_left_early, new.previous_bonus_task_id, new.new_bonus_task_id,
      new.previous_shift, new.new_shift, new.changed_by, new.changed_at, new.created_at, new.deleted_at, new.source)
     is distinct from
     (old.assignment_id, old.date, old.employee_id, old.previous_position_id, old.new_position_id,
      old.previous_late, old.new_late, old.previous_late_notified, old.new_late_notified,
      old.previous_left_early, old.new_left_early, old.previous_bonus_task_id, old.new_bonus_task_id,
      old.previous_shift, old.new_shift, old.changed_by, old.changed_at, old.created_at, old.deleted_at, old.source) then
    raise exception 'History row % records what happened and cannot be rewritten', old.id;
  end if;

  new.acknowledged_by := auth.uid();
  return new;
end;
$$;

-- 3 -------------------------------------------------------------------------------------------

-- The afternoon shift's 11-argument signature (p_shift, null keeps the stored one), with #81's
-- branch: on a work day the stage covers, and not settled, the late and left-early come from
-- Workera, not the client; the aviso stays the client's and survives only while there is a late.
-- The source stays MANUAL here, because a person made this write; recompute_attendance_marks is
-- where the system changes a mark on its own. The shift is handled the same whichever branch runs.
create or replace function public.apply_assignment_operation(
  p_op_id             uuid,
  p_date              date,
  p_employee_id       uuid,
  p_position_id       uuid default null,
  p_note              text default null,
  p_late              boolean default null,
  p_late_notified     boolean default null,
  p_left_early        boolean default null,
  p_bonus_task_id     uuid default null,
  p_clear_bonus_task  boolean default false,
  p_shift             public.shift default null
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  newly_recorded int;
  is_absence boolean;
  stored public.assignments%rowtype;
  next_late boolean;
  next_late_notified boolean;
  next_left_early boolean;
  next_bonus_task uuid;
  next_shift public.shift;
  v_applies_from date;
  v_tolerance int;
  v_national_id text;
  v_derived record;
begin
  insert into public.applied_operations (op_id) values (p_op_id)
  on conflict (op_id) where deleted_at is null do nothing;
  get diagnostics newly_recorded = row_count;
  if newly_recorded = 0 then
    return;
  end if;

  if p_position_id is null then
    update public.assignments
       set deleted_at = now()
     where date = p_date and employee_id = p_employee_id and deleted_at is null;
    return;
  end if;

  select coalesce(position.type = 'ABSENCE', false) into is_absence
  from public.positions position
  where position.id = p_position_id;

  select * into stored
  from public.assignments
  where date = p_date and employee_id = p_employee_id and deleted_at is null;

  select applies_from, tolerance_minutes into v_applies_from, v_tolerance
  from public.attendance_settings where deleted_at is null limit 1;

  if not coalesce(is_absence, false)
     and v_applies_from is not null and p_date >= v_applies_from
     and stored.settled_in_period_id is null
     and stored.production_settled_in_period_id is null
     and stored.compliance_settled_in_period_id is null then
    select national_id into v_national_id from public.employees where id = p_employee_id;
    select * into v_derived
    from private.derive_attendance_marks(v_national_id, p_date, coalesce(v_tolerance, 0));
    next_late := coalesce(v_derived.late, false);
    next_left_early := coalesce(v_derived.left_early, false);
    next_late_notified := case when next_late then coalesce(p_late_notified, stored.late_notified) end;
  else
    next_late := not coalesce(is_absence, false) and coalesce(p_late, stored.late, false);
    next_late_notified := case when next_late then coalesce(p_late_notified, stored.late_notified) end;
    next_left_early := not coalesce(is_absence, false) and coalesce(p_left_early, stored.left_early, false);
  end if;

  next_bonus_task := case when p_clear_bonus_task then null else coalesce(p_bonus_task_id, stored.bonus_task_id) end;
  next_shift := coalesce(p_shift, stored.shift, 'MORNING');

  insert into public.assignments
    (date, employee_id, position_id, note, late, late_notified, left_early, bonus_task_id, shift)
  values
    (p_date, p_employee_id, p_position_id, p_note, next_late, next_late_notified, next_left_early, next_bonus_task, next_shift)
  on conflict (date, employee_id) where deleted_at is null
  do update set position_id = excluded.position_id,
                note = excluded.note,
                late = excluded.late,
                late_notified = excluded.late_notified,
                left_early = excluded.left_early,
                bonus_task_id = excluded.bonus_task_id,
                shift = excluded.shift
  where (assignments.position_id, assignments.note, assignments.late, assignments.late_notified,
         assignments.left_early, assignments.bonus_task_id, assignments.shift)
        is distinct from
        (excluded.position_id, excluded.note, excluded.late, excluded.late_notified,
         excluded.left_early, excluded.bonus_task_id, excluded.shift);
end;
$$;

revoke execute on function public.apply_assignment_operation from public, anon;
grant execute on function public.apply_assignment_operation to authenticated;

-- 4 -------------------------------------------------------------------------------------------

-- The afternoon shift's view, with `source` appended last, as a view replacement requires. A
-- calendar row has no source, so the calendar branch gets a trailing null.
create or replace view public.review_history with (security_invoker = true) as
select
  history.id                    as history_id,
  history.assignment_id,
  history.date,
  history.employee_id,
  history.previous_position_id,
  history.new_position_id,
  history.changed_by,
  history.changed_at,
  period.id                     as period_id,
  history.acknowledged_at,
  history.acknowledged_by,
  'ASSIGNMENT'::text            as kind,
  null::boolean                 as previous_holiday,
  null::boolean                 as new_holiday,
  null::int                     as previous_day_rate,
  null::int                     as new_day_rate,
  history.previous_late,
  history.new_late,
  history.previous_late_notified,
  history.new_late_notified,
  history.previous_left_early,
  history.new_left_early,
  history.previous_bonus_task_id,
  history.new_bonus_task_id,
  history.previous_shift,
  history.new_shift,
  history.source
from public.assignment_history history
join public.assignments assignment on assignment.id = history.assignment_id
join lateral (
  select closed.id
  from public.periods closed
  where closed.status = 'CLOSED'
    and closed.deleted_at is null
    and history.changed_at > closed.closed_at
    and (
      closed.id = assignment.settled_in_period_id
      or closed.id = assignment.production_settled_in_period_id
      or closed.id = assignment.compliance_settled_in_period_id
      or (
        history.date between closed.start_date and closed.end_date
        and (
          private.is_paid_assignment(history.date, history.previous_position_id)
          or private.is_paid_assignment(history.date, history.new_position_id)
          or history.previous_bonus_task_id is distinct from history.new_bonus_task_id
          or coalesce(history.previous_shift, 'MORNING') is distinct from coalesce(history.new_shift, 'MORNING')
          or (
            closed.working_days is not null
            and (
              private.matters_for_period_bonuses(history.date, history.previous_position_id)
              or private.matters_for_period_bonuses(history.date, history.new_position_id)
              or coalesce(history.previous_late, false) is distinct from coalesce(history.new_late, false)
            )
          )
        )
      )
    )
  order by (closed.id is not distinct from assignment.settled_in_period_id) desc
  limit 1
) period on true
where history.deleted_at is null
union all
select
  history.id,
  null,
  history.date,
  null,
  null,
  null,
  history.changed_by,
  history.changed_at,
  closed.id,
  history.acknowledged_at,
  history.acknowledged_by,
  'CALENDAR',
  history.previous_holiday,
  history.new_holiday,
  history.previous_day_rate,
  history.new_day_rate,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null
from public.calendar_date_history history
join public.periods closed
  on closed.status = 'CLOSED'
 and closed.deleted_at is null
 and history.date between closed.start_date and closed.end_date
 and history.changed_at > closed.closed_at
where history.deleted_at is null;
