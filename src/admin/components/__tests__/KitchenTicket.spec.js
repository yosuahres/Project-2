import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import KitchenTicket from '../KitchenTicket.vue'

const order = {
  order_no: 42,
  customer_name: 'Budi',
  hole: 7,
  note: 'Bring extra napkins',
  total: 175000,
  created_at: '2026-12-06T03:24:00Z',
  order_items: [
    { id: 1, name: 'Nasi Goreng', price: 80000, quantity: 2, note: 'no chili' },
    { id: 2, name: 'Es Teh', price: 15000, quantity: 1, note: '' },
  ],
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('the kitchen ticket', () => {
  it('sits directly in the body, where printing can show it alone', () => {
    mount(KitchenTicket, { props: { order }, attachTo: document.body })
    expect(document.querySelector('body > .kitchen-ticket')).not.toBeNull()
  })

  it('carries what the kitchen and the runner need, and no line prices', () => {
    mount(KitchenTicket, { props: { order }, attachTo: document.body })
    const text = document.querySelector('.kitchen-ticket').textContent.replace(/\s+/g, ' ')
    expect(text).toContain('#42')
    expect(text).toContain('HOLE 7')
    expect(text).toContain('Budi')
    const rows = [...document.querySelectorAll('.kitchen-ticket tr')].map((row) =>
      [...row.cells].map((cell) => cell.textContent.replace(/\s+/g, ' ').trim()),
    )
    expect(rows).toEqual([
      ['2×', 'Nasi Goreng » no chili'],
      ['1×', 'Es Teh'],
    ])
    expect(text).toContain('NOTE: Bring extra napkins')
    expect(text).toMatch(/Total\s*Rp 175\.000/)
    expect(text).not.toContain('80.000')
  })
})
