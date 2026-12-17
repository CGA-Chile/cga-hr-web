-- A colour per bonus task (docs/adr/0024, docs/DOMAIN.md §5c and §8.0).
--
-- The sheet paints a cell that holds a task in the task's colour, so a supervisor tells the people
-- on that task apart at a glance. Null keeps the position's own tone, which is what every existing
-- task does after this migration: nothing on screen changes until the admin picks a colour.
--
-- 1. bonus_tasks.color, a lowercase #rrggbb or null. The existing policies already let every member
--    read it and only the admin write it; the admin edits it through a plain update, like the name.
-- 2. create_bonus_task takes the colour with the name and the amount.

-- 1 -------------------------------------------------------------------------------------------

alter table public.bonus_tasks
  add column color text check (color ~ '^#[0-9a-f]{6}$');

-- 2 -------------------------------------------------------------------------------------------

drop function public.create_bonus_task(text, int);

-- As before, with the colour. It defaults to null, so a caller that predates it still works.
create function public.create_bonus_task(p_name text, p_amount int, p_color text default null) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  new_task_id uuid;
begin
  if not private.is_admin() then
    raise exception 'Only an admin can create a bonus task' using errcode = 'insufficient_privilege';
  end if;

  insert into public.bonus_tasks (name, color) values (trim(p_name), p_color) returning id into new_task_id;

  insert into public.bonus_task_rates (bonus_settings_id, bonus_task_id, amount)
  select settings.id, new_task_id, p_amount
  from public.bonus_settings settings
  where settings.deleted_at is null;

  return new_task_id;
end;
$$;

revoke execute on function public.create_bonus_task from public, anon;
grant execute on function public.create_bonus_task to authenticated;
