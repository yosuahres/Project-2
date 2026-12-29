import { beforeEach, describe, expect, it, vi } from 'vitest'

// Which page each kind of login ends up on. `rows` stands in for the two tables.
const rows = vi.hoisted(() => ({ user: null, menu_admins: null, delivery_runners: null }))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: rows.user && { user: rows.user } } }),
      signOut: async () => {},
    },
    from: (table) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: rows[table] }) }) }),
    }),
  },
}))

const { runner, signOut, staffGuard } = await import('../auth')

const to = (name, meta = {}) => ({ name, fullPath: `/${name}`, matched: [{ meta }] })
const adminPage = to('admin-orders', { requiresAdmin: true })
const deliveryPage = to('delivery', { requiresRunner: true })
const loginPage = to('admin-login')

const signInAs = (tables) => Object.assign(rows, { user: { id: 'u' } }, tables)

beforeEach(async () => {
  Object.assign(rows, { user: null, menu_admins: null, delivery_runners: null })
  await signOut()
})

describe('staffGuard', () => {
  it('asks a stranger to sign in, and leaves guest pages alone', async () => {
    expect(await staffGuard(to('menu'))).toBe(true)
    expect(await staffGuard(loginPage)).toBe(true)
    expect(await staffGuard(adminPage)).toMatchObject({ name: 'admin-login' })
    expect(await staffGuard(deliveryPage)).toEqual({
      name: 'admin-login',
      query: { next: '/delivery' },
    })
  })

  it('keeps a runner on the delivery page', async () => {
    signInAs({ delivery_runners: { user_id: 'u', name: 'Andi' } })
    expect(await staffGuard(deliveryPage)).toBe(true)
    expect(runner.value).toEqual({ id: 'u', name: 'Andi' })
    expect(await staffGuard(adminPage)).toEqual({ name: 'delivery' })
    expect(await staffGuard(loginPage)).toEqual({ name: 'delivery' })
  })

  it('keeps an admin who does not deliver in the admin', async () => {
    signInAs({ menu_admins: { user_id: 'u' } })
    expect(await staffGuard(adminPage)).toBe(true)
    expect(await staffGuard(deliveryPage)).toEqual({ name: 'admin-orders' })
    expect(await staffGuard(loginPage)).toEqual({ name: 'admin-orders' })
  })
})
