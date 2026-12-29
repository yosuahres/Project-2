<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import LocationSheet from '@/components/LocationSheet.vue'
import NoteSheet from '@/components/NoteSheet.vue'
import QuantityStepper from '@/components/QuantityStepper.vue'
import { useI18n } from '@/i18n'
import { ITEM_NOTE_MAX_LENGTH, useCart } from '@/data/cart'
import { locatePhone } from '@/data/location'
import { formatPrice } from '@/data/menu'
import { refreshMenu } from '@/data/menu-store'
import {
  canOrder,
  estimateNewOrder,
  getSavedName,
  HOLE_COUNT,
  NAME_MAX_LENGTH,
  NOTE_MAX_LENGTH,
  orderDraft,
  placeOrder,
  rememberOrder,
  saveName,
} from '@/data/orders'

// The guest's order before it is sent: what they picked, a note for any item, who they are and
// which hole to bring it to.
const { lang, t } = useI18n()
const router = useRouter()
const cart = useCart()

const name = ref(getSavedName())
const error = ref('')
const isSending = ref(false)
const isLocating = ref(false)
// Open when the phone gave no location: the guest tries again or sends without it.
const isLocationSheetOpen = ref(false)

// How long it would take, asked again whenever what is picked or the hole changes, and every
// minute while the guest decides, since the kitchen fills and empties meanwhile.
const ESTIMATE_DELAY_MS = 400
const ESTIMATE_REFRESH_MS = 60_000
const estimate = ref(null)
let estimateTimer
let estimateRefresh
let estimateRequest = 0

const askEstimate = async () => {
  if (!canOrder || !cart.lines.value.length) {
    estimate.value = null
    return
  }
  // Answers can arrive out of order; only the latest question's counts.
  const request = ++estimateRequest
  const answer = await estimateNewOrder(cart.lines.value, orderDraft.hole)
  if (request === estimateRequest) estimate.value = answer
}

watch(
  () => [cart.lines.value.map((line) => line.item.id).join(), orderDraft.hole],
  () => {
    clearTimeout(estimateTimer)
    estimateTimer = setTimeout(askEstimate, ESTIMATE_DELAY_MS)
  },
)

onMounted(() => {
  askEstimate()
  estimateRefresh = setInterval(askEstimate, ESTIMATE_REFRESH_MS)
})
onBeforeUnmount(() => {
  clearTimeout(estimateTimer)
  clearInterval(estimateRefresh)
})

const holes = Array.from({ length: HOLE_COUNT }, (_, index) => index + 1)

// The note being typed in the sheet: an item's (by id), ORDER_NOTE for the order's own, or
// null while the sheet is closed.
const ORDER_NOTE = Symbol('order note')
const editingNote = ref(null)

const noteSheet = computed(() => {
  if (editingNote.value === ORDER_NOTE) {
    return { title: t('order.orderNote'), note: orderDraft.note, maxLength: NOTE_MAX_LENGTH }
  }
  const line = cart.lines.value.find((candidate) => candidate.item.id === editingNote.value)
  if (!line) return null
  return {
    title: t('order.itemNote', { name: line.item.name }),
    note: line.note,
    maxLength: ITEM_NOTE_MAX_LENGTH,
  }
})

const saveNote = (note) => {
  if (editingNote.value === ORDER_NOTE) orderDraft.note = note
  else cart.setNote(editingNote.value, note)
  editingNote.value = null
}

const problem = computed(() => {
  if (!name.value.trim()) return t('order.needName')
  if (orderDraft.hole == null) return t('order.needHole')
  return ''
})

const submitLabel = computed(() => {
  if (isLocating.value) return t('order.locating')
  return isSending.value ? t('order.placing') : t('order.place')
})

const locate = async () => {
  isLocating.value = true
  const position = await locatePhone()
  isLocating.value = false
  return position
}

const submit = async () => {
  error.value = problem.value
  if (error.value || isSending.value || isLocating.value || !cart.lines.value.length) return

  const position = await locate()
  if (position) await send(position)
  else isLocationSheetOpen.value = true
}

const retryLocation = async () => {
  const position = await locate()
  // Closing the sheet meanwhile means not sending after all.
  if (position && isLocationSheetOpen.value) await send(position)
}

// `position` is null when the guest sends without one; the front office then checks the order.
const send = async (position) => {
  isLocationSheetOpen.value = false
  isSending.value = true
  try {
    const order = await placeOrder({
      name: name.value.trim(),
      hole: orderDraft.hole,
      note: orderDraft.note.trim(),
      lines: cart.lines.value,
      position,
    })
    saveName(name.value.trim())
    rememberOrder(order)
    cart.clear()
    orderDraft.note = ''
    // Replace, so Back from the tracking page goes to the menu rather than an empty order.
    router.replace({ name: 'order', params: { lang: lang.value, id: order.id } })
  } catch (cause) {
    console.error('Could not place the order:', cause)
    const reason = cause.reason ?? 'failed'
    error.value = t(`order.errors.${reason}`)
    // The fresh menu marks what sold out, which drops it from the order shown here.
    if (reason === 'items_unavailable') refreshMenu()
  } finally {
    isSending.value = false
  }
}
</script>

<template>
  <div class="checkout">
    <h1 class="visually-hidden">{{ t('order.title') }}</h1>

    <div v-if="!cart.lines.value.length" class="checkout__empty">
      <p>{{ error || t('order.empty') }}</p>
      <RouterLink :to="{ name: 'menu', params: { lang } }" class="checkout__add">
        {{ t('order.backToMenu') }}
      </RouterLink>
    </div>

    <form v-else novalidate @submit.prevent="submit">
      <div class="checkout__body">
        <header class="checkout__head">
          <h2 class="checkout__heading">
            {{ t('order.items', { count: cart.lines.value.length }) }}
          </h2>
          <RouterLink :to="{ name: 'menu', params: { lang } }" class="checkout__add">
            <AppIcon name="plus" :size="14" />
            {{ t('order.addItem') }}
          </RouterLink>
        </header>

        <ul class="lines">
          <li v-for="line in cart.lines.value" :key="line.item.id" class="line">
            <div class="line__top">
              <h3 class="line__name">{{ line.item.name }}</h3>
              <button
                type="button"
                class="line__edit"
                aria-haspopup="dialog"
                :aria-label="t('order.itemNote', { name: line.item.name })"
                @click="editingNote = line.item.id"
              >
                <AppIcon name="pencil" :size="14" />
                {{ t('order.edit') }}
              </button>
            </div>
            <button
              type="button"
              class="line__note"
              aria-haspopup="dialog"
              @click="editingNote = line.item.id"
            >
              <AppIcon name="note" :size="16" />
              <span class="note-text" :class="{ 'is-empty': !line.note }">
                {{ line.note || t('order.noNote') }}
              </span>
            </button>
            <div class="line__bottom">
              <p class="line__price">{{ formatPrice(line.subtotal) }}</p>
              <QuantityStepper
                :quantity="line.quantity"
                :name="line.item.name"
                @add="cart.add(line.item.id)"
                @remove="cart.remove(line.item.id)"
              />
            </div>
          </li>
        </ul>

        <button
          type="button"
          class="order-note"
          aria-haspopup="dialog"
          @click="editingNote = ORDER_NOTE"
        >
          <AppIcon name="pencil" :size="20" />
          <span class="note-text" :class="{ 'is-empty': !orderDraft.note }">
            {{ orderDraft.note || t('order.orderNote') }}
          </span>
        </button>

        <section class="box">
          <h2 class="box__title">{{ t('order.deliverTo') }}</h2>
          <label class="field">
            <span class="field__label">{{ t('order.name') }}</span>
            <input
              v-model="name"
              class="field__input"
              type="text"
              name="name"
              autocomplete="name"
              enterkeyhint="done"
              :maxlength="NAME_MAX_LENGTH"
              :placeholder="t('order.namePlaceholder')"
              @keydown.enter.prevent="$event.target.blur()"
            />
          </label>
          <fieldset class="field">
            <legend class="field__label">{{ t('order.hole') }}</legend>
            <div class="holes">
              <label v-for="number in holes" :key="number" class="holes__hole">
                <input
                  v-model="orderDraft.hole"
                  class="visually-hidden"
                  type="radio"
                  name="hole"
                  :value="number"
                  :aria-label="t('order.holeNumber', { hole: number })"
                />
                <span aria-hidden="true">{{ number }}</span>
              </label>
            </div>
          </fieldset>
        </section>

        <section class="box">
          <h2 class="box__title">{{ t('order.details') }}</h2>
          <p class="box__row">
            <span>
              {{ t('order.subtotal') }}
              <span class="box__muted">
                {{ t('order.menuCount', { count: cart.lines.value.length }) }}
              </span>
            </span>
            <span>{{ formatPrice(cart.total.value) }}</span>
          </p>
          <p class="box__row box__row--total">
            <span>{{ t('order.total') }}</span>
            <strong>{{ formatPrice(cart.total.value) }}</strong>
          </p>
        </section>
      </div>

      <footer class="pay-bar">
        <p v-if="error" class="pay-bar__error" role="alert">{{ error }}</p>
        <p v-if="estimate" class="pay-bar__estimate">
          <AppIcon name="clock" :size="16" />
          <span>{{ t('order.estimateLabel') }}</span>
          <strong>{{ t('order.estimateRange', estimate) }}</strong>
        </p>
        <div class="pay-bar__row">
          <p class="pay-bar__total">
            <span>{{ t('order.totalPayment') }}</span>
            <strong>{{ formatPrice(cart.total.value) }}</strong>
          </p>
          <button type="submit" class="pay-bar__submit" :disabled="isSending || isLocating">
            {{ submitLabel }}
          </button>
        </div>
        <p class="pay-bar__location">{{ t('order.locationHint') }}</p>
      </footer>
    </form>

    <LocationSheet
      :open="isLocationSheetOpen"
      is-retry
      :is-locating="isLocating"
      :skip-label="t('location.sendWithout')"
      @share="retryLocation"
      @skip="send(null)"
      @close="isLocationSheetOpen = false"
    />

    <NoteSheet
      :open="noteSheet !== null"
      :title="noteSheet?.title ?? ''"
      :note="noteSheet?.note ?? ''"
      :max-length="noteSheet?.maxLength ?? NOTE_MAX_LENGTH"
      @close="editingNote = null"
      @save="saveNote"
    />
  </div>
</template>

<style scoped>
/* One white page, edge to edge, rather than cards on the grey menu background. */
.checkout {
  min-height: calc(100dvh - var(--header-height) - var(--safe-top));
  /* Cancels the app's bottom padding, so the bar below can sit flush with the screen edge. */
  margin-bottom: calc(-24px - var(--safe-bottom));
  background: var(--color-surface);
}

.checkout__body {
  padding: 20px 16px 24px;
}

.checkout__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  padding: 48px 20px;
  color: var(--color-muted);
  text-align: center;
}

.checkout__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--color-border);
}

.checkout__heading {
  font-size: 18px;
  font-weight: 700;
}

.checkout__add {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  min-height: 36px;
  padding: 0 14px;
  border: 1.5px solid var(--color-accent-strong);
  border-radius: var(--radius-sm);
  color: var(--color-accent-strong);
  font-size: 14px;
  font-weight: 600;
}

.line {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 0;
  border-bottom: 1px solid var(--color-border);
}

.line__top,
.line__bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.line__name {
  min-width: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.line__edit {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  font-size: 14px;
  font-weight: 500;
}

/* The note lines are buttons: tapping one opens the sheet where the note is typed. */
.line__note {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 36px;
  color: var(--color-muted);
  text-align: left;
}

.note-text {
  flex: 1;
  min-width: 0;
  color: var(--color-text);
  font-size: 16px;
  overflow-wrap: anywhere;
}

.note-text.is-empty {
  color: var(--color-muted);
  font-style: italic;
}

.line__price {
  color: var(--color-muted);
  font-size: 16px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.order-note {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 36px;
  margin: 20px 0;
  text-align: left;
  padding-left: 12px;
  border-left: 3px solid var(--color-accent-strong);
}

.box {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 16px;
  padding: 18px 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.box__title {
  font-size: 17px;
  font-weight: 700;
  text-align: center;
}

.box__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.box__row + .box__row {
  padding-top: 14px;
  border-top: 1px dashed var(--color-border);
}

.box__muted {
  color: var(--color-muted);
  font-weight: 400;
}

.box__row--total {
  font-weight: 700;
}

.box__row--total strong {
  color: var(--color-accent-strong);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  border: none;
}

.field__label {
  font-size: 15px;
  font-weight: 600;
}

/* A fieldset's legend sits outside its flex gap. */
legend.field__label {
  margin-bottom: 6px;
}

.field__input {
  width: 100%;
  min-height: 48px;
  padding: 0 14px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: 16px;
}

.holes {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 8px;
}

/* Positioned, so the hidden radio stays inside its own cell and focusing it never scrolls the page. */
.holes__hole {
  position: relative;
}

.holes__hole span {
  display: grid;
  place-items: center;
  height: 44px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  font-size: 16px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.holes__hole input:checked + span {
  border-color: var(--color-accent-strong);
  background: var(--color-accent-strong);
  color: #ffffff;
}

.holes__hole input:focus-visible + span {
  outline: 2px solid var(--color-accent-strong);
  outline-offset: 2px;
}

/* Stays at the bottom of the screen while the order scrolls behind it. */
.pay-bar {
  position: sticky;
  bottom: 0;
  z-index: 10;
  padding: 14px 16px calc(14px + var(--safe-bottom));
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: var(--color-surface);
  box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.1);
}

.pay-bar__estimate {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  color: var(--color-muted);
  font-size: 14px;
}

.pay-bar__estimate strong {
  margin-left: auto;
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
}

.pay-bar__error {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 15px;
  font-weight: 500;
}

.pay-bar__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.pay-bar__total span,
.pay-bar__total strong {
  display: block;
}

.pay-bar__total span {
  font-size: 14px;
}

.pay-bar__total strong {
  font-size: 20px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.pay-bar__location {
  margin-top: 10px;
  color: var(--color-muted);
  font-size: 13px;
}

.pay-bar__submit {
  flex: 1;
  max-width: 220px;
  min-height: 52px;
  padding: 0 16px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-strong);
  color: #ffffff;
  font-size: 16px;
  font-weight: 600;
}

.pay-bar__submit:disabled {
  opacity: 0.6;
}
</style>
