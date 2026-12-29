// Placing an order from the course and following it afterwards. The database does the real work
// (supabase/migrations/0004_orders.sql): it prices the order from the menu and hands back an id
// that only this phone knows, which is what lets it ask how the order is getting on.
import { reactive } from 'vue'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'

// Ordering needs somewhere to send the order; the bundled copy of the menu is read-only.
export const canOrder = isSupabaseConfigured

export const HOLE_COUNT = 18
export const NAME_MAX_LENGTH = 60
export const NOTE_MAX_LENGTH = 200

// The hole and note typed so far, kept while the guest goes back to the menu to add something.
export const orderDraft = reactive({ hole: null, note: '' })

// The steps an order goes through, in order. 'cancelled' can happen at any point before delivery.
export const ORDER_STEPS = ['new', 'confirmed', 'preparing', 'delivering', 'delivered']
export const isOrderFinished = (status) => status === 'delivered' || status === 'cancelled'

// Refusals the database words as a short code (see place_order). Anything else is 'failed'.
const REFUSALS = [
  'order_empty',
  'order_too_large',
  'items_unavailable',
  'too_many_orders',
  'outside_resort',
  'too_many_open_orders',
]

export class OrderError extends Error {
  constructor(reason, cause) {
    super(`Order failed: ${reason}`, { cause })
    this.name = 'OrderError'
    this.reason = reason
  }
}

// `lines` as the cart gives them, `position` as locatePhone does. Returns { id, orderNo }.
export const placeOrder = async ({ name, hole, note, lines, position }) => {
  const { data, error } = await supabase.rpc('place_order', {
    p_name: name,
    p_hole: hole,
    p_note: note,
    p_items: lines.map((line) => ({
      id: line.item.id,
      quantity: line.quantity,
      note: line.note.trim(),
    })),
    p_lat: position?.lat ?? null,
    p_lng: position?.lng ?? null,
    p_accuracy_m: position?.accuracy ?? null,
    p_device_id: getDeviceId(),
  })
  if (error)
    throw new OrderError(REFUSALS.includes(error.message) ? error.message : 'failed', error)
  return { id: data.id, orderNo: data.order_no }
}

const toOrder = (data) => ({
  id: data.id,
  orderNo: data.order_no,
  name: data.customer_name,
  hole: data.hole,
  note: data.note,
  status: data.status,
  cancelledByGuest: data.cancelled_by_guest,
  // Who is bringing it; empty until someone has taken it.
  runnerName: data.runner_name ?? '',
  total: data.total,
  createdAt: data.created_at,
  items: data.items.map((line) => ({
    itemId: line.item_id,
    name: line.name,
    price: line.price,
    quantity: line.quantity,
    note: line.note,
  })),
})

// Null when there is no such order.
export const fetchOrder = async (id) => {
  const { data, error } = await supabase.rpc('order_status', { p_id: id })
  if (error) throw error
  return data ? toOrder(data) : null
}

// How long until the food reaches the golfer, as { minutes, low, high } (see
// supabase/migrations/0005_order_estimates.sql), or null. An estimate is a nicety: when it can't
// be had the page simply goes without, so failures are logged and turned into null.
const askEstimate = async (fn, params) => {
  const { data, error } = await supabase.rpc(fn, params)
  if (error) {
    console.warn(`Could not get an estimate (${fn}):`, error)
    return null
  }
  return data ?? null
}

// For the checkout: the items picked so far, and the hole if one is chosen.
export const estimateNewOrder = (lines, hole) =>
  askEstimate('estimate_order', {
    p_item_ids: lines.map((line) => line.item.id),
    p_hole: hole ?? null,
  })

// For a placed order; null once it is delivered or cancelled.
export const fetchEstimate = (id) => askEstimate('order_estimate', { p_id: id })

// A guest can call off their own order while it is still 'new'. Refusals (see cancel_order) come
// back as an OrderError with reason 'order_not_cancellable', 'order_not_found' or 'failed'.
export const canCancelOrder = (status) => status === 'new'

export const cancelOrder = async (id) => {
  const { data, error } = await supabase.rpc('cancel_order', { p_id: id })
  if (error) {
    const reason = ['order_not_cancellable', 'order_not_found'].includes(error.message)
      ? error.message
      : 'failed'
    throw new OrderError(reason, error)
  }
  return toOrder(data)
}

// The phone remembers the guest's name for next time, and its latest order so the menu can link
// back to it: to follow it while it is on its way, and to order the same again once it is over.
const NAME_KEY = 'indah-puri:order-name'
const ORDER_KEY = 'indah-puri:last-order'
const DEVICE_KEY = 'indah-puri:device-id'
// A round takes four to five hours; after this the link back to an old order is just clutter.
const REMEMBER_ORDER_MS = 6 * 60 * 60 * 1000

const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}

const write = (key, value) => {
  try {
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage can be unavailable (private mode); the guest just types their name again.
  }
}

// A random id for this phone, so the database can limit how many unfinished orders it has. Null
// where one can't be made (crypto.randomUUID needs https); the order then goes without.
const getDeviceId = () => {
  const saved = read(DEVICE_KEY)
  if (typeof saved === 'string') return saved
  const id = globalThis.crypto?.randomUUID?.() ?? null
  write(DEVICE_KEY, id)
  return id
}

export const getSavedName = () => {
  const name = read(NAME_KEY)
  return typeof name === 'string' ? name : ''
}
export const saveName = (name) => write(NAME_KEY, name)

export const getLastOrder = () => {
  const order = read(ORDER_KEY)
  if (!order?.id || Date.now() - order.placedAt > REMEMBER_ORDER_MS) return null
  return order
}
export const rememberOrder = ({ id, orderNo }) =>
  write(ORDER_KEY, { id, orderNo, placedAt: Date.now(), isFinished: false })
// So the menu's link offers "order again" instead of "see how it is getting on".
export const markOrderFinished = (id) => {
  const order = read(ORDER_KEY)
  if (order?.id === id && !order.isFinished) write(ORDER_KEY, { ...order, isFinished: true })
}
