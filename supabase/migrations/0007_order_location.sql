-- Keeping made-up orders out: nothing is paid in the app, so an order from someone who is not at
-- the resort costs the kitchen real food.
--
--   order_settings.site_*   where the resort is, and how far from its centre still counts
--   orders.location_check   'on_site', or 'unverified' when the phone would not or could not say
--   orders.device_id        a random id the phone made up, to limit its unfinished orders
--
-- place_order() now takes the phone's position. Clearly outside the resort is refused. Without a
-- usable position the order goes through marked 'unverified', because plenty of real golfers
-- have location turned off; the front office checks those before confirming. The position itself
-- is never stored. A phone can lie about where it is, so this stops casual pranks, not a
-- determined one.
--
-- Run in the SQL editor, after 0006_delivery.sql and before putting the new site live. The old
-- site keeps working against it, with its orders marked 'unverified'. Safe to re-run. Re-running
-- 0004 on its own brings back a place_order() without these checks; run this one again after it.


-- 1. Where the resort is: the middle of the course as outlined in OpenStreetMap (way 92029200).
-- Its farthest corner is about 860 m out; the rest is room for GPS being off. To change it:
--
--   update public.order_settings set site_lat = 1.13587, site_lng = 103.96194, site_radius_m = 1200;

alter table public.order_settings
  add column if not exists site_lat double precision not null default 1.13587
    check (site_lat between -90 and 90);
alter table public.order_settings
  add column if not exists site_lng double precision not null default 103.96194
    check (site_lng between -180 and 180);
alter table public.order_settings
  add column if not exists site_radius_m integer not null default 1200 check (site_radius_m > 0);


-- 2. What is kept with each order. Both are null on orders from before this.

alter table public.orders
  add column if not exists location_check text check (location_check in ('on_site', 'unverified'));
alter table public.orders
  add column if not exists device_id uuid;

create index if not exists orders_device_id on public.orders (device_id, created_at desc);


-- 3. 'on_site', 'outside' or 'unverified' for a position and how many metres it may be off.
-- Phones sharing only an approximate location can be off by kilometres: those prove nothing
-- either way, unless even the nearest place they could be is outside.

create or replace function public.check_order_location(
  p_lat double precision, p_lng double precision, p_accuracy_m double precision
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_site     public.order_settings;
  v_distance double precision;
begin
  if p_lat is null or p_lng is null or p_accuracy_m is null
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 or p_accuracy_m < 0 then
    return 'unverified';
  end if;

  select * into v_site from public.order_settings;
  if not found then
    return 'unverified';
  end if;

  -- Metres along the earth's surface (haversine).
  v_distance := 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(p_lat - v_site.site_lat) / 2), 2)
    + cos(radians(v_site.site_lat)) * cos(radians(p_lat))
      * power(sin(radians(p_lng - v_site.site_lng) / 2), 2)
  )));

  if v_distance - p_accuracy_m > v_site.site_radius_m then
    return 'outside';
  elsif v_distance <= v_site.site_radius_m and p_accuracy_m <= v_site.site_radius_m then
    return 'on_site';
  end if;
  return 'unverified';
end
$$;


-- 4. Placing an order, as in 0004 with the checks added. New refusals:
--
--   outside_resort         the phone is not at the resort
--   too_many_open_orders   this phone already has 3 orders on their way
--
-- The old version has to go: left in place, it would be a way around the checks.

drop function if exists public.place_order(text, integer, text, jsonb);

create or replace function public.place_order(
  p_name       text,
  p_hole       integer,
  p_note       text,
  p_items      jsonb,
  p_lat        double precision default null,
  p_lng        double precision default null,
  p_accuracy_m double precision default null,
  p_device_id  uuid default null
)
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
  v_location   text := public.check_order_location(p_lat, p_lng, p_accuracy_m);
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

  if v_location = 'outside' then
    raise exception 'outside_resort';
  end if;

  if p_device_id is not null then
    -- One at a time per phone, so orders sent at the same moment are all counted.
    perform pg_advisory_xact_lock(hashtextextended(p_device_id::text, 0));
    if (select count(*) from public.orders
         where device_id = p_device_id
           and status not in ('delivered', 'cancelled')
           and created_at > now() - interval '6 hours') >= 3 then
      raise exception 'too_many_open_orders';
    end if;
  end if;

  -- Counted apart, so someone flooding from elsewhere with their location off cannot use up the
  -- room of the guests who are really on the course.
  if (select count(*) from public.orders
       where created_at > now() - interval '5 minutes'
         and coalesce(location_check, 'unverified') = v_location) >= 30 then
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

  insert into public.orders (customer_name, hole, note, location_check, device_id, total)
  select btrim(p_name), p_hole, btrim(coalesce(p_note, '')), v_location, p_device_id,
         sum(item.price * wanted.quantity)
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

revoke all on function public.check_order_location(
  double precision, double precision, double precision
) from public, anon, authenticated;
revoke all on function public.place_order(
  text, integer, text, jsonb, double precision, double precision, double precision, uuid
) from public;
grant execute on function public.place_order(
  text, integer, text, jsonb, double precision, double precision, double precision, uuid
) to anon, authenticated;
