-- Who is delivering each order, and a page of their own for the people who do it.
--
--   delivery_runners   the logins that deliver orders, and the name to show for each
--   orders.runner_*    who took the order out
--
-- A runner signs in at /delivery, sees the orders being prepared, and takes one when they pick it
-- up: that sends it out with their name on it, which the front office and the guest both see. One
-- order has one runner; when two tap at once, the first gets it and the other is told.
--
-- Runners see only orders they could take or have taken, from the last day, and change them only
-- through the two functions below. Like menu_admins, they are added by hand in the SQL editor
-- (see the README). A login can be both an admin and a runner.
--
-- Run in the SQL editor, after 0005_order_estimates.sql. Safe to re-run. Re-running 0004 on its
-- own puts back an order_status() without the runner's name; run this one again after it.


-- 1. The runners.

create table if not exists public.delivery_runners (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  -- Shown to the front office and to the guest: a first name is enough.
  name       text not null check (btrim(name) <> '' and char_length(name) <= 40),
  created_at timestamptz not null default now()
);

create or replace function public.is_delivery_runner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.delivery_runners where user_id = (select auth.uid())
  )
$$;

alter table public.delivery_runners enable row level security;
revoke all on public.delivery_runners from anon, authenticated;
grant select on public.delivery_runners to authenticated;

drop policy if exists "runners see themselves" on public.delivery_runners;
create policy "runners see themselves" on public.delivery_runners
  for select to authenticated using (user_id = (select auth.uid()));


-- 2. Who has each order. The name is copied, like an item's, so an old order still says who
-- brought it after that runner has left.

alter table public.orders
  add column if not exists runner_id uuid references auth.users (id) on delete set null;
alter table public.orders
  add column if not exists runner_name text not null default '';

-- An order moved back to the kitchen, by its runner or the front office, is nobody's again.
create or replace function public.clear_order_runner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('new', 'confirmed', 'preparing') then
    new.runner_id := null;
    new.runner_name := '';
  end if;
  return new;
end
$$;

drop trigger if exists clear_order_runner on public.orders;
create trigger clear_order_runner before update of status on public.orders
  for each row execute function public.clear_order_runner();


-- 3. What runners may read. These add to the "admins read" policies.

drop policy if exists "runners read" on public.orders;
create policy "runners read" on public.orders
  for select to authenticated
  using (
    (select public.is_delivery_runner())
    and created_at > now() - interval '1 day'
    and (status in ('preparing', 'delivering') or runner_id = (select auth.uid()))
  );

-- The lines of whichever orders the policy above lets them see.
drop policy if exists "runners read" on public.order_items;
create policy "runners read" on public.order_items
  for select to authenticated
  using (
    (select public.is_delivery_runner())
    and exists (select 1 from public.orders as o where o.id = order_id)
  );


-- 4. What runners may do. Refusals, as codes:
--
--   not_allowed            not a runner
--   delivery_unavailable   someone else has it, or it was moved on or cancelled meanwhile

-- Takes an order that is being prepared, or that the front office sent out with nobody's name on.
create or replace function public.take_delivery(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  select name into v_name from public.delivery_runners where user_id = auth.uid();
  if not found then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  update public.orders
     set status = 'delivering', runner_id = auth.uid(), runner_name = btrim(v_name)
   where id = p_id
     and (status = 'preparing' or (status = 'delivering' and runner_id is null));

  if not found then
    raise exception 'delivery_unavailable';
  end if;
end
$$;

-- Moves the runner's own order: 'delivered' when handed over, 'preparing' to give it back, and
-- 'delivering' to undo a delivered tapped by mistake.
create or replace function public.move_delivery(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_delivery_runner() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  update public.orders
     set status = p_status
   where id = p_id
     and runner_id = auth.uid()
     and (status, p_status) in (
       ('delivering', 'delivered'), ('delivering', 'preparing'), ('delivered', 'delivering')
     );

  if not found then
    raise exception 'delivery_unavailable';
  end if;
end
$$;

revoke all on function public.is_delivery_runner() from public, anon, authenticated;
revoke all on function public.take_delivery(uuid) from public, anon, authenticated;
revoke all on function public.move_delivery(uuid, text) from public, anon, authenticated;
grant execute on function public.is_delivery_runner() to authenticated;
grant execute on function public.take_delivery(uuid) to authenticated;
grant execute on function public.move_delivery(uuid, text) to authenticated;


-- 5. The guest's view of their order, as in 0004 with the runner's name added.

create or replace function public.order_status(p_id uuid)
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select json_build_object(
    'id', o.id,
    'order_no', o.order_no,
    'customer_name', o.customer_name,
    'hole', o.hole,
    'note', o.note,
    'status', o.status,
    'cancelled_by_guest', o.cancelled_by_guest,
    'runner_name', o.runner_name,
    'total', o.total,
    'created_at', o.created_at,
    'updated_at', o.updated_at,
    'items', (
      select coalesce(
               -- item_id lets the phone order the same again; null once the item is deleted.
               json_agg(json_build_object('item_id', i.item_id, 'name', i.name, 'price', i.price,
                                          'quantity', i.quantity, 'note', i.note)
                        order by i.id),
               '[]'::json)
        from public.order_items as i
       where i.order_id = o.id
    )
  )
  from public.orders as o
  where o.id = p_id
$$;
