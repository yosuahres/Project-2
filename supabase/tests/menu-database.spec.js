// @vitest-environment node
//
// A real Postgres, in this process, with every migration applied. The policies and constraints
// are the behaviour here, so mocking them would prove nothing. Supabase Auth is a stand-in.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { bundledMenuRows, bundledOutletRows } from '@/data/bundled-menu'

const MIGRATIONS = join(process.cwd(), 'supabase/migrations')

// The parts of Supabase the migrations lean on, including its habit of granting every new table
// to anon and authenticated, so the tests prove the migration narrows that.
const SUPABASE_STAND_IN = `
  create role anon nologin;
  create role authenticated nologin;

  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;

  grant usage on schema auth, public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;

  -- Supabase's realtime service listens to this publication; 0004 adds orders to it.
  create publication supabase_realtime;
`

let db

const applyMigrations = async () => {
  for (const file of readdirSync(MIGRATIONS).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
  }
}

const createUser = async (email) => {
  const { rows } = await db.query('insert into auth.users (email) values ($1) returning id', [
    email,
  ])
  return rows[0].id
}

// Runs `work` as a guest (no user id) or a signed-in user, with row level security applying.
const as = async (userId, work) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? ''])
  await db.exec(`set role ${userId ? 'authenticated' : 'anon'}`)
  try {
    return await work()
  } finally {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', '', false)")
  }
}

const asGuest = (work) => as(null, work)

const count = async (sql, params) => (await db.query(sql, params)).rows.length

let adminId
let staffId

beforeAll(async () => {
  db = await PGlite.create()
  await db.exec(SUPABASE_STAND_IN)
  await applyMigrations()

  adminId = await createUser('admin@test')
  staffId = await createUser('staff@test')
  await db.query('insert into public.menu_admins (user_id) values ($1)', [adminId])
})

describe('the seed', () => {
  it('holds the bundled menu exactly', async () => {
    const items = await db.query(
      `select id, category_id, name, price, sort_order, is_available, is_sold_out, popular_rank
         from public.menu_items order by id`,
    )
    const expected = [...bundledMenuRows.items].sort((a, b) => (a.id < b.id ? -1 : 1))
    expect(items.rows).toEqual(expected)

    const categories = await db.query(
      `select id, group_id, name_en, name_id, keywords, sort_order, is_visible
         from public.menu_categories order by group_id, sort_order`,
    )
    expect(categories.rows).toHaveLength(bundledMenuRows.categories.length)
    expect(categories.rows.find((row) => row.id === 'beer').keywords).toEqual(['beer', 'bir'])
  })

  it('holds the outlet and a week of hours', async () => {
    const { rows } = await db.query('select name, address, phone, maps_url from public.outlet')
    expect(rows).toEqual([bundledOutletRows.outlet])
    expect(await count('select 1 from public.outlet_hours')).toBe(7)
  })

  it('can be run again without duplicating or undoing anything', async () => {
    await db.query("update public.menu_items set price = 1 where id = 'hf-3'")
    await applyMigrations()
    const { rows } = await db.query("select price from public.menu_items where id = 'hf-3'")
    expect(rows[0].price).toBe(1)
    expect(await count('select 1 from public.menu_items')).toBe(bundledMenuRows.items.length)
    await db.query("update public.menu_items set price = 80000 where id = 'hf-3'")
  })
})

describe('guests', () => {
  it('read the shown menu', async () => {
    const rows = await asGuest(() => count('select 1 from public.menu_items'))
    expect(rows).toBe(bundledMenuRows.items.length)
  })

  it('do not see hidden items or sections', async () => {
    await db.query("update public.menu_items set is_available = false where id = 'hf-3'")
    await db.query("update public.menu_categories set is_visible = false where id = 'beer'")

    expect(await asGuest(() => count("select 1 from public.menu_items where id = 'hf-3'"))).toBe(0)
    expect(
      await asGuest(() => count("select 1 from public.menu_categories where id = 'beer'")),
    ).toBe(0)

    await db.query("update public.menu_items set is_available = true where id = 'hf-3'")
    await db.query("update public.menu_categories set is_visible = true where id = 'beer'")
  })

  it('cannot change a price', async () => {
    await expect(
      asGuest(() => db.query("update public.menu_items set price = 1 where id = 'hf-3'")),
    ).rejects.toThrow(/permission denied/)
  })

  it('cannot add themselves as an admin', async () => {
    await expect(
      asGuest(() => db.query('insert into public.menu_admins (user_id) values ($1)', [staffId])),
    ).rejects.toThrow(/permission denied/)
  })
})

describe('a signed-in login that is not an admin', () => {
  it('changes nothing', async () => {
    const result = await as(staffId, () =>
      db.query("update public.menu_items set price = 1 where id = 'hf-3' returning id"),
    )
    expect(result.rows).toHaveLength(0)

    await expect(
      as(staffId, () =>
        db.query(
          "insert into public.menu_items (category_id, name, price) values ('rice', 'X', 1)",
        ),
      ),
    ).rejects.toThrow(/row-level security/)

    const deleted = await as(staffId, () =>
      db.query("delete from public.menu_items where id = 'hf-3' returning id"),
    )
    expect(deleted.rows).toHaveLength(0)
  })

  it('cannot make itself an admin', async () => {
    await expect(
      as(staffId, () =>
        db.query('insert into public.menu_admins (user_id) values ($1)', [staffId]),
      ),
    ).rejects.toThrow(/permission denied/)
  })

  it('sees no admin row, only its own', async () => {
    expect(await as(staffId, () => count('select 1 from public.menu_admins'))).toBe(0)
    expect(await as(adminId, () => count('select 1 from public.menu_admins'))).toBe(1)
  })
})

describe('an admin', () => {
  it('changes a price', async () => {
    const result = await as(adminId, () =>
      db.query("update public.menu_items set price = 85000 where id = 'hf-3' returning price"),
    )
    expect(result.rows).toEqual([{ price: 85000 }])
  })

  it('adds, hides and removes an item', async () => {
    const id = await as(adminId, async () => {
      const { rows } = await db.query(
        "insert into public.menu_items (category_id, name, price) values ('rice', 'Nasi Uduk', 50000) returning id",
      )
      await db.query('update public.menu_items set is_available = false where id = $1', [
        rows[0].id,
      ])
      return rows[0].id
    })

    // An admin still sees what guests no longer do.
    expect(
      await as(adminId, () => count('select 1 from public.menu_items where id = $1', [id])),
    ).toBe(1)
    expect(await asGuest(() => count('select 1 from public.menu_items where id = $1', [id]))).toBe(
      0,
    )

    const deleted = await as(adminId, () =>
      db.query('delete from public.menu_items where id = $1 returning id', [id]),
    )
    expect(deleted.rows).toHaveLength(1)
  })

  it('marks an item sold out, which guests still see, flagged', async () => {
    const changed = await as(staffId, () =>
      db.query("update public.menu_items set is_sold_out = true where id = 'hf-5' returning id"),
    )
    expect(changed.rows).toHaveLength(0)

    await as(adminId, () =>
      db.query("update public.menu_items set is_sold_out = true where id = 'hf-5'"),
    )
    const { rows } = await asGuest(() =>
      db.query("select is_sold_out from public.menu_items where id = 'hf-5'"),
    )
    expect(rows).toEqual([{ is_sold_out: true }])
    await db.query("update public.menu_items set is_sold_out = false where id = 'hf-5'")
  })

  it('edits the outlet and its hours', async () => {
    await as(adminId, async () => {
      await db.query("update public.outlet set phone = '+620000' where id")
      await db.query('update public.outlet_hours set is_closed = true where day = 0')
    })
    const { rows } = await asGuest(() =>
      db.query(
        'select o.phone, h.is_closed from public.outlet o, public.outlet_hours h where h.day = 0',
      ),
    )
    expect(rows).toEqual([{ phone: '+620000', is_closed: true }])
  })

  it('cannot delete a section that still has items', async () => {
    await expect(
      as(adminId, () => db.query("delete from public.menu_categories where id = 'rice'")),
    ).rejects.toThrow(/foreign key/)
  })

  it('cannot save a negative price or an empty name', async () => {
    await expect(
      as(adminId, () => db.query("update public.menu_items set price = -1 where id = 'hf-3'")),
    ).rejects.toThrow(/check constraint/)
    await expect(
      as(adminId, () => db.query("update public.menu_items set name = '  ' where id = 'hf-3'")),
    ).rejects.toThrow(/check constraint/)
  })

  it('cannot add a second outlet', async () => {
    await expect(
      as(adminId, () => db.query("insert into public.outlet (id, name) values (false, 'Other')")),
    ).rejects.toThrow(/check constraint/)
  })

  it('stamps updated_at on change', async () => {
    await as(adminId, () =>
      db.query("update public.menu_items set price = 79000 where id = 'hf-5'"),
    )
    const { rows } = await db.query(
      "select updated_at > created_at as touched from public.menu_items where id = 'hf-5'",
    )
    expect(rows[0].touched).toBe(true)
  })
})

describe('ordering from the course', () => {
  const placeOrder = (items, { name = 'Budi', hole = 7, note = '' } = {}) =>
    db.query('select public.place_order($1, $2, $3, $4::jsonb) as placed', [
      name,
      hole,
      note,
      JSON.stringify(items),
    ])

  let placed

  it('lets a guest place an order, priced from the menu', async () => {
    const { rows } = await asGuest(() =>
      placeOrder(
        [
          { id: 'hf-3', quantity: 2, price: 1 },
          { id: 'hf-11', quantity: 1, note: '  extra sambal ' },
        ],
        { name: '  Budi ', note: 'No chili' },
      ),
    )
    placed = rows[0].placed
    expect(placed.order_no).toBeGreaterThan(0)

    const prices = await db.query(
      "select id, price from public.menu_items where id in ('hf-3', 'hf-11') order by id",
    )
    const [hf11, hf3] = prices.rows
    const order = await db.query('select * from public.orders where id = $1', [placed.id])
    expect(order.rows[0]).toMatchObject({
      customer_name: 'Budi',
      hole: 7,
      note: 'No chili',
      status: 'new',
      total: hf3.price * 2 + hf11.price,
    })
  })

  it('lets that guest follow the order by its id', async () => {
    const { rows } = await asGuest(() =>
      db.query('select public.order_status($1) as found', [placed.id]),
    )
    expect(rows[0].found).toMatchObject({ order_no: placed.order_no, status: 'new', hole: 7 })
    expect(rows[0].found.items.map((line) => line.quantity).sort()).toEqual([1, 2])
    expect(rows[0].found.items.map((line) => line.note).sort()).toEqual(['', 'extra sambal'])

    const unknown = await asGuest(() =>
      db.query("select public.order_status('00000000-0000-0000-0000-000000000000') as found"),
    )
    expect(unknown.rows[0].found).toBeNull()
  })

  it('keeps the orders themselves from guests and from logins that are not admins', async () => {
    await expect(asGuest(() => db.query('select 1 from public.orders'))).rejects.toThrow(
      /permission denied/,
    )
    await expect(
      asGuest(() =>
        db.query("insert into public.orders (customer_name, hole, total) values ('X', 1, 0)"),
      ),
    ).rejects.toThrow(/permission denied/)
    expect(await as(staffId, () => count('select 1 from public.orders'))).toBe(0)
    const changed = await as(staffId, () =>
      db.query("update public.orders set status = 'cancelled' returning id"),
    )
    expect(changed.rows).toHaveLength(0)
  })

  it('refuses sold-out, hidden and unknown items, naming them', async () => {
    await db.query("update public.menu_items set is_sold_out = true where id = 'hf-5'")
    await expect(
      asGuest(() =>
        placeOrder([
          { id: 'hf-3', quantity: 1 },
          { id: 'hf-5', quantity: 1 },
          { id: 'nope', quantity: 1 },
        ]),
      ),
    ).rejects.toMatchObject({
      message: 'items_unavailable',
      detail: expect.stringContaining('hf-5'),
    })
    await db.query("update public.menu_items set is_sold_out = false where id = 'hf-5'")
  })

  it('refuses an empty order, silly quantities and a hole that does not exist', async () => {
    await expect(asGuest(() => placeOrder([]))).rejects.toThrow('order_empty')
    await expect(asGuest(() => placeOrder([{ id: 'hf-3', quantity: 0 }]))).rejects.toThrow(
      'order_too_large',
    )
    await expect(asGuest(() => placeOrder([{ id: 'hf-3', quantity: 21 }]))).rejects.toThrow(
      'order_too_large',
    )
    await expect(
      asGuest(() => placeOrder([{ id: 'hf-3', quantity: 1 }], { hole: 19 })),
    ).rejects.toThrow(/check constraint/)
    await expect(
      asGuest(() => placeOrder([{ id: 'hf-3', quantity: 1 }], { name: '  ' })),
    ).rejects.toThrow(/check constraint/)
  })

  it('lets an admin see the order and move it along, but not rewrite it', async () => {
    const seen = await as(adminId, () =>
      db.query(
        `select o.status, count(i.id)::int as lines
           from public.orders o join public.order_items i on i.order_id = o.id
          where o.id = $1 group by o.status`,
        [placed.id],
      ),
    )
    expect(seen.rows).toEqual([{ status: 'new', lines: 2 }])

    const moved = await as(adminId, () =>
      db.query("update public.orders set status = 'confirmed' where id = $1 returning status", [
        placed.id,
      ]),
    )
    expect(moved.rows).toEqual([{ status: 'confirmed' }])

    await expect(
      as(adminId, () => db.query('update public.orders set total = 0 where id = $1', [placed.id])),
    ).rejects.toThrow(/permission denied/)
    await expect(
      as(adminId, () =>
        db.query("update public.orders set status = 'eaten' where id = $1", [placed.id]),
      ),
    ).rejects.toThrow(/check constraint/)
  })

  it('keeps the order as it was when a price changes or the item is deleted', async () => {
    const before = await db.query('select total from public.orders where id = $1', [placed.id])
    const { rows } = await db.query(
      "insert into public.menu_items (category_id, name, price) values ('rice', 'Nasi Test', 10000) returning id",
    )
    const extra = await asGuest(() => placeOrder([{ id: rows[0].id, quantity: 3 }]))
    await db.query('delete from public.menu_items where id = $1', [rows[0].id])
    const lines = await db.query(
      'select item_id, name, price, quantity, note from public.order_items where order_id = $1',
      [extra.rows[0].placed.id],
    )
    expect(lines.rows).toEqual([
      { item_id: null, name: 'Nasi Test', price: 10000, quantity: 3, note: '' },
    ])

    await db.query("update public.menu_items set price = price + 5000 where id = 'hf-3'")
    const after = await db.query('select total from public.orders where id = $1', [placed.id])
    expect(after.rows).toEqual(before.rows)
    await db.query("update public.menu_items set price = price - 5000 where id = 'hf-3'")
  })

  it('gives the phone the item ids, so it can order the same again', async () => {
    const { rows } = await asGuest(() =>
      db.query('select public.order_status($1) as found', [placed.id]),
    )
    expect(rows[0].found.items.map((line) => line.item_id).sort()).toEqual(['hf-11', 'hf-3'])
  })

  const cancelOrder = (id) => db.query('select public.cancel_order($1) as cancelled', [id])

  it('lets the guest call off a new order, and tells the admin it was them', async () => {
    const { rows } = await asGuest(() => placeOrder([{ id: 'hf-3', quantity: 1 }]))
    const { id } = rows[0].placed

    const cancelled = await asGuest(() => cancelOrder(id))
    expect(cancelled.rows[0].cancelled).toMatchObject({
      id,
      status: 'cancelled',
      cancelled_by_guest: true,
    })

    const seen = await as(adminId, () =>
      db.query('select status, cancelled_by_guest from public.orders where id = $1', [id]),
    )
    expect(seen.rows).toEqual([{ status: 'cancelled', cancelled_by_guest: true }])

    // Calling it off twice changes nothing and says why.
    await expect(asGuest(() => cancelOrder(id))).rejects.toThrow('order_not_cancellable')
  })

  it('refuses once the front office has the order, or when there is no such order', async () => {
    // `placed` was confirmed by the admin above.
    await expect(asGuest(() => cancelOrder(placed.id))).rejects.toThrow('order_not_cancellable')
    const { rows } = await db.query('select status from public.orders where id = $1', [placed.id])
    expect(rows).toEqual([{ status: 'confirmed' }])

    await expect(
      asGuest(() => cancelOrder('00000000-0000-0000-0000-000000000000')),
    ).rejects.toThrow('order_not_found')
  })

  it('does not let an admin pretend a guest cancelled', async () => {
    await expect(
      as(adminId, () =>
        db.query('update public.orders set cancelled_by_guest = true where id = $1', [placed.id]),
      ),
    ).rejects.toThrow(/permission denied/)
  })

  it('stops taking orders when they arrive far faster than a course could send them', async () => {
    const existing = await count('select 1 from public.orders')
    for (let n = existing; n < 30; n++) {
      await asGuest(() => placeOrder([{ id: 'hf-3', quantity: 1 }]))
    }
    await expect(asGuest(() => placeOrder([{ id: 'hf-3', quantity: 1 }]))).rejects.toThrow(
      'too_many_orders',
    )
  })
})

describe('keeping made-up orders out', () => {
  const COURSE = { lat: 1.13587, lng: 103.96194 }
  const SEKUPANG_TERMINAL = { lat: 1.1236, lng: 103.9266 }
  const PHONE = '11111111-1111-4111-8111-111111111111'

  const orderFrom = async ({ lat, lng, accuracy = 15, device = null } = {}) => {
    const { rows } = await asGuest(() =>
      db.query(
        `select public.place_order('Budi', 7, '', '[{"id": "hf-3", "quantity": 1}]'::jsonb,
                                   $1, $2, $3, $4) as placed`,
        [lat ?? null, lng ?? null, lat == null ? null : accuracy, device],
      ),
    )
    return rows[0].placed.id
  }
  const checkOf = async (id) =>
    (await db.query('select location_check from public.orders where id = $1', [id])).rows[0]
      .location_check
  const age = () => db.query("update public.orders set created_at = now() - interval '10 minutes'")

  // The tests above leave the five-minute limit used up.
  beforeAll(age)

  it('accepts an order from anywhere on the course, corners included', async () => {
    expect(await checkOf(await orderFrom(COURSE))).toBe('on_site')
    for (const lat of [1.1304, 1.1413]) {
      for (const lng of [103.9565, 103.9674]) {
        expect(await checkOf(await orderFrom({ lat, lng }))).toBe('on_site')
      }
    }
  })

  it('refuses one from elsewhere', async () => {
    await expect(orderFrom(SEKUPANG_TERMINAL)).rejects.toThrow('outside_resort')
    await expect(orderFrom({ lat: 1.29, lng: 103.85 })).rejects.toThrow('outside_resort')
  })

  it('marks one it cannot place as unverified instead of refusing it', async () => {
    expect(await checkOf(await orderFrom())).toBe('unverified')
    // An approximate location says too little, whichever side of the line it falls.
    expect(await checkOf(await orderFrom({ ...COURSE, accuracy: 5000 }))).toBe('unverified')
    expect(await checkOf(await orderFrom({ ...SEKUPANG_TERMINAL, accuracy: 5000 }))).toBe(
      'unverified',
    )
    expect(await checkOf(await orderFrom({ lat: 500, lng: 0 }))).toBe('unverified')
  })

  it('leaves no way around the check', async () => {
    const { rows } = await db.query("select pronargs from pg_proc where proname = 'place_order'")
    expect(rows).toEqual([{ pronargs: 8 }])
  })

  it('lets one phone have three unfinished orders', async () => {
    const first = await orderFrom({ ...COURSE, device: PHONE })
    await orderFrom({ ...COURSE, device: PHONE })
    await orderFrom({ ...COURSE, device: PHONE })
    await expect(orderFrom({ ...COURSE, device: PHONE })).rejects.toThrow('too_many_open_orders')

    await db.query("update public.orders set status = 'delivered' where id = $1", [first])
    await orderFrom({ ...COURSE, device: PHONE })
  })

  it('keeps taking orders from the course while unverified ones flood in', async () => {
    await age()
    for (let n = 0; n < 30; n++) await orderFrom()
    await expect(orderFrom()).rejects.toThrow('too_many_orders')
    expect(await checkOf(await orderFrom(COURSE))).toBe('on_site')
  })
})

describe('the history of each order', () => {
  it('records every status an order goes through, whoever moves it', async () => {
    const { rows } = await db.query(
      "insert into public.orders (customer_name, hole, total) values ('Sari', 4, 0) returning id",
    )
    const { id } = rows[0]
    await as(adminId, () =>
      db.query("update public.orders set status = 'confirmed' where id = $1", [id]),
    )
    // Not a change of status, so nothing to record.
    await as(adminId, () =>
      db.query("update public.orders set status = 'confirmed' where id = $1", [id]),
    )
    await db.query("update public.orders set status = 'cancelled' where id = $1", [id])

    const events = await as(adminId, () =>
      db.query('select status from public.order_events where order_id = $1 order by id', [id]),
    )
    expect(events.rows.map((row) => row.status)).toEqual(['new', 'confirmed', 'cancelled'])
  })

  it('is kept from guests and from logins that are not admins', async () => {
    await expect(asGuest(() => db.query('select 1 from public.order_events'))).rejects.toThrow(
      /permission denied/,
    )
    expect(await as(staffId, () => count('select 1 from public.order_events'))).toBe(0)
    await expect(
      as(adminId, () =>
        db.query(
          "insert into public.order_events (order_id, status) select id, 'x' from public.orders limit 1",
        ),
      ),
    ).rejects.toThrow(/permission denied/)
  })
})

describe('estimating how long an order takes', () => {
  const itemIn = {}
  const estimate = async (itemIds, hole) => {
    const { rows } = await asGuest(() =>
      db.query('select public.estimate_order($1, $2) as estimate', [itemIds, hole]),
    )
    return rows[0].estimate
  }

  // An order from the past, with each step `minutes` ago: { new: 600, confirmed: 597, ... }.
  const pastOrder = async ({ hole, itemIds, steps }) => {
    const statuses = Object.keys(steps)
    const { rows } = await db.query(
      `insert into public.orders (customer_name, hole, total, status, created_at)
       values ('Past', $1, 0, $2, now() - make_interval(mins => $3)) returning id`,
      [hole, statuses.at(-1), steps.new],
    )
    const { id } = rows[0]
    for (const itemId of itemIds) {
      await db.query(
        `insert into public.order_items (order_id, item_id, name, price, quantity)
         values ($1, $2, 'x', 0, 1)`,
        [id, itemId],
      )
    }
    await db.query('delete from public.order_events where order_id = $1', [id])
    for (const status of statuses) {
      await db.query(
        `insert into public.order_events (order_id, status, at)
         values ($1, $2, now() - make_interval(mins => $3))`,
        [id, status, steps[status]],
      )
    }
    return id
  }

  beforeAll(async () => {
    // Orders left waiting by the tests above would count as ahead of every new one.
    await db.query(
      "update public.orders set status = 'cancelled' where status not in ('delivered', 'cancelled')",
    )
    for (const category of ['juice', 'beer', 'rice', 'noodles']) {
      const { rows } = await db.query(
        'select id from public.menu_items where category_id = $1 order by id limit 1',
        [category],
      )
      itemIn[category] = rows[0].id
    }
  })

  it('starts from the defaults before there is any history', async () => {
    // Waiting 2 + kitchen 15 + travel 6.
    expect(await estimate([itemIn.rice], 5)).toEqual({ minutes: 23, low: 20, high: 25 })
    // Waiting 2 + drinks 3 + travel 6.
    expect((await estimate([itemIn.juice], 5)).minutes).toBe(11)
  })

  it('learns each step from the orders before, per category and per hole', async () => {
    // Ten drink orders to hole 3 and ten food orders, each with a drink, to hole 9, one at a
    // time: 3 minutes to confirm, 5 or 25 in the kitchen, 4 or 10 out to the hole.
    for (let n = 0; n < 10; n++) {
      const start = 2000 + n * 60
      await pastOrder({
        hole: 3,
        itemIds: [itemIn.juice],
        steps: { new: start, confirmed: start - 3, delivering: start - 8, delivered: start - 12 },
      })
      await pastOrder({
        hole: 9,
        itemIds: [itemIn.rice, itemIn.juice],
        steps: {
          new: start - 30,
          confirmed: start - 33,
          delivering: start - 58,
          delivered: start - 68,
        },
      })
    }

    // 3 + 5 + 4: the juice in the food orders waited for the food and does not count as slow.
    expect((await estimate([itemIn.juice], 3)).minutes).toBe(12)
    // 3 + 25 + 10.
    expect((await estimate([itemIn.rice, itemIn.juice], 9)).minutes).toBe(38)
    // Beer and noodles have no orders of their own yet, so their group's time stands in; a hole
    // with none uses every hole's: (4 + 10) / 2.
    expect((await estimate([itemIn.beer], 3)).minutes).toBe(12)
    expect((await estimate([itemIn.noodles], 12)).minutes).toBe(35)
    // No hole chosen yet: every hole's.
    expect((await estimate([itemIn.juice], null)).minutes).toBe(15)
  })

  it('adds time for each order the kitchen is already on', async () => {
    const waiting = []
    for (let n = 0; n < 2; n++) {
      const { rows } = await db.query(
        "insert into public.orders (customer_name, hole, total, status) values ('Ahead', 1, 0, 'confirmed') returning id",
      )
      waiting.push(rows[0].id)
    }
    // 12 + 2 orders ahead × 4 minutes each (the default, with nothing learned yet).
    expect((await estimate([itemIn.juice], 3)).minutes).toBe(20)
    await db.query("update public.orders set status = 'cancelled' where id = any($1)", [waiting])
  })

  it('adds busy mode while it is on, and lets only an admin turn it on', async () => {
    await expect(asGuest(() => db.query('select public.set_busy_mode(10)'))).rejects.toThrow(
      /permission denied/,
    )
    await expect(as(staffId, () => db.query('select public.set_busy_mode(10)'))).rejects.toThrow(
      'not_allowed',
    )

    const { rows } = await as(adminId, () => db.query('select public.set_busy_mode(10) as busy'))
    expect(rows[0].busy.busy_minutes).toBe(10)
    expect((await estimate([itemIn.juice], 3)).minutes).toBe(22)

    // Two hours on, it has turned itself off.
    await db.query("update public.order_settings set busy_until = now() - interval '1 minute'")
    expect((await estimate([itemIn.juice], 3)).minutes).toBe(12)
  })

  it('counts down as the order moves along, and stops once it is over', async () => {
    const orderEstimate = async (id) => {
      const { rows } = await asGuest(() =>
        db.query('select public.order_estimate($1) as estimate', [id]),
      )
      return rows[0].estimate
    }

    // Placed 1 minute ago: 2 of the 3 minutes' wait left, + 25 + 10.
    const placed = await pastOrder({ hole: 9, itemIds: [itemIn.rice], steps: { new: 1 } })
    expect((await orderEstimate(placed)).minutes).toBe(37)

    // Confirmed 10 minutes ago: 15 of the kitchen's 25 left, + 10. The order placed above is
    // ahead of it only while it is still waiting; it was placed after, so it is not.
    const cooking = await pastOrder({
      hole: 9,
      itemIds: [itemIn.rice],
      steps: { new: 13, confirmed: 10, preparing: 5 },
    })
    expect((await orderEstimate(cooking)).minutes).toBe(25)

    // Sent out 1 minute ago to hole 3: 3 of the 4 minutes left.
    const onTheWay = await pastOrder({
      hole: 3,
      itemIds: [itemIn.juice],
      steps: { new: 20, confirmed: 18, delivering: 1 },
    })
    expect(await orderEstimate(onTheWay)).toEqual({ minutes: 3, low: 1, high: 5 })

    // Running late is "nearly there", never a negative time.
    const late = await pastOrder({
      hole: 3,
      itemIds: [itemIn.juice],
      steps: { new: 40, confirmed: 38, delivering: 30 },
    })
    expect((await orderEstimate(late)).minutes).toBe(1)

    await db.query("update public.orders set status = 'delivered' where id = $1", [onTheWay])
    expect(await orderEstimate(onTheWay)).toBeNull()
    expect(await orderEstimate('00000000-0000-0000-0000-000000000000')).toBeNull()
  })
})

describe('delivering an order', () => {
  let andiId
  let rudiId

  const addOrder = async (status) => {
    const { rows } = await db.query(
      "insert into public.orders (customer_name, hole, total, status) values ('Sari', 4, 0, $1) returning id",
      [status],
    )
    await db.query(
      "insert into public.order_items (order_id, name, price, quantity) values ($1, 'Es Teh', 0, 1)",
      [rows[0].id],
    )
    return rows[0].id
  }
  const take = (userId, id) => as(userId, () => db.query('select public.take_delivery($1)', [id]))
  const move = (userId, id, status) =>
    as(userId, () => db.query('select public.move_delivery($1, $2)', [id, status]))
  const runnerOf = async (id) => {
    const { rows } = await db.query(
      'select status, runner_id, runner_name from public.orders where id = $1',
      [id],
    )
    return rows[0]
  }
  const sees = (userId, id) =>
    as(userId, () => count('select 1 from public.orders where id = $1', [id]))

  beforeAll(async () => {
    andiId = await createUser('andi@test')
    rudiId = await createUser('rudi@test')
    await db.query(
      "insert into public.delivery_runners (user_id, name) values ($1, 'Andi'), ($2, 'Rudi')",
      [andiId, rudiId],
    )
  })

  it('goes to the first runner who takes it, whose name the guest then sees', async () => {
    const id = await addOrder('preparing')
    await take(andiId, id)
    expect(await runnerOf(id)).toEqual({
      status: 'delivering',
      runner_id: andiId,
      runner_name: 'Andi',
    })
    await expect(take(rudiId, id)).rejects.toThrow('delivery_unavailable')
    await expect(move(rudiId, id, 'delivered')).rejects.toThrow('delivery_unavailable')

    const { rows } = await asGuest(() => db.query('select public.order_status($1) as found', [id]))
    expect(rows[0].found.runner_name).toBe('Andi')

    await move(andiId, id, 'delivered')
    expect(await runnerOf(id)).toMatchObject({ status: 'delivered', runner_name: 'Andi' })
    // A mistaken tap can be undone, and it is still theirs.
    await move(andiId, id, 'delivering')
    expect(await runnerOf(id)).toMatchObject({ status: 'delivering', runner_id: andiId })
  })

  it('can be taken after the front office sent it out with nobody on it', async () => {
    const id = await addOrder('preparing')
    await as(adminId, () =>
      db.query("update public.orders set status = 'delivering' where id = $1", [id]),
    )
    expect((await runnerOf(id)).runner_id).toBeNull()
    await take(rudiId, id)
    expect((await runnerOf(id)).runner_name).toBe('Rudi')
  })

  it('is nobody’s again once the runner or the front office puts it back', async () => {
    const id = await addOrder('preparing')
    const free = { status: 'preparing', runner_id: null, runner_name: '' }
    await take(andiId, id)
    await move(andiId, id, 'preparing')
    expect(await runnerOf(id)).toEqual(free)

    await take(rudiId, id)
    await as(adminId, () =>
      db.query("update public.orders set status = 'preparing' where id = $1", [id]),
    )
    expect(await runnerOf(id)).toEqual(free)
  })

  it('shows runners only orders to take, on the way, or their own', async () => {
    const waiting = await addOrder('new')
    const ready = await addOrder('preparing')
    const done = await addOrder('preparing')
    await take(andiId, done)
    await move(andiId, done, 'delivered')

    expect(await sees(andiId, waiting)).toBe(0)
    expect(await sees(andiId, ready)).toBe(1)
    expect(await sees(andiId, done)).toBe(1)
    expect(await sees(rudiId, done)).toBe(0)

    const lines = (userId, id) =>
      as(userId, () => count('select 1 from public.order_items where order_id = $1', [id]))
    expect(await lines(andiId, ready)).toBe(1)
    expect(await lines(rudiId, done)).toBe(0)
  })

  it('lets a runner do nothing else', async () => {
    const waiting = await addOrder('new')
    const mine = await addOrder('preparing')
    await expect(take(andiId, waiting)).rejects.toThrow('delivery_unavailable')
    await take(andiId, mine)
    await expect(move(andiId, mine, 'cancelled')).rejects.toThrow('delivery_unavailable')
    expect(
      await as(andiId, () =>
        count("update public.orders set status = 'cancelled' where id = $1 returning id", [mine]),
      ),
    ).toBe(0)
    await expect(
      as(andiId, () => db.query("update public.delivery_runners set name = 'Boss'")),
    ).rejects.toThrow(/permission denied/)
    expect(await as(andiId, () => count('select 1 from public.delivery_runners'))).toBe(1)
  })

  it('is refused to guests, other logins, and admins who are not runners', async () => {
    const id = await addOrder('preparing')
    await expect(asGuest(() => db.query('select public.take_delivery($1)', [id]))).rejects.toThrow(
      /permission denied/,
    )
    await expect(take(staffId, id)).rejects.toThrow('not_allowed')
    await expect(take(adminId, id)).rejects.toThrow('not_allowed')
    await expect(move(staffId, id, 'delivered')).rejects.toThrow('not_allowed')
    expect(await sees(staffId, id)).toBe(0)
  })
})
