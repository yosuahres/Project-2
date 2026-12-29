<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { CircleAlert, LogOut, Undo2, VolumeX } from 'lucide-vue-next'
import '../admin.css'
import AdminToaster from '../components/AdminToaster.vue'
import DeliveryCard from '../components/DeliveryCard.vue'
import { runner, signOut } from '../auth'
import { findDeliveryNews, sortDeliveries } from '../deliveries'
import { describeError } from '../menu-admin-api'
import { DeliveryUnavailableError, moveDelivery, takeDelivery } from '../orders-api'
import { showToast } from '../toast'
import { chime, startOrderWatch, stopOrderWatch, useOrders } from '../use-orders'

// The delivery person's page, for a phone in one hand: what they are carrying and where to, what
// is waiting to be taken, and who has the rest.
const { orders, status, loadError, soundBlocked, turnOnSound, reload } = useOrders()

const runnerId = computed(() => runner.value?.id)
const deliveries = computed(() => sortDeliveries(orders.value, runnerId.value))

const announce = (fetched, { before, isFirstLoad }) => {
  if (isFirstLoad) return
  const { toTake, cancelled } = findDeliveryNews(before, fetched, runnerId.value)
  if (toTake.length || cancelled.length) chime()
  for (const order of toTake) {
    showToast(`Order #${order.order_no} for hole ${order.hole} needs a runner.`)
  }
  for (const order of cancelled) {
    showToast(`Order #${order.order_no} for hole ${order.hole} was cancelled.`, 'error')
  }
}

onMounted(() => startOrderWatch(announce))
onBeforeUnmount(stopOrderWatch)

// Ids of orders whose change is saving, so a second tap can't race the first.
const savingIds = ref(new Set())

const save = async (order, change, message) => {
  if (savingIds.value.has(order.id)) return
  savingIds.value = new Set(savingIds.value).add(order.id)
  try {
    await change()
    showToast(message)
    await reload()
  } catch (cause) {
    showToast(describeError(cause), 'error')
    if (cause instanceof DeliveryUnavailableError) await reload()
  } finally {
    const ids = new Set(savingIds.value)
    ids.delete(order.id)
    savingIds.value = ids
  }
}

const take = (order) =>
  save(
    order,
    () => takeDelivery(order.id),
    `Order #${order.order_no} is yours: hole ${order.hole}.`,
  )
const deliver = (order) =>
  save(order, () => moveDelivery(order.id, 'delivered'), `Order #${order.order_no} delivered.`)
const giveBack = (order) =>
  save(order, () => moveDelivery(order.id, 'preparing'), `Order #${order.order_no} given back.`)
const undoDelivered = (order) =>
  save(
    order,
    () => moveDelivery(order.id, 'delivering'),
    `Order #${order.order_no} is on the way again.`,
  )

const router = useRouter()
const isSigningOut = ref(false)

const logout = async () => {
  isSigningOut.value = true
  try {
    await signOut()
  } finally {
    router.replace({ name: 'admin-login', query: { next: '/delivery' } })
  }
}
</script>

<template>
  <div class="admin delivery">
    <header class="delivery__bar">
      <div class="delivery__who">
        <h1>Deliveries</h1>
        <p>{{ runner?.name }}</p>
      </div>
      <button
        type="button"
        class="admin-button admin-button--ghost"
        :disabled="isSigningOut"
        @click="logout"
      >
        <LogOut :size="16" :stroke-width="1.75" />
        Logout
      </button>
    </header>

    <main class="delivery__page">
      <p v-if="status === 'loading' || status === 'idle'" class="admin-empty">
        Loading deliveries…
      </p>

      <div v-else-if="status === 'error'" class="admin-form">
        <p class="admin-error" role="alert">
          <CircleAlert :size="16" aria-hidden="true" />
          <span>{{ loadError }}</span>
        </p>
        <button type="button" class="admin-button" @click="reload">Try again</button>
      </div>

      <template v-else>
        <button
          v-if="soundBlocked"
          type="button"
          class="admin-button delivery__sound"
          @click="turnOnSound"
        >
          <VolumeX :size="16" :stroke-width="1.75" />
          Turn on sound for new deliveries
        </button>
        <p v-if="loadError" class="admin-muted" role="status">Connection lost, retrying…</p>

        <section v-if="deliveries.mine.length" aria-labelledby="mine">
          <h2 id="mine">You are delivering</h2>
          <DeliveryCard v-for="order in deliveries.mine" :key="order.id" :order="order" is-mine>
            <button
              type="button"
              class="admin-button admin-button--ghost"
              :disabled="savingIds.has(order.id)"
              @click="giveBack(order)"
            >
              <Undo2 :size="16" :stroke-width="1.75" />
              Give back
            </button>
            <button
              type="button"
              class="admin-button admin-button--primary delivery__main"
              :disabled="savingIds.has(order.id)"
              @click="deliver(order)"
            >
              Delivered
            </button>
          </DeliveryCard>
        </section>

        <section aria-labelledby="available">
          <h2 id="available">To deliver</h2>
          <p v-if="!deliveries.available.length" class="admin-empty">
            Nothing waiting. New orders show up here by themselves.
          </p>
          <DeliveryCard v-for="order in deliveries.available" :key="order.id" :order="order">
            <button
              type="button"
              class="admin-button admin-button--primary delivery__main"
              :disabled="savingIds.has(order.id)"
              @click="take(order)"
            >
              Pick up and deliver
            </button>
          </DeliveryCard>
        </section>

        <section v-if="deliveries.others.length" aria-labelledby="others">
          <h2 id="others">With other runners</h2>
          <ul class="delivery__list">
            <li v-for="order in deliveries.others" :key="order.id">
              <span>#{{ order.order_no }} · Hole {{ order.hole }}</span>
              <strong>{{ order.runner_name }}</strong>
            </li>
          </ul>
        </section>

        <section v-if="deliveries.finished.length" aria-labelledby="finished">
          <h2 id="finished">Your last 24 hours</h2>
          <ul class="delivery__list">
            <li v-for="order in deliveries.finished" :key="order.id">
              <span>#{{ order.order_no }} · Hole {{ order.hole }}</span>
              <span v-if="order.status === 'cancelled'" class="admin-badge admin-badge--danger">
                Cancelled
              </span>
              <button
                v-else
                type="button"
                class="admin-button admin-button--ghost"
                :aria-label="`Undo delivered for order ${order.order_no}`"
                :disabled="savingIds.has(order.id)"
                @click="undoDelivered(order)"
              >
                <Undo2 :size="16" :stroke-width="1.75" />
                Undo
              </button>
            </li>
          </ul>
        </section>
      </template>
    </main>

    <AdminToaster />
  </div>
</template>

<style scoped>
.delivery {
  min-height: 100vh;
  min-height: 100dvh;
}

.delivery__bar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--line-8);
  background: #ffffff;
}

.delivery__who {
  min-width: 0;
}

.delivery__who h1 {
  font-size: 16px;
  font-weight: 600;
}

.delivery__who p {
  overflow: hidden;
  color: var(--n-500);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.delivery__page {
  display: flex;
  flex-direction: column;
  gap: 28px;
  max-width: 560px;
  margin: 0 auto;
  padding: 20px 16px calc(32px + env(safe-area-inset-bottom));
}

.delivery__page section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.delivery__page h2 {
  font-size: 14px;
  font-weight: 600;
}

.delivery__sound {
  border-color: var(--orange-700);
  background: var(--orange-100);
  color: var(--orange-700);
}

/* Tapped outdoors, often one-handed. */
.delivery__page .admin-button {
  height: 44px;
}

.delivery__page .delivery__main {
  flex: 1;
  height: 52px;
  font-size: 16px;
}

.delivery__list {
  border: 1px solid var(--line-12);
  border-radius: 12px;
}

.delivery__list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 48px;
  padding: 2px 6px 2px 16px;
  font-variant-numeric: tabular-nums;
}

.delivery__list li + li {
  border-top: 1px solid var(--line-8);
}

.delivery__list strong,
.delivery__list .admin-badge {
  margin-right: 10px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
</style>
