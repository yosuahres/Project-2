import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

// The delivery page with the database left out. Who may take what is tested against Postgres in
// supabase/tests.
const api = vi.hoisted(() => ({
  fetchOrders: vi.fn(),
  takeDelivery: vi.fn(),
  moveDelivery: vi.fn(),
  ring: null,
}))

vi.mock('@/admin/orders-api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchOrders: api.fetchOrders,
  takeDelivery: api.takeDelivery,
  moveDelivery: api.moveDelivery,
  watchOrderChanges: (onChange) => {
    api.ring = onChange
    return () => {}
  },
}))

const { default: DeliveryView } = await import('../DeliveryView.vue')
const { runner } = await import('@/admin/auth')
const { toasts } = await import('@/admin/toast')
const { DeliveryUnavailableError } = await import('@/admin/orders-api')

const anOrder = (order_no, overrides = {}) => ({
  id: `order-${order_no}`,
  order_no,
  customer_name: 'Budi',
  hole: 7,
  note: '',
  status: 'preparing',
  cancelled_by_guest: false,
  runner_id: null,
  runner_name: '',
  total: 80000,
  created_at: new Date().toISOString(),
  order_items: [{ id: order_no, name: 'Nasi Goreng', price: 80000, quantity: 1, note: '' }],
  ...overrides,
})
const mine = { status: 'delivering', runner_id: 'andi', runner_name: 'Andi' }

let wrapper

const mountWith = async (orders) => {
  api.fetchOrders.mockResolvedValue(orders)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'admin-login', component: { template: '<div />' } }],
  })
  wrapper = mount(DeliveryView, { global: { plugins: [router] } })
  await flushPromises()
}

const section = (id) => wrapper.find(`section[aria-labelledby="${id}"]`)
const button = (text) => wrapper.findAll('button').find((found) => found.text() === text)
const messages = () => toasts.map((toast) => toast.message).join('\n')

beforeEach(() => {
  runner.value = { id: 'andi', name: 'Andi' }
})

afterEach(() => {
  wrapper.unmount()
  toasts.splice(0)
  vi.clearAllMocks()
})

describe('the delivery page', () => {
  it('sorts orders into yours, free to take, and other runners’', async () => {
    await mountWith([
      anOrder(1, mine),
      anOrder(2),
      anOrder(3, { status: 'delivering' }),
      anOrder(4, { status: 'delivering', runner_id: 'rudi', runner_name: 'Rudi' }),
    ])
    expect(section('mine').text()).toContain('#1')
    expect(section('available').text()).toContain('#2')
    expect(section('available').text()).toContain('#3')
    expect(section('available').text()).not.toContain('#4')
    expect(section('others').text()).toContain('Rudi')
  })

  it('takes an order, then marks it delivered', async () => {
    await mountWith([anOrder(1)])
    api.fetchOrders.mockResolvedValue([anOrder(1, mine)])
    await button('Pick up and deliver').trigger('click')
    await flushPromises()
    expect(api.takeDelivery).toHaveBeenCalledWith('order-1')
    expect(section('mine').text()).toContain('Hole 7')

    api.fetchOrders.mockResolvedValue([anOrder(1, { ...mine, status: 'delivered' })])
    await button('Delivered').trigger('click')
    await flushPromises()
    expect(api.moveDelivery).toHaveBeenCalledWith('order-1', 'delivered')
    expect(section('mine').exists()).toBe(false)
    expect(section('finished').text()).toContain('#1')
  })

  it('says so when another runner was faster, and shows who has it', async () => {
    await mountWith([anOrder(1)])
    api.takeDelivery.mockRejectedValueOnce(new DeliveryUnavailableError())
    api.fetchOrders.mockResolvedValue([
      anOrder(1, { status: 'delivering', runner_id: 'rudi', runner_name: 'Rudi' }),
    ])
    await button('Pick up and deliver').trigger('click')
    await flushPromises()
    expect(messages()).toContain('taken by someone else')
    expect(section('others').text()).toContain('Rudi')
  })

  it('announces new work and a cancelled delivery, but not what was there already', async () => {
    await mountWith([anOrder(1, mine)])
    expect(messages()).toBe('')
    api.fetchOrders.mockResolvedValue([anOrder(1, { ...mine, status: 'cancelled' }), anOrder(2)])
    api.ring()
    await flushPromises()
    expect(messages()).toContain('Order #1 for hole 7 was cancelled.')
    expect(messages()).toContain('Order #2 for hole 7 needs a runner.')
  })
})
