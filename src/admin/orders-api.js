// Reads and status changes for the Orders page. As with the menu, row level security
// (supabase/migrations/0004_orders.sql) is what allows them: admins read every order and may
// change its status, and nothing else about it. Guests can change one thing too: call off an
// order that is still new, so a status change only goes through from the status on screen.
import { supabase } from '@/lib/supabase'

const ORDER_COLUMNS =
  'id, order_no, customer_name, hole, note, status, cancelled_by_guest, location_check, runner_id, runner_name, total, created_at, updated_at, order_items (id, name, price, quantity, note)'

const unwrap = ({ data, error }) => {
  if (error) throw error
  return data
}

// Orders placed since `since`, oldest first: the order they should be dealt with in.
export const fetchOrders = async (since) =>
  unwrap(
    await supabase
      .from('orders')
      .select(ORDER_COLUMNS)
      .gte('created_at', since.toISOString())
      .order('created_at')
      .order('id', { referencedTable: 'order_items' }),
  )

// Thrown when the order moved on since the page last saw it, most often a guest calling it off
// just as the front office confirms. Carries the order as it is now.
export class OrderChangedError extends Error {
  constructor(order) {
    super(`Order ${order.order_no} is already ${order.status}`)
    this.name = 'OrderChangedError'
    this.order = order
  }
}

// Moves an order from `fromStatus`, the status on screen, to `status`. Returns the saved order.
export const setOrderStatus = async (id, status, fromStatus) => {
  const saved = unwrap(
    await supabase
      .from('orders')
      .update({ status })
      .eq('id', id)
      .eq('status', fromStatus)
      .select(ORDER_COLUMNS),
  )
  if (saved.length) return saved[0]

  // Nothing changed: either the order is no longer at `fromStatus`, or row level security
  // refused, which also touches no rows instead of failing.
  const current = unwrap(
    await supabase.from('orders').select(ORDER_COLUMNS).eq('id', id).maybeSingle(),
  )
  if (current && current.status !== fromStatus) throw new OrderChangedError(current)
  throw Object.assign(new Error('Refused by row level security'), { code: '42501' })
}

// Calls `onChange` whenever an order is placed or changes status, from any phone or admin.
// Row level security decides which changes are sent, so only staff hear anything. Returns a
// function that stops listening.
export const watchOrderChanges = (onChange) => {
  const channel = supabase
    .channel('admin-orders')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => onChange())
    // Changes made while the connection was down are missed, so catch up whenever it comes back.
    .subscribe((state) => {
      if (state === 'SUBSCRIBED') onChange()
    })
  return () => supabase.removeChannel(channel)
}

// What a runner does from the delivery page (supabase/migrations/0006_delivery.sql). The database
// checks that they are a runner and that the order is still theirs to move.
export class DeliveryUnavailableError extends Error {
  constructor() {
    super('This order was just taken by someone else, or changed by the front office.')
    this.name = 'DeliveryUnavailableError'
  }
}

const callDelivery = async (fn, params) => {
  const { error } = await supabase.rpc(fn, params)
  if (error?.message === 'delivery_unavailable') throw new DeliveryUnavailableError()
  if (error) throw error
}

export const takeDelivery = (id) => callDelivery('take_delivery', { p_id: id })

// To 'delivered', back to 'preparing' to give it up, or back to 'delivering' to undo.
export const moveDelivery = (id, status) =>
  callDelivery('move_delivery', { p_id: id, p_status: status })

// Busy mode (supabase/migrations/0005_order_estimates.sql): extra minutes added to every guest's
// estimate while the kitchen is slammed. The server turns it off two hours after it was set.
// Both return { minutes, until }, with until a Date or null.
const toBusyMode = (row) => ({
  minutes: row?.busy_minutes ?? 0,
  until: row?.busy_until ? new Date(row.busy_until) : null,
})

export const fetchBusyMode = async () =>
  toBusyMode(
    unwrap(await supabase.from('order_settings').select('busy_minutes, busy_until').maybeSingle()),
  )

// 0 turns it off.
export const setBusyMode = async (minutes) =>
  toBusyMode(unwrap(await supabase.rpc('set_busy_mode', { p_minutes: minutes })))
