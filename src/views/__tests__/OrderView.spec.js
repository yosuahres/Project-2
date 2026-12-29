import { flushPromises, mount } from '@vue/test-utils'
import { computed } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The order page with the database and menu left out: what the guest sees, and what each tap
// asks for. The rules themselves (only a new order, only by its id) are tested against Postgres
// in supabase/tests.
const orders = vi.hoisted(() => ({
  fetchOrder: vi.fn(),
  cancelOrder: vi.fn(),
  fetchEstimate: vi.fn(),
}))

vi.mock('@/data/orders', async (importOriginal) => ({
  ...(await importOriginal()),
  canOrder: true,
  fetchOrder: orders.fetchOrder,
  cancelOrder: orders.cancelOrder,
  fetchEstimate: orders.fetchEstimate,
}))

const item = (id, name, price, isSoldOut = false) => ({ id, name, price, isSoldOut })

vi.mock('@/data/menu-store', () => ({
  useMenu: () => ({
    status: computed(() => 'ready'),
    menuCategories: computed(() => [
      {
        id: 'rice',
        items: [item('hf-3', 'Nasi Goreng', 80000), item('dr-1', 'Es Teh', 15000, true)],
      },
    ]),
    outlet: computed(() => ({ phone: '+62 778 000' })),
  }),
}))

const { default: OrderView } = await import('../OrderView.vue')
const { useCart } = await import('@/data/cart')

const Empty = { template: '<div />' }

const anOrder = (overrides = {}) => ({
  id: 'order-1',
  orderNo: 42,
  name: 'Budi',
  hole: 7,
  note: '',
  status: 'new',
  cancelledByGuest: false,
  total: 175000,
  createdAt: new Date().toISOString(),
  items: [
    { itemId: 'hf-3', name: 'Nasi Goreng', price: 80000, quantity: 2, note: 'no chili' },
    { itemId: 'dr-1', name: 'Es Teh', price: 15000, quantity: 1, note: '' },
  ],
  ...overrides,
})

const mountAt = async (order, estimate = null) => {
  orders.fetchOrder.mockResolvedValue(order)
  orders.fetchEstimate.mockResolvedValue(estimate)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:lang/menu', name: 'menu', component: Empty },
      { path: '/:lang/order', name: 'checkout', component: Empty },
      { path: '/:lang/order/:id', name: 'order', component: OrderView },
    ],
  })
  router.push('/en/order/order-1')
  await router.isReady()
  const wrapper = mount(
    { template: '<RouterView />' },
    { global: { plugins: [router] }, attachTo: document.body },
  )
  await flushPromises()
  return { wrapper, router }
}

const buttonWithText = (text) =>
  [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === text)

beforeEach(() => {
  localStorage.clear()
  useCart().clear()
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('an order a runner has taken', () => {
  it('names the runner once there is one', async () => {
    const { wrapper } = await mountAt(anOrder({ status: 'delivering', runnerName: 'Andi' }))
    expect(wrapper.text()).toContain('Andi is bringing your order to hole 7.')
    wrapper.unmount()
    const { wrapper: unnamed } = await mountAt(anOrder({ status: 'delivering', runnerName: '' }))
    expect(unnamed.text()).toContain('Your order is on its way to hole 7.')
  })
})

describe('a new order', () => {
  it('can be called off after a second tap, and then says the guest did it', async () => {
    const { wrapper } = await mountAt(anOrder())
    expect(wrapper.text()).not.toContain('Order again')

    buttonWithText('Cancel order').click()
    await flushPromises()
    expect(document.body.textContent).toContain('Cancel order #42?')
    expect(orders.cancelOrder).not.toHaveBeenCalled()

    orders.cancelOrder.mockResolvedValue(anOrder({ status: 'cancelled', cancelledByGuest: true }))
    buttonWithText('Yes, cancel order').click()
    await flushPromises()

    expect(orders.cancelOrder).toHaveBeenCalledWith('order-1')
    expect(wrapper.text()).toContain('You cancelled this order.')
    expect(buttonWithText('Cancel order')).toBeUndefined()
    // Over now, so it can go straight back in the cart to be changed and sent again.
    expect(wrapper.text()).toContain('Order again')
  })

  it('explains, with the number to call, when the front office got there first', async () => {
    const { OrderError } = await import('@/data/orders')
    const { wrapper } = await mountAt(anOrder())
    orders.cancelOrder.mockRejectedValue(new OrderError('order_not_cancellable'))
    orders.fetchOrder.mockResolvedValue(anOrder({ status: 'confirmed' }))

    buttonWithText('Cancel order').click()
    await flushPromises()
    buttonWithText('Yes, cancel order').click()
    await flushPromises()

    expect(wrapper.text()).toContain('can no longer be cancelled here')
    expect(wrapper.find('a[href="tel:+62 778 000"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('The front office has your order.')
    expect(buttonWithText('Cancel order')).toBeUndefined()
  })
})

describe('an order on its way', () => {
  it('says roughly when it will arrive', async () => {
    const { wrapper } = await mountAt(anOrder({ status: 'preparing' }), {
      minutes: 23,
      low: 20,
      high: 25,
    })
    expect(wrapper.text()).toContain('Arrives in about 20–25 min')
  })

  it('goes without when there is no estimate to be had', async () => {
    const { wrapper } = await mountAt(anOrder({ status: 'preparing' }), null)
    expect(wrapper.text()).not.toContain('Arrives in about')
  })

  it('drops the estimate once the guest calls the order off', async () => {
    const { wrapper } = await mountAt(anOrder(), { minutes: 23, low: 20, high: 25 })
    orders.cancelOrder.mockResolvedValue(anOrder({ status: 'cancelled', cancelledByGuest: true }))
    buttonWithText('Cancel order').click()
    await flushPromises()
    buttonWithText('Yes, cancel order').click()
    await flushPromises()
    expect(wrapper.text()).not.toContain('Arrives in about')
  })
})

describe('a confirmed order', () => {
  it('cannot be called off from the phone', async () => {
    await mountAt(anOrder({ status: 'preparing' }))
    expect(buttonWithText('Cancel order')).toBeUndefined()
  })
})

describe('a delivered order', () => {
  it('puts what can still be ordered back in the cart and opens it', async () => {
    const { wrapper, router } = await mountAt(anOrder({ status: 'delivered' }))
    expect(wrapper.text()).toContain('Not available right now, so left out: Es Teh.')

    buttonWithText('Order again').click()
    await flushPromises()

    const cart = useCart()
    expect(cart.quantityOf('hf-3')).toBe(2)
    expect(cart.quantityOf('dr-1')).toBe(0)
    expect(cart.lines.value[0].note).toBe('no chili')
    expect(router.currentRoute.value.name).toBe('checkout')
  })

  it('lets the menu offer it again rather than tracking it', async () => {
    localStorage.setItem(
      'indah-puri:last-order',
      JSON.stringify({ id: 'order-1', orderNo: 42, placedAt: Date.now(), isFinished: false }),
    )
    await mountAt(anOrder({ status: 'delivered' }))
    const { getLastOrder } = await import('@/data/orders')
    expect(getLastOrder()).toMatchObject({ id: 'order-1', isFinished: true })
  })
})
