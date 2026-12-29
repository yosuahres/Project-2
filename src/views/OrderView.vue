<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import { useI18n } from '@/i18n'
import { formatPrice } from '@/data/menu'
import { useMenu } from '@/data/menu-store'
import { splitReorder, useCart } from '@/data/cart'
import {
  canCancelOrder,
  canOrder,
  cancelOrder,
  fetchEstimate,
  fetchOrder,
  isOrderFinished,
  markOrderFinished,
  ORDER_STEPS,
} from '@/data/orders'

// How an order is getting on, for the guest who placed it. Asks again every few seconds until
// the order is delivered or cancelled. While nobody has picked it up the guest can call it off;
// once it is over they can put the same items back in their order with one tap.
const POLL_MS = 10_000

const route = useRoute()
const router = useRouter()
const { lang, t } = useI18n()
const { status: menuStatus, menuCategories, outlet } = useMenu()
const cart = useCart()

// 'loading' until the first answer, then 'ready', 'missing' or 'error'.
const state = ref('loading')
const order = ref(null)
// How long until it arrives, while it is on its way; null once it is over or when unknown.
const estimate = ref(null)
let timer

const stepIndex = computed(() => ORDER_STEPS.indexOf(order.value?.status))
const isCancelled = computed(() => order.value?.status === 'cancelled')
const statusHint = computed(() => {
  const { status, hole, cancelledByGuest, runnerName } = order.value
  if (isCancelled.value && cancelledByGuest) return t('order.statusHint.cancelledByGuest')
  if (status === 'delivering' && runnerName) {
    return t('order.statusHint.deliveringBy', { runner: runnerName, hole })
  }
  return t(`order.statusHint.${status}`, { hole })
})

const stop = () => clearInterval(timer)

const show = (found) => {
  order.value = found
  state.value = 'ready'
  if (isOrderFinished(found.status)) {
    estimate.value = null
    stop()
    // The menu's link back now offers to order the same again.
    markOrderFinished(found.id)
  }
}

const load = async () => {
  if (!canOrder) {
    state.value = 'missing'
    return
  }
  try {
    const [found, latestEstimate] = await Promise.all([
      fetchOrder(route.params.id),
      fetchEstimate(route.params.id),
    ])
    estimate.value = latestEstimate
    if (!found) {
      state.value = 'missing'
      stop()
      return
    }
    show(found)
  } catch (cause) {
    console.error('Could not load the order:', cause)
    // A dropped signal mid-round: keep what is on screen and try again on the next tick.
    if (!order.value) state.value = 'error'
  }
}

// Phones pause timers in the background; catch up as soon as the page is looked at again.
const onVisible = () => {
  if (document.visibilityState === 'visible' && !isOrderFinished(order.value?.status)) load()
}

// Calling the order off, after a second tap in the sheet.
const isCancelSheetOpen = ref(false)
const isCancelling = ref(false)
const cancelError = ref('')

const openCancelSheet = () => {
  cancelError.value = ''
  isCancelSheetOpen.value = true
}

const confirmCancel = async () => {
  isCancelling.value = true
  try {
    show(await cancelOrder(order.value.id))
    isCancelSheetOpen.value = false
  } catch (cause) {
    console.error('Could not cancel the order:', cause)
    cancelError.value = t(`order.cancelErrors.${cause.reason ?? 'failed'}`)
    // Too late: the front office has it. Show where it has got to instead.
    if (cause.reason === 'order_not_cancellable') {
      isCancelSheetOpen.value = false
      load()
    }
  } finally {
    isCancelling.value = false
  }
}

// Ordering the same again: what can go back in the cart now, judged by the menu as it stands.
const reorder = computed(() => {
  if (!order.value || !isOrderFinished(order.value.status) || menuStatus.value !== 'ready') {
    return null
  }
  return splitReorder(order.value.items, menuCategories.value)
})

const orderAgain = () => {
  cart.addLines(reorder.value.available)
  router.push({ name: 'checkout', params: { lang: lang.value } })
}

onMounted(() => {
  load()
  timer = setInterval(load, POLL_MS)
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => {
  stop()
  document.removeEventListener('visibilitychange', onVisible)
})
</script>

<template>
  <div class="order-page">
    <p v-if="state === 'loading'" class="card card--message" role="status">
      {{ t('menu.loading') }}
    </p>
    <p v-else-if="state === 'missing'" class="card card--message">{{ t('order.notFound') }}</p>
    <p v-else-if="state === 'error'" class="card card--message" role="alert">
      {{ t('order.loadError') }}
    </p>

    <template v-else>
      <section class="card status-card" :class="`status-card--${order.status}`" aria-live="polite">
        <p class="order-page__number">{{ t('order.number', { no: order.orderNo }) }}</p>
        <h1 class="order-page__status">
          {{ t(`order.status.${order.status}`) }}
        </h1>
        <p class="order-page__hint">{{ statusHint }}</p>
        <p v-if="estimate && !isOrderFinished(order.status)" class="order-page__estimate">
          <AppIcon name="clock" :size="16" />
          {{ t('order.estimate', estimate) }}
        </p>

        <ol v-if="!isCancelled" class="steps">
          <li
            v-for="(step, index) in ORDER_STEPS"
            :key="step"
            class="steps__step"
            :class="{ 'is-done': index < stepIndex, 'is-current': index === stepIndex }"
            :aria-current="index === stepIndex ? 'step' : undefined"
          >
            <span class="steps__mark" aria-hidden="true">
              <AppIcon v-if="index <= stepIndex" name="check" :size="14" />
            </span>
            {{ t(`order.status.${step}`) }}
          </li>
        </ol>

        <p v-if="cancelError && !isCancelSheetOpen" class="order-page__error" role="alert">
          {{ cancelError }}
          <a v-if="outlet?.phone" :href="`tel:${outlet.phone}`" class="order-page__call">
            <AppIcon name="phone" :size="14" />
            {{ t('order.callFrontOffice') }}
          </a>
        </p>

        <button
          v-if="canCancelOrder(order.status)"
          type="button"
          class="order-page__cancel"
          @click="openCancelSheet"
        >
          {{ t('order.cancel') }}
        </button>
      </section>

      <section v-if="reorder" class="card reorder">
        <button
          type="button"
          class="reorder__button"
          :disabled="!reorder.available.length"
          @click="orderAgain"
        >
          <AppIcon name="basket" :size="20" />
          {{ t('order.orderAgain') }}
        </button>
        <p v-if="!reorder.available.length" class="reorder__hint">
          {{ t('order.orderAgainNone') }}
        </p>
        <p v-else-if="reorder.unavailable.length" class="reorder__hint">
          {{ t('order.orderAgainSkipped', { items: reorder.unavailable.join(', ') }) }}
        </p>
      </section>

      <section class="card">
        <h2 class="order-page__who">
          {{ t('order.summary', { name: order.name, hole: order.hole }) }}
        </h2>
        <ul class="lines">
          <li v-for="(line, index) in order.items" :key="index" class="lines__line">
            <span class="lines__quantity">{{ line.quantity }}×</span>
            <span class="lines__name">
              {{ line.name }}
              <span v-if="line.note" class="lines__note">“{{ line.note }}”</span>
            </span>
            <span class="lines__price">{{ formatPrice(line.price * line.quantity) }}</span>
          </li>
        </ul>
        <p v-if="order.note" class="order-page__note">“{{ order.note }}”</p>
        <p class="order-page__total">
          <span>{{ t('order.total') }}</span>
          <strong>{{ formatPrice(order.total) }}</strong>
        </p>
      </section>
    </template>

    <RouterLink :to="{ name: 'menu', params: { lang } }" class="order-page__back">
      {{ t('order.backToMenu') }}
    </RouterLink>

    <BottomSheet
      v-if="order"
      :open="isCancelSheetOpen"
      :title="t('order.cancelTitle', { no: order.orderNo })"
      @close="isCancelSheetOpen = false"
    >
      <p class="cancel-sheet__text">{{ t('order.cancelText') }}</p>
      <p v-if="cancelError" class="order-page__error" role="alert">{{ cancelError }}</p>
      <div class="cancel-sheet__actions">
        <button
          type="button"
          class="cancel-sheet__confirm"
          :disabled="isCancelling"
          @click="confirmCancel"
        >
          {{ isCancelling ? t('order.cancelling') : t('order.cancelConfirm') }}
        </button>
        <button type="button" class="cancel-sheet__keep" @click="isCancelSheetOpen = false">
          {{ t('order.cancelKeep') }}
        </button>
      </div>
    </BottomSheet>
  </div>
</template>

<style scoped>
.order-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 12px 0;
}

.card {
  padding: 20px 16px;
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.card--message {
  padding: 32px 20px;
  color: var(--color-muted);
  text-align: center;
}

/* The status card takes one colour from how the order is doing: orange while it is on its way,
   green once delivered, red if cancelled. Each is dark enough to read as text on white. */
.status-card {
  --tone: var(--color-accent-strong);
  --tone-soft: var(--color-accent-soft);
  border-top: 4px solid var(--tone);
}

.status-card--delivered {
  --tone: #15803d;
  --tone-soft: #e8f7ee;
}

.status-card--cancelled {
  --tone: #b91c1c;
  --tone-soft: #fdecec;
}

.order-page__number {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--tone-soft);
  color: var(--tone);
  font-size: 14px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.order-page__status {
  margin-top: 8px;
  color: var(--tone);
  font-size: 26px;
  font-weight: 700;
  line-height: 1.2;
}

.order-page__hint {
  margin-top: 6px;
  color: var(--color-muted);
}

.steps {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 20px;
  list-style: none;
}

.steps__step {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--color-muted);
}

/* The line joining each step to the next, coloured as far as the order has got. */
.steps__step:not(:last-child)::after {
  content: '';
  position: absolute;
  top: 24px;
  left: 11px;
  width: 2px;
  height: 16px;
  background: var(--color-border);
}

.steps__step.is-done:not(:last-child)::after {
  background: var(--tone);
}

.steps__step.is-done,
.steps__step.is-current {
  color: var(--color-text);
}

.steps__step.is-current {
  font-weight: 700;
}

.steps__mark {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 2px solid var(--color-border-strong);
  border-radius: 50%;
}

.is-done .steps__mark,
.is-current .steps__mark {
  border-color: var(--tone);
  background: var(--tone);
  color: #ffffff;
}

.is-current .steps__mark {
  box-shadow: 0 0 0 4px var(--tone-soft);
}

.steps__step.is-current {
  color: var(--tone);
}

.order-page__who {
  font-size: 17px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.lines {
  margin-top: 12px;
}

.lines__line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid var(--color-border);
  font-variant-numeric: tabular-nums;
}

.lines__quantity {
  flex-shrink: 0;
  min-width: 28px;
  font-weight: 600;
}

.lines__name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.lines__note {
  display: block;
  color: var(--color-muted);
  font-size: 14px;
}

.lines__price {
  flex-shrink: 0;
  white-space: nowrap;
}

.order-page__note {
  padding: 8px 0;
  border-top: 1px solid var(--color-border);
  color: var(--color-muted);
  overflow-wrap: anywhere;
}

.order-page__total {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding-top: 12px;
  border-top: 1px solid var(--color-border);
  font-size: 17px;
  font-variant-numeric: tabular-nums;
}

.order-page__estimate {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 12px;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--tone-soft);
  color: var(--tone);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.order-page__error {
  margin-top: 16px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: #fdecec;
  color: #b91c1c;
  font-size: 14px;
}

.order-page__call {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 4px;
  font-weight: 600;
  text-decoration: underline;
}

/* Quiet on purpose: calling an order off is the exception, not the next step. */
.order-page__cancel {
  min-height: 44px;
  margin-top: 16px;
  padding: 0 4px;
  color: #b91c1c;
  font-size: 15px;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 3px;
}

.reorder {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
}

.reorder__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 52px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-strong);
  color: #ffffff;
  font-size: 16px;
  font-weight: 600;
}

.reorder__button:disabled {
  background: var(--color-border);
  color: var(--color-muted);
}

.reorder__hint {
  color: var(--color-muted);
  font-size: 14px;
  overflow-wrap: anywhere;
}

.cancel-sheet__text {
  color: var(--color-muted);
}

.cancel-sheet__actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 16px;
}

.cancel-sheet__confirm,
.cancel-sheet__keep {
  min-height: 52px;
  border-radius: var(--radius-sm);
  font-size: 16px;
  font-weight: 600;
}

.cancel-sheet__confirm {
  background: #b91c1c;
  color: #ffffff;
}

.cancel-sheet__confirm:disabled {
  opacity: 0.6;
}

.cancel-sheet__keep {
  border: 1px solid var(--color-border-strong);
}

.order-page__back {
  display: grid;
  place-items: center;
  min-height: 48px;
  margin-top: 4px;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  font-size: 15px;
  font-weight: 600;
}
</style>
