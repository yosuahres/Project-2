import { describe, expect, it } from 'vitest'
import { buildCartLines, splitReorder } from '@/data/cart'

const item = (id, price, isSoldOut = false) => ({ id, name: id, price, isSoldOut })

const categories = [
  { id: 'popular', items: [item('b', 20000)] },
  { id: 'rice', items: [item('a', 50000), item('b', 20000)] },
  { id: 'drinks', items: [item('c', 15000, true)] },
]

describe('buildCartLines', () => {
  it('prices each picked item from the menu, in menu order', () => {
    const lines = buildCartLines({ a: 2, b: 1 }, categories)
    expect(lines.map((line) => [line.item.id, line.quantity, line.subtotal])).toEqual([
      ['b', 1, 20000],
      ['a', 2, 100000],
    ])
  })

  it('carries the note typed for an item', () => {
    const lines = buildCartLines({ a: 1, b: 1 }, categories, { a: 'no chili' })
    expect(lines.map((line) => line.note)).toEqual(['', 'no chili'])
  })

  it('counts an item once even though "Most ordered" lists it a second time', () => {
    expect(buildCartLines({ b: 3 }, categories)).toHaveLength(1)
  })

  it('leaves out items that sold out or left the menu after they were picked', () => {
    expect(buildCartLines({ c: 1, gone: 2 }, categories)).toEqual([])
  })
})

describe('splitReorder', () => {
  const line = (itemId, name, quantity = 1, note = '') => ({ itemId, name, quantity, note })

  it('puts back what is still on the menu, with quantities and notes', () => {
    const { available, unavailable } = splitReorder(
      [line('a', 'A', 2, 'no chili'), line('b', 'B')],
      categories,
    )
    expect(available).toEqual([
      { itemId: 'a', quantity: 2, note: 'no chili' },
      { itemId: 'b', quantity: 1, note: '' },
    ])
    expect(unavailable).toEqual([])
  })

  it('names what sold out, left the menu or was deleted since', () => {
    const { available, unavailable } = splitReorder(
      [line('a', 'A'), line('c', 'Sold out'), line('gone', 'Gone'), line(null, 'Deleted')],
      categories,
    )
    expect(available.map((entry) => entry.itemId)).toEqual(['a'])
    expect(unavailable).toEqual(['Sold out', 'Gone', 'Deleted'])
  })
})
