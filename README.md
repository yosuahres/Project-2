# Indah Puri menu

The restaurant menu and outlet information for Indah Puri Golf Resort, as a Vue site for guests'
phones, with an admin at `/admin` where staff change the menu, prices and opening hours.

```
guests' phones ──read──▶ Supabase (Postgres + Auth) ◀──read/write── /admin (staff sign in)
```

The menu lives in Supabase. Guests read it with the public anon key; row level security lets them
see only what is shown, and lets only the logins listed in `menu_admins` change anything.

## Setting up Supabase

1. Create a Supabase project.
2. In its SQL editor, run the files in `supabase/migrations/` in order: `0001_menu.sql`,
   `0002_menu_seed.sql`, `0003_item_sold_out.sql`, `0004_orders.sql`, `0005_order_estimates.sql`,
   `0006_delivery.sql`, `0007_order_location.sql`. The seed fills in the menu as it stood before
   the move (214 items in 18 sections), the outlet and its hours. All are safe to run again; the
   seed never overwrites a change made in the admin. When a new file is added later, run just that
   one.
3. **Authentication → Sign In / Providers**: turn off "Allow new users to sign up". Admins are
   invited, never self-registered. (Even with sign-ups on, a new login could not edit anything,
   but there is no reason to allow them.)
4. **Authentication → Users → Add user**: create a login for each person who will edit the menu.
5. Make each of them an admin, in the SQL editor:

   ```sql
   insert into public.menu_admins (user_id)
   select id from auth.users where email = 'name@example.com';
   ```

   To take access away: `delete from public.menu_admins where user_id = (select id from auth.users where email = '…');`

6. Create a login for each delivery person the same way (step 4), then add them with the name the
   front office and guests should see:

   ```sql
   insert into public.delivery_runners (user_id, name)
   select id, 'Andi' from auth.users where email = 'andi@example.com';
   ```

   To take access away: `delete from public.delivery_runners where user_id = (select id from auth.users where email = '…');`

7. Copy **Project Settings → API**: the project URL and the anon (or publishable) key into `.env`
   locally, and into the Vercel project's environment variables:

   ```
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_ANON_KEY=…
   ```

   Both end up in the browser by design. Never put the `service_role` key in a `VITE_` variable.

Without these two settings the site still runs, on the bundled copy of the menu in
`src/data/bundled-menu.js`, which is handy for local work. The admin then explains that Supabase is
not set up.

## The admin

`/admin` signs in with email and password and offers:

- **Orders**: orders sent from the course, newest arrivals announced with a chime and a count in
  the sidebar on every admin page. Each card shows the guest's name, hole, items, note and total,
  and one button that moves it on: New → Confirmed → Preparing → On the way → Delivered. **Back**
  undoes a wrong tap; **Cancel** cancels the order. The guest's phone shows each change within
  about ten seconds. The page lists the last 24 hours.
- **Menu Items**: every item with its price, section and status. Search, filter by section or
  status, add, edit, hide, delete. The **Available** switch marks an item sold out in one tap:
  guests still see it, greyed out and labelled "Sold out", until it is switched back. (Hiding an
  item, in its edit dialog, takes it off the menu altogether.) Picking one section lets you change the order of its items.
  An item can be listed under "Most ordered" by giving it a position; use real sales figures.
- **Setup → Sections**: the headings (Food, Drinks, …) and the sections under them (Rice, Beer, …),
  with their English and Indonesian names, search words, order and visibility.
- **Setup → Outlet & Hours**: name, phone, address, Google Maps link and each day's hours.

It is drawn to match the finance app (finance-apps), so staff who use both find the same layout.

Changes show on guests' phones the next time they open the menu. A phone that has opened it
before shows its saved copy first and swaps in the fresh one as soon as it arrives.

## Ordering from the course

With Supabase set up, each menu item has a **+** button. The guest picks items, opens the order
bar at the bottom, adds a note to any item or to the whole order, enters their name, taps the hole
they are on (1–18) and sends it. They land on
a page that follows the order (`/en/order/<id>`), and the menu links back to it for six hours.

- Prices are taken from the menu in the database, never from the phone, and are copied onto the
  order so later price changes don't alter it. Sold-out and hidden items are refused.
- Guests cannot read the orders table. A phone follows its own order by the order's id, a random
  uuid that only it was given.
- Nothing is paid in the app: the order says what to bring where, and the total to collect.
- The menu asks for the phone's location when it opens, once per visit, and once more if the guest
  says no. Sending an order asks again (`0007_order_location.sql`). Clearly outside the
  resort is refused. If the guest sends without a location, or it is too vague, the order goes through
  marked **Location not verified** in the admin: check with the guest or the course staff before
  confirming it. The position is used for the check and not stored. A location can be faked, so
  never start cooking an order that is still New.
- The resort is a circle, 1,200 m around the middle of the course. To move or resize it, in the
  SQL editor: `update public.order_settings set site_lat = 1.13587, site_lng = 103.96194, site_radius_m = 1200;`
- One phone can have three unfinished orders at a time (from the last six hours).
- As a guard against someone flooding the front office, no more than 30 orders are accepted in
  any five minutes, counted separately for verified and unverified ones.
- The number of holes is set in two places: the check on `orders.hole` in the migration and
  `HOLE_COUNT` in `src/data/orders.js`.
- A guest can cancel their own order while it is still new, and order the same again once it is
  over. The admin prints a kitchen ticket from each order card.
- Delivery estimates are learned from the order history (`0005_order_estimates.sql`): every
  status change is recorded, and the median time of each step over the last 30 days is used,
  per menu category for the kitchen and per hole for the runner, with defaults until there are
  10 orders to go on. Nothing is set per item. The front office's buttons are what it learns
  from, so they should be tapped when things actually happen. "Kitchen busy" on the Orders page
  adds 10–30 minutes to every estimate and turns itself off after two hours.

## Delivery

Delivery people open `/delivery` on their phones and sign in with their own login. The page shows
each order's hole, guest, items, notes and total, and chimes when there is something new to bring
out.

- Orders appear there once the front office taps **Start preparing**. **Pick up and deliver**
  moves the order to On the way with that runner's name on it; **Delivered** finishes it. **Give
  back** returns it to Preparing for someone else, and a mistaken Delivered can be undone.
- The name shows on the order's card in the admin, on the guest's order page, and to the other
  runners. If two tap at once, the first gets the order and the other is told.
- The front office can still tap **Send out** and **Mark delivered** itself. An order sent out that
  way has no name on it until a runner takes it.
- Runners see only the last day's orders that are being prepared, on the way, or their own, and
  cannot open the admin (`0006_delivery.sql`).

## Development

```sh
npm install
npm run dev        # http://localhost:5173, /admin for the admin
npm run test:unit  # menu building, search, and the database rules (in-process Postgres)
npm run lint
npm run build
```

`supabase/tests/menu-database.spec.js` applies the migrations to an in-process Postgres (PGlite)
and checks who may read and change what. Run it after any change to the migrations.

The `server/` folder is the old MySQL API from before Supabase. Nothing uses it any more.
