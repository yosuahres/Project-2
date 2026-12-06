-- Orders placed from the course: a golfer picks items on their phone, says who they are and which
-- hole to bring it to, and the front office sees it in the admin and moves it along.
--
--   orders         one order: who, which hole, how far along it is
--   order_items    its lines, with the name and price as they were when ordered, and the guest's
--                  note for that item ("no ice")
--
-- Guests never touch these tables directly. They place an order through place_order(), which
-- takes the prices from the menu rather than from the phone, and follow it through
-- order_status(), which needs the order's id: a random uuid only the phone that ordered knows.
-- The same id lets that phone call off its order with cancel_order(), but only while nobody at
-- the front office has picked it up yet. Admins read every order and may change its status,
-- nothing else, and hear about each new order, and each one a guest calls off, the moment it
-- happens.
--
-- Run in the SQL editor, after 0003_item_sold_out.sql. Safe to re-run.


-- 1. The tables.

create table if not exists public.orders (
  id            uuid primary key default gen_random_uuid(),
  -- The short number staff and guest both say out loud: "order 42".
  order_no      bigint generated always as identity unique,
  customer_name text not null check (btrim(customer_name) <> '' and char_length(customer_name) <= 60),
  hole          smallint not null check (hole between 1 and 18),
  note          text not null default '' check (char_length(note) <= 200),
  status        text not null default 'new'
                check (status in ('new', 'confirmed', 'preparing', 'delivering', 'delivered', 'cancelled')),
  -- Whole rupiah, like every price.
  total         integer not null check (total >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists orders_created_at on public.orders (created_at desc);

create table if not exists public.order_items (
  id       bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  -- Kept for reports; goes null if the item is later deleted from the menu.
  item_id  text references public.menu_items (id) on update cascade on delete set null,
  -- Copied at the time of ordering, so a later price change never rewrites an old order.
  name     text not null,
  price    integer not null check (price >= 0),
  quantity integer not null check (quantity between 1 and 20)
);

-- Added after the table first went out, so it is an alter rather than part of the create.
alter table public.order_items
  add column if not exists note text not null default '' check (char_length(note) <= 120);

create index if not exists order_items_order_id on public.order_items (order_id);

-- True when the guest called the order off from their phone rather than the front office
-- cancelling it. Only cancel_order() sets it; admins cannot.
alter table public.orders
  add column if not exists cancelled_by_guest boolean not null default false;

drop trigger if exists touch_updated_at on public.orders;
create trigger touch_updated_at before update on public.orders
  for each row execute function public.touch_updated_at();


-- 2. Who may do what: admins read orders and change their status. Nobody else reaches the tables.

alter table public.orders      enable row level security;
alter table public.order_items enable row level security;

revoke all on public.orders, public.order_items from anon, authenticated;
grant select on public.orders, public.order_items to authenticated;
grant update (status) on public.orders to authenticated;

drop policy if exists "admins read" on public.orders;
create policy "admins read" on public.orders
  for select to authenticated using ((select public.is_menu_admin()));

drop policy if exists "admins change status" on public.orders;
create policy "admins change status" on public.orders
  for update to authenticated
  using ((select public.is_menu_admin())) with check ((select public.is_menu_admin()));

drop policy if exists "admins read" on public.order_items;
create policy "admins read" on public.order_items
  for select to authenticated using ((select public.is_menu_admin()));


-- 3. Placing an order.
--
-- p_items is [{ "id": "hf-3", "quantity": 2, "note": "no chili" }, ...]; the note is optional
-- and cut to 120 characters. Names and prices come from menu_items, so a
-- phone cannot order at a price of its own. Refusals carry a short code as the message, which the
-- app turns into a sentence in the guest's language:
--
--   order_empty         nothing in the order
--   order_too_large     more than 40 different items, or more than 20 of one
--   items_unavailable   something is sold out, hidden or gone; DETAIL lists the item ids
--   too_many_orders     far more orders than a golf course produces; someone is flooding
--
-- Returns { "id": ..., "order_no": ... }.

create or replace function public.place_order(p_name text, p_hole integer, p_note text, p_items jsonb)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids        text[];
  v_quantities integer[];
  v_notes      text[];
  v_missing    text;
  v_order      public.orders;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'order_empty';
  end if;

  -- The same item listed twice counts once, with the quantities added up.
  select array_agg(item_id), array_agg(quantity), array_agg(note)
    into v_ids, v_quantities, v_notes
    from (
      select line->>'id' as item_id,
             sum((line->>'quantity')::integer)::integer as quantity,
             left(btrim(coalesce(max(line->>'note'), '')), 120) as note
        from jsonb_array_elements(p_items) as line
       group by 1
    ) as wanted;

  if array_length(v_ids, 1) > 40
     or exists (select 1 from unnest(v_quantities) as quantity
                 where quantity is null or quantity not between 1 and 20) then
    raise exception 'order_too_large';
  end if;

  if (select count(*) from public.orders where created_at > now() - interval '5 minutes') >= 30 then
    raise exception 'too_many_orders';
  end if;

  -- Only what a guest could order from the menu right now.
  select string_agg(coalesce(wanted.item_id, ''), ',')
    into v_missing
    from unnest(v_ids) as wanted (item_id)
   where not exists (
     select 1
       from public.menu_items as item
       join public.menu_categories as category on category.id = item.category_id
      where item.id = wanted.item_id
        and item.is_available
        and not item.is_sold_out
        and category.is_visible
   );

  if v_missing is not null then
    raise exception 'items_unavailable' using detail = v_missing;
  end if;

  insert into public.orders (customer_name, hole, note, total)
  select btrim(p_name), p_hole, btrim(coalesce(p_note, '')), sum(item.price * wanted.quantity)
    from unnest(v_ids, v_quantities) as wanted (item_id, quantity)
    join public.menu_items as item on item.id = wanted.item_id
  returning * into v_order;

  insert into public.order_items (order_id, item_id, name, price, quantity, note)
  select v_order.id, item.id, item.name, item.price, wanted.quantity, wanted.note
    from unnest(v_ids, v_quantities, v_notes) as wanted (item_id, quantity, note)
    join public.menu_items as item on item.id = wanted.item_id;

  return json_build_object('id', v_order.id, 'order_no', v_order.order_no);
end
$$;


-- 4. Following an order, for the phone that placed it. Null when there is no such order.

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


-- 5. Calling an order off, for the phone that placed it. Only a 'new' order: once the front office
-- has confirmed it the kitchen may have started, and the guest has to ask them instead. The check
-- and the change are one statement, so an admin confirming at the same moment wins or loses
-- cleanly, never both. Refusals, as codes like place_order's:
--
--   order_not_found        no such order
--   order_not_cancellable  the front office has already picked it up, or it is already over
--
-- Returns the order as order_status() gives it.

create or replace function public.cancel_order(p_id uuid)
returns json
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.orders
     set status = 'cancelled', cancelled_by_guest = true
   where id = p_id and status = 'new';

  if not found then
    if not exists (select 1 from public.orders where id = p_id) then
      raise exception 'order_not_found';
    end if;
    raise exception 'order_not_cancellable';
  end if;

  return public.order_status(p_id);
end
$$;

revoke all on function public.place_order(text, integer, text, jsonb) from public;
revoke all on function public.order_status(uuid) from public;
revoke all on function public.cancel_order(uuid) from public;
grant execute on function public.place_order(text, integer, text, jsonb) to anon, authenticated;
grant execute on function public.order_status(uuid) to anon, authenticated;
grant execute on function public.cancel_order(uuid) to anon, authenticated;


-- 6. Telling the admin straight away. Supabase's realtime service sends a change to orders to
-- every signed-in admin, filtered by the "admins read" policy above, so guests hear nothing. The
-- admin only takes it as a cue to fetch the list again.

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
  ) then
    alter publication supabase_realtime add table public.orders;
  end if;
end
$$;
