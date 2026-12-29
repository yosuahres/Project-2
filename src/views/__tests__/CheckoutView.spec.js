import { flushPromises, mount } from '@vue/test-utils'
import { computed } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Sending an order with the phone's position. Whether that position is at the resort is decided,
// and tested, in the database.
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: true, supabase: { rpc } }))

vi.mock('@/data/menu-store', () => ({
  refreshMenu: vi.fn(),
  useMenu: () => ({
    menuCategories: computed(() => [
      { id: 'rice', items: [{ id: 'hf-3', name: 'Nasi Goreng', price: 80000, isSoldOut: false }] },
    ]),
  }),
}))

const { default: CheckoutView } = await import('../CheckoutView.vue')
const { default: LocationSheet } = await import('@/components/LocationSheet.vue')
const { useCart } = await import('@/data/cart')
const { orderDraft } = await import('@/data/orders')

const Empty = { template: '<div />' }

const mountCheckout = async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/:lang', name: 'menu', component: Empty },
      { path: '/:lang/checkout', name: 'checkout', component: Empty },
      { path: '/:lang/order/:id', name: 'order', component: Empty },
    ],
  })
  await router.push('/en/checkout')
  const wrapper = mount(CheckoutView, { global: { plugins: [router] } })
  await flushPromises()
  await wrapper.find('input[name="name"]').setValue('Budi')
  return { wrapper, router }
}

const usePhone = (getCurrentPosition) =>
  vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } })

const sentOrder = () => rpc.mock.calls.find(([fn]) => fn === 'place_order')?.[1]

beforeEach(() => {
  localStorage.clear()
  useCart().clear()
  useCart().add('hf-3')
  orderDraft.hole = 7
  rpc.mockImplementation(async (fn) =>
    fn === 'place_order'
      ? { data: { id: 'order-1', order_no: 42 }, error: null }
      : { data: null, error: null },
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('sending an order', () => {
  it('sends where the phone is', async () => {
    usePhone((found) => found({ coords: { latitude: 1.136, longitude: 103.962, accuracy: 12 } }))
    const { wrapper, router } = await mountCheckout()
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(sentOrder()).toMatchObject({ p_lat: 1.136, p_lng: 103.962, p_accuracy_m: 12 })
    expect(router.currentRoute.value.name).toBe('order')
  })

  it('asks again when the guest will not share it, and sends without only if they say so', async () => {
    usePhone((found, refused) => refused({ code: 1 }))
    const { wrapper, router } = await mountCheckout()
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    const sheet = wrapper.findComponent(LocationSheet)
    expect(sheet.props('open')).toBe(true)
    expect(sentOrder()).toBeUndefined()

    sheet.vm.$emit('share')
    await flushPromises()
    expect(sheet.props('open')).toBe(true)
    expect(sentOrder()).toBeUndefined()

    sheet.vm.$emit('skip')
    await flushPromises()

    expect(sentOrder()).toMatchObject({ p_lat: null, p_lng: null, p_accuracy_m: null })
    expect(router.currentRoute.value.name).toBe('order')
  })

  it('sends as soon as a second try finds the phone', async () => {
    usePhone((found, refused) => refused({ code: 1 }))
    const { wrapper } = await mountCheckout()
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    usePhone((found) => found({ coords: { latitude: 1.136, longitude: 103.962, accuracy: 12 } }))
    wrapper.findComponent(LocationSheet).vm.$emit('share')
    await flushPromises()
    expect(sentOrder()).toMatchObject({ p_lat: 1.136 })
  })

  it('says why an order from elsewhere is refused, and keeps it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    usePhone((found) => found({ coords: { latitude: 1.29, longitude: 103.85, accuracy: 12 } }))
    rpc.mockImplementation(async (fn) =>
      fn === 'place_order'
        ? { data: null, error: { message: 'outside_resort' } }
        : { data: null, error: null },
    )
    const { wrapper } = await mountCheckout()
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').text()).toContain('at Indah Puri')
    expect(useCart().lines.value).toHaveLength(1)
  })
})
