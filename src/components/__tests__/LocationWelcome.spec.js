import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import LocationSheet from '../LocationSheet.vue'
import LocationWelcome from '../LocationWelcome.vue'

const usePhone = (getCurrentPosition, permission = 'prompt') =>
  vi.stubGlobal('navigator', {
    ...navigator,
    geolocation: { getCurrentPosition },
    permissions: { query: async () => ({ state: permission }) },
  })

const openMenu = async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:lang', component: { template: '<div />' } }],
  })
  await router.push('/en')
  const wrapper = mount(LocationWelcome, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper.findComponent(LocationSheet)
}

beforeEach(() => sessionStorage.clear())
afterEach(() => vi.unstubAllGlobals())

it('asks as the menu opens, then again after a no, then leaves the guest alone', async () => {
  usePhone((found, refused) => refused({ code: 1 }))
  const sheet = await openMenu()
  expect(sheet.props()).toMatchObject({ open: true, isRetry: false })

  sheet.vm.$emit('share')
  await flushPromises()
  expect(sheet.props()).toMatchObject({ open: true, isRetry: true })

  sheet.vm.$emit('skip')
  await flushPromises()
  expect(sheet.props('open')).toBe(false)
  expect((await openMenu()).props('open')).toBe(false)
})

it('closes once the phone shares where it is', async () => {
  usePhone((found) => found({ coords: { latitude: 1.136, longitude: 103.962, accuracy: 12 } }))
  const sheet = await openMenu()
  sheet.vm.$emit('share')
  await flushPromises()
  expect(sheet.props('open')).toBe(false)
})

it('does not ask when the phone already allows it', async () => {
  usePhone(() => {}, 'granted')
  expect((await openMenu()).props('open')).toBe(false)
})
