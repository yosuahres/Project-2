// What the guest has picked so far, shared between the menu rows, the bar at the bottom of the
// menu and the order sheet. Only item ids and quantities are kept (and saved on the phone, so a
// reload doesn't empty it), plus the note typed for an item; names and prices always come from the menu as it stands now.
import { computed, reactive } from 'vue'
import { useMenu } from './menu-store'

const STORAGE_KEY = 'indah-puri:cart'
const NOTES_KEY = 'indah-puri:cart-notes'

// The database refuses more than this of one item in an order.
export const MAX_QUANTITY = 20
export const ITEM_NOTE_MAX_LENGTH = 120

// The lines to show and send: one per picked item that can still be ordered, in menu order.
// Items that have left the menu or sold out since they were picked are left out.
export const buildCartLines = (quantities, categories, notes = {}) => {
  const lines = []
  const seen = new Set()
  for (const item of categories.flatMap((category) => category.items)) {
    const quantity = quantities[item.id]
    // "Most ordered" lists items a second time.
    if (!quantity || item.isSoldOut || seen.has(item.id)) continue
    seen.add(item.id)
    lines.push({ item, quantity, subtotal: item.price * quantity, note: notes[item.id] ?? '' })
  }
  return lines
}

// Which lines of an earlier order can go back in the cart now, by the menu as it stands: items
// that are still on it and not sold out. The rest are named, so the guest knows before they tap.
export const splitReorder = (orderItems, categories) => {
  const orderable = new Map()
  for (const item of categories.flatMap((category) => category.items)) {
    if (!item.isSoldOut) orderable.set(item.id, item)
  }
  const available = []
  const unavailable = []
  for (const line of orderItems) {
    if (line.itemId && orderable.has(line.itemId)) {
      available.push({ itemId: line.itemId, quantity: line.quantity, note: line.note ?? '' })
    } else unavailable.push(line.name)
  }
  return { available, unavailable }
}

const readSaved = (key) => {
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    return saved && typeof saved === 'object' ? saved : {}
  } catch {
    return {}
  }
}

const createCart = () => {
  const quantities = reactive(readSaved(STORAGE_KEY))
  const notes = reactive(readSaved(NOTES_KEY))
  const { menuCategories } = useMenu()

  const save = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(quantities))
      localStorage.setItem(NOTES_KEY, JSON.stringify(notes))
    } catch {
      // Storage can be full or unavailable (private mode); the cart then lasts until a reload.
    }
  }

  const setQuantity = (itemId, quantity) => {
    if (quantity > 0) quantities[itemId] = Math.min(quantity, MAX_QUANTITY)
    else {
      delete quantities[itemId]
      delete notes[itemId]
    }
    save()
  }

  const lines = computed(() => buildCartLines(quantities, menuCategories.value, notes))

  return {
    lines,
    count: computed(() => lines.value.reduce((sum, line) => sum + line.quantity, 0)),
    total: computed(() => lines.value.reduce((sum, line) => sum + line.subtotal, 0)),
    quantityOf: (itemId) => quantities[itemId] ?? 0,
    add: (itemId) => setQuantity(itemId, (quantities[itemId] ?? 0) + 1),
    remove: (itemId) => setQuantity(itemId, (quantities[itemId] ?? 0) - 1),
    setNote: (itemId, note) => {
      if (note) notes[itemId] = note
      else delete notes[itemId]
      save()
    },
    // Lines from splitReorder, added to whatever is already picked. A note already typed for an
    // item is kept over the old order's.
    addLines: (lines) => {
      for (const { itemId, quantity, note } of lines) {
        if (note && !notes[itemId]) notes[itemId] = note
        setQuantity(itemId, (quantities[itemId] ?? 0) + quantity)
      }
    },
    clear: () => {
      for (const itemId of Object.keys(quantities)) delete quantities[itemId]
      for (const itemId of Object.keys(notes)) delete notes[itemId]
      save()
    },
  }
}

let cart = null

// Created on first use, so the admin pages (which never show a cart) don't load the menu for it.
export const useCart = () => (cart ??= createCart())
