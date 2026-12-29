<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  Bike,
  ChefHat,
  CircleAlert,
  Flag,
  MapPin,
  MapPinOff,
  Maximize,
  Minimize,
  Printer,
  Undo2,
  VolumeX,
} from 'lucide-vue-next'
import AdminTopbar from '../components/AdminTopbar.vue'
import KitchenTicket from '../components/KitchenTicket.vue'
import { formatPrice } from '@/data/menu'
import { describeError } from '../menu-admin-api'
import { fetchBusyMode, OrderChangedError, setBusyMode, setOrderStatus } from '../orders-api'
import { showToast } from '../toast'
import {
  enterOrdersFullscreen,
  exitOrdersFullscreen,
  isOrdersFullscreen,
} from '../use-orders-fullscreen'
import { isFinished, NEXT_STEP, PREVIOUS_STATUS, STATUS_LABELS, useOrders } from '../use-orders'

// Orders from the course as they come in. Each card is one order; its main button moves it to
// the next step, which is what the guest sees on their phone.
const { orders, status, loadError, checkedAt, soundBlocked, turnOnSound, reload, upsert } =
  useOrders()

const tab = ref('active')

// Full screen belongs to this page; going anywhere else brings the admin's frame back.
onBeforeUnmount(exitOrdersFullscreen)

// Active orders oldest first, the order to deal with them in; finished ones newest first.
const activeOrders = computed(() => orders.value.filter((order) => !isFinished(order)))
const finishedOrders = computed(() => orders.value.filter(isFinished).reverse())
const shownOrders = computed(() =>
  tab.value === 'active' ? activeOrders.value : finishedOrders.value,
)

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const placedAt = (order) => clock.format(new Date(order.created_at))

const waited = (order) => {
  const minutes = Math.max(0, Math.round((checkedAt.value - new Date(order.created_at)) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`
}

// Ids of orders whose status is saving, so a second tap can't race the first.
const savingIds = ref(new Set())

const changeStatus = async (order, nextStatus) => {
  savingIds.value = new Set(savingIds.value).add(order.id)
  try {
    upsert(await setOrderStatus(order.id, nextStatus, order.status))
    showToast(`Order #${order.order_no}: ${STATUS_LABELS[nextStatus].toLowerCase()}.`)
  } catch (cause) {
    if (cause instanceof OrderChangedError) {
      // The card was out of date; show the order as it is now and say what happened.
      upsert(cause.order)
      showToast(changedMessage(cause.order), 'error')
    } else showToast(describeError(cause), 'error')
  } finally {
    const ids = new Set(savingIds.value)
    ids.delete(order.id)
    savingIds.value = ids
  }
}

const changedMessage = (order) =>
  order.cancelled_by_guest && order.status === 'cancelled'
    ? `Order #${order.order_no} was just cancelled by the guest. Nothing to prepare.`
    : `Order #${order.order_no} was already changed to ${STATUS_LABELS[order.status].toLowerCase()}.`

// Busy mode: extra minutes on every guest's estimate. Read again every minute, since another
// device may change it and the server ends it after two hours.
const BUSY_CHOICES = [0, 10, 20, 30]
const BUSY_REFRESH_MS = 60_000
const busyMode = ref({ minutes: 0, until: null })
const isSavingBusy = ref(false)
let busyRefresh

const busyMinutes = computed(() => {
  const { minutes, until } = busyMode.value
  return minutes > 0 && until > checkedAt.value ? minutes : 0
})

const readBusyMode = async () => {
  try {
    busyMode.value = await fetchBusyMode()
  } catch (cause) {
    // The control just shows what it last knew; the orders list reports a lost connection.
    console.warn('Could not read busy mode:', cause)
  }
}

const chooseBusy = async (minutes) => {
  if (minutes === busyMinutes.value || isSavingBusy.value) return
  isSavingBusy.value = true
  try {
    busyMode.value = await setBusyMode(minutes)
    showToast(
      minutes
        ? `Kitchen busy: guests see ${minutes} min more until ${clock.format(busyMode.value.until)}.`
        : 'Kitchen busy turned off.',
    )
  } catch (cause) {
    showToast(describeError(cause), 'error')
  } finally {
    isSavingBusy.value = false
  }
}

onMounted(() => {
  readBusyMode()
  busyRefresh = setInterval(readBusyMode, BUSY_REFRESH_MS)
})
onBeforeUnmount(() => clearInterval(busyRefresh))

// The order the kitchen ticket shows. It stays rendered (and invisible) after printing, since
// iPad Safari returns from print() before the print sheet closes.
const ticketOrder = ref(null)

const printTicket = async (order) => {
  ticketOrder.value = order
  await nextTick()
  window.print()
}

const cancel = (order) => {
  const question = `Cancel order #${order.order_no} for ${order.customer_name}? The guest will see it as cancelled.`
  if (window.confirm(question)) changeStatus(order, 'cancelled')
}
</script>

<template>
  <AdminTopbar v-if="!isOrdersFullscreen" title="Orders">
    <button type="button" class="admin-button admin-button--ghost" @click="enterOrdersFullscreen">
      <Maximize :size="16" :stroke-width="1.75" />
      Full screen
    </button>
  </AdminTopbar>

  <main class="page">
    <section class="admin-section">
      <div class="admin-section__inner admin-section__inner--wide">
        <p v-if="status === 'loading' || status === 'idle'" class="admin-empty">Loading orders…</p>

        <div v-else-if="status === 'error'" class="admin-form">
          <p class="admin-error" role="alert">
            <CircleAlert :size="16" aria-hidden="true" />
            <span>{{ loadError }}</span>
          </p>
          <button type="button" class="admin-button retry" @click="reload">Try again</button>
        </div>

        <template v-else>
          <div class="admin-toolbar">
            <div class="tabs" role="tablist" aria-label="Orders">
              <button
                type="button"
                role="tab"
                class="tabs__tab"
                :aria-selected="tab === 'active'"
                @click="tab = 'active'"
              >
                Active
                <span class="tabs__count">{{ activeOrders.length }}</span>
              </button>
              <button
                type="button"
                role="tab"
                class="tabs__tab"
                :aria-selected="tab === 'finished'"
                @click="tab = 'finished'"
              >
                Finished
                <span class="tabs__count">{{ finishedOrders.length }}</span>
              </button>
            </div>
            <div class="busy" role="group" aria-labelledby="busy-label">
              <span id="busy-label" class="busy__label">
                <ChefHat :size="16" :stroke-width="1.75" aria-hidden="true" />
                Kitchen busy
              </span>
              <div class="tabs">
                <button
                  v-for="minutes in BUSY_CHOICES"
                  :key="minutes"
                  type="button"
                  class="tabs__tab"
                  :aria-pressed="busyMinutes === minutes"
                  :disabled="isSavingBusy"
                  @click="chooseBusy(minutes)"
                >
                  {{ minutes ? `+${minutes} min` : 'Off' }}
                </button>
              </div>
              <span v-if="busyMinutes" class="admin-muted busy__until">
                until {{ clock.format(busyMode.until) }}
              </span>
            </div>
            <button
              v-if="soundBlocked"
              type="button"
              class="admin-button sound-off"
              @click="turnOnSound"
            >
              <VolumeX :size="16" :stroke-width="1.75" />
              Turn on sound for new orders
            </button>
            <span v-if="loadError" class="admin-muted updated">Connection lost, retrying…</span>
            <button
              v-if="isOrdersFullscreen"
              type="button"
              class="admin-button admin-button--ghost exit-fullscreen"
              @click="exitOrdersFullscreen"
            >
              <Minimize :size="16" :stroke-width="1.75" />
              Exit full screen
            </button>
          </div>

          <p v-if="!shownOrders.length" class="admin-empty">
            {{
              tab === 'active' ? 'No orders waiting.' : 'No finished orders in the last 24 hours.'
            }}
          </p>

          <ul v-else class="orders">
            <li
              v-for="order in shownOrders"
              :key="order.id"
              class="order"
              :class="`order--${order.status}`"
            >
              <header class="order__head">
                <span class="order__no">#{{ order.order_no }}</span>
                <span class="admin-badge" :class="`status status--${order.status}`">
                  {{ STATUS_LABELS[order.status] }}
                </span>
                <time class="order__time" :datetime="order.created_at">
                  {{ placedAt(order) }} · {{ waited(order) }}
                </time>
                <button
                  type="button"
                  class="admin-button admin-button--ghost order__print"
                  :aria-label="`Print kitchen ticket for order ${order.order_no}`"
                  title="Print kitchen ticket"
                  @click="printTicket(order)"
                >
                  <Printer :size="16" :stroke-width="1.75" />
                </button>
              </header>

              <p
                v-if="order.status === 'cancelled' && order.cancelled_by_guest"
                class="order__cancelled-by"
              >
                Cancelled by the guest
              </p>

              <div class="order__who">
                <span class="order__hole">
                  <Flag :size="14" :stroke-width="2" aria-hidden="true" />
                  Hole {{ order.hole }}
                </span>
                <span class="order__name">{{ order.customer_name }}</span>
              </div>

              <p v-if="order.location_check === 'on_site'" class="order__location">
                <MapPin :size="16" :stroke-width="1.75" aria-hidden="true" />
                Ordered at the resort
              </p>
              <p
                v-else-if="order.location_check === 'unverified'"
                class="order__location is-unverified"
              >
                <MapPinOff :size="16" :stroke-width="1.75" aria-hidden="true" />
                <span>
                  Location not verified<template v-if="order.status === 'new'"
                    >. Check with the guest before confirming.</template
                  >
                </span>
              </p>

              <p v-if="order.runner_name" class="order__runner">
                <Bike :size="16" :stroke-width="1.75" aria-hidden="true" />
                {{ order.status === 'delivered' ? 'Delivered by' : 'Runner:' }}
                {{ order.runner_name }}
              </p>
              <p v-else-if="order.status === 'delivering'" class="order__runner is-missing">
                <Bike :size="16" :stroke-width="1.75" aria-hidden="true" />
                No runner has taken this yet
              </p>

              <ul class="order__lines">
                <li v-for="line in order.order_items" :key="line.id" class="order__line">
                  <span class="order__quantity">{{ line.quantity }}×</span>
                  <span class="order__line-name">
                    {{ line.name }}
                    <span v-if="line.note" class="order__line-note">{{ line.note }}</span>
                  </span>
                  <span class="order__line-price">{{
                    formatPrice(line.price * line.quantity)
                  }}</span>
                </li>
              </ul>

              <p v-if="order.note" class="order__note">Note: {{ order.note }}</p>

              <p class="order__total">
                <span>Total</span>
                <strong>{{ formatPrice(order.total) }}</strong>
              </p>

              <footer v-if="order.status !== 'cancelled'" class="order__actions">
                <button
                  v-if="!isFinished(order)"
                  type="button"
                  class="admin-button admin-button--danger-ghost"
                  :disabled="savingIds.has(order.id)"
                  @click="cancel(order)"
                >
                  Cancel
                </button>
                <button
                  v-if="PREVIOUS_STATUS[order.status]"
                  type="button"
                  class="admin-button admin-button--ghost order__back"
                  :disabled="savingIds.has(order.id)"
                  :aria-label="`Move order ${order.order_no} back to ${STATUS_LABELS[PREVIOUS_STATUS[order.status]]}`"
                  @click="changeStatus(order, PREVIOUS_STATUS[order.status])"
                >
                  <Undo2 :size="16" :stroke-width="1.75" />
                  Back
                </button>
                <button
                  v-if="NEXT_STEP[order.status]"
                  type="button"
                  class="admin-button admin-button--primary order__next"
                  :disabled="savingIds.has(order.id)"
                  @click="changeStatus(order, NEXT_STEP[order.status].status)"
                >
                  {{ NEXT_STEP[order.status].label }}
                </button>
              </footer>
            </li>
          </ul>
        </template>
      </div>
    </section>
  </main>

  <KitchenTicket v-if="ticketOrder" :order="ticketOrder" />
</template>

<style scoped>
.page {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.retry {
  align-self: flex-start;
}

.sound-off {
  border-color: var(--orange-700);
  background: var(--orange-100);
  color: var(--orange-700);
}

.updated {
  font-size: 13px;
}

.exit-fullscreen {
  margin-left: auto;
}

.tabs {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--n-100);
}

.tabs__tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 6px;
  color: var(--n-600);
  font-size: 14px;
  font-weight: 500;
}

.tabs__tab[aria-selected='true'],
.tabs__tab[aria-pressed='true'] {
  background: #ffffff;
  box-shadow: var(--shadow-sm);
  color: var(--n-900);
}

.busy {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.busy__label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--n-700);
  font-size: 14px;
  font-weight: 500;
}

.busy__until {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.tabs__count {
  color: var(--n-500);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.orders {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
  margin-top: 16px;
}

.order {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--line-12);
  border-radius: 12px;
  background: #ffffff;
}

/* A new order is the one thing on the page that needs someone. */
.order--new {
  border-color: var(--n-900);
  box-shadow: 0 0 0 1px var(--n-900);
}

.order__head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.order__no {
  color: var(--n-900);
  font-size: 16px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.order__time {
  margin-left: auto;
  color: var(--n-500);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Square, whatever height admin buttons are at this width. */
.order__print {
  aspect-ratio: 1;
  padding: 0;
}

.order__cancelled-by {
  color: var(--rose-700);
  font-size: 13px;
  font-weight: 500;
}

.status--new {
  background: var(--n-900);
  color: #ffffff;
}

.status--delivering {
  background: var(--orange-100);
  color: var(--orange-700);
}

.status--delivered {
  background: var(--emerald-50);
  color: var(--emerald-700);
}

.status--cancelled {
  background: var(--rose-50);
  color: var(--rose-700);
}

.order__who {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.order__hole {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 6px;
  background: var(--n-100);
  color: var(--n-900);
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.order__name {
  min-width: 0;
  color: var(--n-900);
  font-size: 15px;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.order__location {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  color: var(--n-500);
  font-size: 13px;
}

.order__location svg {
  flex-shrink: 0;
}

.order__location.is-unverified {
  color: var(--orange-700);
  font-weight: 500;
}

.order__runner {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--n-900);
  font-size: 14px;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.order__runner.is-missing {
  color: var(--n-500);
  font-weight: 400;
}

.order__lines {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--line-8);
}

.order__line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  color: var(--n-800);
  font-variant-numeric: tabular-nums;
}

.order__quantity {
  flex-shrink: 0;
  min-width: 26px;
  color: var(--n-900);
  font-weight: 600;
}

.order__line-name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.order__line-note {
  display: block;
  color: var(--orange-700);
  font-size: 13px;
}

.order__line-price {
  flex-shrink: 0;
  color: var(--n-500);
  font-size: 13px;
  white-space: nowrap;
}

.order__note {
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--orange-100);
  color: var(--orange-700);
  font-size: 13px;
  overflow-wrap: anywhere;
}

.order__total {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  /* Cards in a row share a height; this keeps totals and buttons lined up along the bottom. */
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--line-8);
  color: var(--n-600);
  font-variant-numeric: tabular-nums;
}

.order__total strong {
  color: var(--n-900);
  font-weight: 600;
}

/* Same layout on every card however narrow: Cancel left and Back right on one row, the next
   step as a full-width button under them. Three buttons on one row wrapped unevenly. */
.order__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 4px;
}

.order__back {
  margin-left: auto;
}

.order__next {
  flex-basis: 100%;
}
</style>
