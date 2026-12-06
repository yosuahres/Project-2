-- How long an order will take to reach the golfer, learned from the orders before it rather than
-- typed in item by item.
--
--   order_events     every status an order has been through, and when; the history it all
--                    learns from
--   order_settings   busy mode: extra minutes the front office adds while the kitchen is slammed,
--                    which turns itself off after two hours so nobody has to remember to
--
-- An order's time is split into the steps the front office already taps through:
--
--   waiting      new -> confirmed          the front office picking it up
--   kitchen      confirmed -> delivering   cooking, including waiting behind other orders
--   travel       delivering -> delivered   the runner getting out to the hole
--
-- Each is the median of the last 30 days, at the finest level with at least 10 orders behind it,
-- and a default until then:
--
--   waiting    all orders                                                   default  2 min
--   kitchen    the order's slowest category, else that category's group     drinks 3, others 2,
--              (measured on orders that met an empty kitchen), plus a         anything else 15 min
--              learned amount for each order the kitchen was already on      + 4 min per order ahead
--   travel     that hole, else all holes                                    default  6 min
--
-- What the guest sees is a range around that, counting down as the order moves along. It is only
-- as good as the taps behind it: an order sent out ten minutes after it left teaches the wrong
-- time, which is why medians are used and wild outliers are left out.
--
-- Run in the SQL editor, after 0004_orders.sql. Safe to re-run.


-- 1. The history. A trigger writes it, so every way an order changes is caught: placed by a
-- guest, moved along by an admin, called off by the guest.

create table if not exists public.order_events (
  id       bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  status   text not null,
  at       timestamptz not null default now()
);

create index if not exists order_events_order_id on public.order_events (order_id, at);

alter table public.order_events enable row level security;
revoke all on public.order_events from anon, authenticated;
grant select on public.order_events to authenticated;

drop policy if exists "admins read" on public.order_events;
create policy "admins read" on public.order_events
  for select to authenticated using ((select public.is_menu_admin()));

create or replace function public.record_order_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.order_events (order_id, status) values (new.id, new.status);
  end if;
  return null;
end
$$;

revoke all on function public.record_order_event() from public, anon, authenticated;

drop trigger if exists record_order_event on public.orders;
create trigger record_order_event after insert or update of status on public.orders
  for each row execute function public.record_order_event();

-- Orders placed before the history existed: when they were placed, and their last change. Too
-- little to learn a step from, but it keeps every order's history starting at the start.
with missing as (
  select o.id, o.status, o.created_at, o.updated_at
    from public.orders as o
   where not exists (select 1 from public.order_events as e where e.order_id = o.id)
)
insert into public.order_events (order_id, status, at)
select id, 'new', created_at from missing
union all
select id, status, updated_at from missing where status <> 'new';


-- 2. Busy mode. One row. Admins read it and turn it on or off through set_busy_mode(), which
-- stamps the end time from the server's clock rather than the tablet's.

create table if not exists public.order_settings (
  id           boolean primary key default true check (id),
  busy_minutes integer not null default 0 check (busy_minutes between 0 and 60),
  busy_until   timestamptz,
  updated_at   timestamptz not null default now()
);

insert into public.order_settings default values on conflict do nothing;

drop trigger if exists touch_updated_at on public.order_settings;
create trigger touch_updated_at before update on public.order_settings
  for each row execute function public.touch_updated_at();

alter table public.order_settings enable row level security;
revoke all on public.order_settings from anon, authenticated;
grant select on public.order_settings to authenticated;

drop policy if exists "admins read" on public.order_settings;
create policy "admins read" on public.order_settings
  for select to authenticated using ((select public.is_menu_admin()));

-- 0 turns it off. Refuses anyone who is not an admin, with the code row level security uses.
create or replace function public.set_busy_mode(p_minutes integer)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.order_settings;
begin
  if not public.is_menu_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  update public.order_settings
     set busy_minutes = p_minutes,
         busy_until = case when p_minutes > 0 then now() + interval '2 hours' end
  returning * into v_settings;

  return json_build_object('busy_minutes', v_settings.busy_minutes,
                           'busy_until', v_settings.busy_until);
end
$$;

-- The extra minutes in force right now.
create or replace function public.busy_minutes_now()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select busy_minutes from public.order_settings where busy_until > now()), 0)
$$;


-- 3. What the history says. Each of these reads the last 30 days afresh: a golf course makes a
-- few dozen orders a day, so there is nothing worth caching.

-- How long the kitchen takes for a group when nothing has been learned yet.
create or replace function public.default_kitchen_minutes(p_group_id text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case p_group_id when 'drinks' then 3 when 'others' then 2 else 15 end::numeric
$$;

-- When each order reached each step. Where a step was undone and done again, the first
-- confirmation and the last send-out count: those are when it really happened.
create or replace function public.order_step_times()
returns table (
  order_id     uuid,
  hole         smallint,
  final_status text,
  placed       timestamptz,
  confirmed    timestamptz,
  sent         timestamptz,
  delivered    timestamptz,
  left_kitchen timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.hole, o.status,
         min(e.at) filter (where e.status = 'new'),
         min(e.at) filter (where e.status = 'confirmed'),
         max(e.at) filter (where e.status = 'delivering'),
         max(e.at) filter (where e.status = 'delivered'),
         coalesce(max(e.at) filter (where e.status = 'delivering'),
                  max(e.at) filter (where e.status = 'cancelled'))
    from public.orders as o
    join public.order_events as e on e.order_id = o.id
   where o.created_at > now() - interval '30 days'
   group by o.id
$$;

-- Delivered orders' kitchen time, and how many orders the kitchen was already on when each was
-- confirmed. Anything over two hours was a forgotten tap, not a slow kitchen.
create or replace function public.kitchen_samples()
returns table (order_id uuid, minutes numeric, ahead integer)
language sql
stable
security definer
set search_path = ''
as $$
  with steps as (select * from public.order_step_times())
  select s.order_id,
         (extract(epoch from s.sent - s.confirmed) / 60)::numeric,
         (select count(*)
            from steps as t
           where t.order_id <> s.order_id
             and t.confirmed < s.confirmed
             and (t.left_kitchen is null or t.left_kitchen > s.confirmed))::integer
    from steps as s
   where s.final_status = 'delivered'
     and s.sent > s.confirmed
     and s.sent - s.confirmed < interval '2 hours'
$$;

-- Kitchen minutes for every category, on an empty kitchen. An order's time is put down to the
-- categories that should have been its slowest: a drink in a food order waited for the food, so
-- it teaches nothing about drinks.
create or replace function public.kitchen_base_minutes()
returns table (category_id text, minutes numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with samples as (
    select * from public.kitchen_samples() where ahead = 0
  ),
  categories as (
    select distinct i.order_id, c.id as category_id, c.group_id,
           public.default_kitchen_minutes(c.group_id) as default_minutes
      from public.order_items as i
      join public.menu_items as m on m.id = i.item_id
      join public.menu_categories as c on c.id = m.category_id
     where i.order_id in (select order_id from samples)
  ),
  slowest as (
    select c.*
      from categories as c
     where c.default_minutes = (select max(other.default_minutes)
                                  from categories as other
                                 where other.order_id = c.order_id)
  ),
  attributed as (
    select sl.order_id, sl.category_id, sl.group_id, s.minutes
      from slowest as sl
      join samples as s using (order_id)
  ),
  by_category as (
    select a.category_id, count(*) as n,
           percentile_cont(0.5) within group (order by a.minutes) as median
      from attributed as a
     group by a.category_id
  ),
  by_group as (
    select g.group_id, count(*) as n,
           percentile_cont(0.5) within group (order by g.minutes) as median
      from (select distinct a.order_id, a.group_id, a.minutes from attributed as a) as g
     group by g.group_id
  )
  select c.id,
         case
           when bc.n >= 10 then bc.median::numeric
           when bg.n >= 10 then bg.median::numeric
           else public.default_kitchen_minutes(c.group_id)
         end
    from public.menu_categories as c
    left join by_category as bc on bc.category_id = c.id
    left join by_group as bg on bg.group_id = c.group_id
$$;

-- What each order already in the kitchen adds, from orders that met a busy one: the time over
-- what an empty kitchen would have taken, shared out over the orders ahead.
create or replace function public.minutes_per_order_ahead()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select * from public.kitchen_base_minutes()
  ),
  extra as (
    select greatest(0, (s.minutes - b.minutes) / s.ahead) as minutes
      from public.kitchen_samples() as s
      cross join lateral (
        select max(base.minutes) as minutes
          from public.order_items as i
          join public.menu_items as m on m.id = i.item_id
          join base on base.category_id = m.category_id
         where i.order_id = s.order_id
      ) as b
     where s.ahead > 0 and b.minutes is not null
  )
  select case
           when count(*) >= 10 then (percentile_cont(0.5) within group (order by minutes))::numeric
           else 4
         end
    from extra
$$;

-- From placed to picked up by the front office.
create or replace function public.waiting_minutes()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when count(*) >= 10 then (percentile_cont(0.5) within group (order by minutes))::numeric
           else 2
         end
    from (
      select extract(epoch from confirmed - placed) / 60 as minutes
        from public.order_step_times()
       where confirmed >= placed and confirmed - placed < interval '30 minutes'
    ) as waits
$$;

-- From sent out to delivered at this hole; all holes when this one has too few, and when there
-- is no hole yet (a guest still choosing).
create or replace function public.travel_minutes(p_hole integer)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with trips as (
    select hole, extract(epoch from delivered - sent) / 60 as minutes
      from public.order_step_times()
     where final_status = 'delivered'
       and delivered > sent
       and delivered - sent < interval '1 hour'
  ),
  this_hole as (
    select count(*) as n, percentile_cont(0.5) within group (order by minutes) as median
      from trips where hole = p_hole
  ),
  all_holes as (
    select count(*) as n, percentile_cont(0.5) within group (order by minutes) as median
      from trips
  )
  select case
           when (select n from this_hole) >= 10 then (select median from this_hole)::numeric
           when (select n from all_holes) >= 10 then (select median from all_holes)::numeric
           else 6
         end
$$;


-- 4. The estimate itself.
--
-- p_status and p_since say how far the order has got: 'new' since it was placed (a guest still
-- at the checkout is 'new' since now), 'confirmed' or 'preparing' since it was confirmed,
-- 'delivering' since it was sent out. A step running over its usual time is taken to be nearly
-- done rather than finished: the kitchen is still cooking.
--
-- Returns { "minutes": 23, "low": 20, "high": 25 }: the best guess, and the range to show.

create or replace function public.estimate_range(
  p_category_ids text[], p_hole integer, p_ahead integer, p_status text, p_since timestamptz
)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_elapsed numeric := greatest(0, extract(epoch from now() - p_since) / 60);
  v_kitchen numeric;
  v_travel  numeric := public.travel_minutes(p_hole);
  v_total   numeric;
  v_spread  numeric;
  v_low     integer;
  v_high    integer;
begin
  if p_status in ('new', 'confirmed', 'preparing') then
    select coalesce(max(base.minutes), public.default_kitchen_minutes(null))
      into v_kitchen
      from public.kitchen_base_minutes() as base
     where base.category_id = any (p_category_ids);
    v_kitchen := v_kitchen + p_ahead * public.minutes_per_order_ahead()
                 + public.busy_minutes_now();
  end if;

  v_total := case p_status
    when 'new' then greatest(1, public.waiting_minutes() - v_elapsed) + v_kitchen + v_travel
    when 'confirmed' then greatest(2, v_kitchen - v_elapsed) + v_travel
    when 'preparing' then greatest(2, v_kitchen - v_elapsed) + v_travel
    when 'delivering' then greatest(1, v_travel - v_elapsed)
  end;

  if v_total is null then
    return null;
  end if;

  -- A band a quarter as wide as the guess, at least four minutes; past ten minutes both ends are
  -- rounded to five, the way people say times.
  v_spread := greatest(4, v_total * 0.25);
  v_low := greatest(1, v_total - v_spread / 2);
  v_high := v_total + v_spread / 2;
  if v_low >= 10 then v_low := round(v_low / 5.0) * 5; end if;
  if v_high >= 10 then v_high := round(v_high / 5.0) * 5; end if;
  if v_high <= v_low then v_high := v_low + 5; end if;

  return json_build_object('minutes', round(v_total), 'low', v_low, 'high', v_high);
end
$$;

-- For the checkout: the items picked so far and the hole, if one is chosen yet. Every order
-- still waiting or in the kitchen is ahead of it.
create or replace function public.estimate_order(p_item_ids text[], p_hole integer)
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select public.estimate_range(
    array(select distinct m.category_id from public.menu_items as m where m.id = any (p_item_ids)),
    p_hole,
    (select count(*)::integer
       from public.orders
      where status in ('new', 'confirmed', 'preparing')
        and created_at > now() - interval '1 day'),
    'new',
    now()
  )
$$;

-- For the phone that placed the order, by its id like order_status(). Null once it is delivered
-- or cancelled, or when there is no such order. The orders ahead of it are those placed before
-- it that are still waiting or in the kitchen.
create or replace function public.order_estimate(p_id uuid)
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select public.estimate_range(
    array(select distinct m.category_id
            from public.order_items as i
            join public.menu_items as m on m.id = i.item_id
           where i.order_id = o.id),
    o.hole,
    (select count(*)::integer
       from public.orders as other
      where other.status in ('new', 'confirmed', 'preparing')
        and other.created_at < o.created_at
        and other.created_at > now() - interval '1 day'),
    o.status,
    coalesce(
      case o.status
        when 'new' then o.created_at
        when 'delivering' then (select max(e.at) from public.order_events as e
                                 where e.order_id = o.id and e.status = 'delivering')
        else (select min(e.at) from public.order_events as e
               where e.order_id = o.id and e.status = 'confirmed')
      end,
      o.updated_at)
  )
  from public.orders as o
  where o.id = p_id and o.status not in ('delivered', 'cancelled')
$$;


-- 5. Who may call what. The workings stay private; guests get the two estimates, admins busy mode.

revoke all on function public.set_busy_mode(integer) from public, anon, authenticated;
revoke all on function public.busy_minutes_now() from public, anon, authenticated;
revoke all on function public.default_kitchen_minutes(text) from public, anon, authenticated;
revoke all on function public.order_step_times() from public, anon, authenticated;
revoke all on function public.kitchen_samples() from public, anon, authenticated;
revoke all on function public.kitchen_base_minutes() from public, anon, authenticated;
revoke all on function public.minutes_per_order_ahead() from public, anon, authenticated;
revoke all on function public.waiting_minutes() from public, anon, authenticated;
revoke all on function public.travel_minutes(integer) from public, anon, authenticated;
revoke all on function public.estimate_range(text[], integer, integer, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.estimate_order(text[], integer) from public, anon, authenticated;
revoke all on function public.order_estimate(uuid) from public, anon, authenticated;

grant execute on function public.estimate_order(text[], integer) to anon, authenticated;
grant execute on function public.order_estimate(uuid) to anon, authenticated;
grant execute on function public.set_busy_mode(integer) to authenticated;
