<script setup>
import AppIcon from './AppIcon.vue'
import { useI18n } from '@/i18n'
import { MAX_QUANTITY } from '@/data/cart'

// A lone "+" until the item is picked, then "− 2 +".
defineProps({
  quantity: { type: Number, required: true },
  // The item's name, for the buttons' spoken labels.
  name: { type: String, required: true },
})

const emit = defineEmits(['add', 'remove'])
const { t } = useI18n()
</script>

<template>
  <div class="stepper" :class="{ 'is-active': quantity > 0 }">
    <template v-if="quantity > 0">
      <button
        type="button"
        class="stepper__button"
        :aria-label="t('order.removeOne', { name })"
        @click="emit('remove')"
      >
        <AppIcon name="minus" :size="16" />
      </button>
      <span class="stepper__quantity" aria-live="polite">{{ quantity }}</span>
    </template>
    <button
      type="button"
      class="stepper__button stepper__button--add"
      :aria-label="t(quantity > 0 ? 'order.addOne' : 'order.add', { name })"
      :disabled="quantity >= MAX_QUANTITY"
      @click="emit('add')"
    >
      <AppIcon name="plus" :size="16" />
    </button>
  </div>
</template>

<style scoped>
.stepper {
  display: flex;
  flex-shrink: 0;
  align-items: center;
}

.stepper__button {
  position: relative;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 1.5px solid var(--color-accent-strong);
  border-radius: 50%;
  background: var(--color-surface);
  color: var(--color-accent-strong);
}

/* The circle is drawn small; the area that takes a tap stays a thumb-sized 42px. */
.stepper__button::after {
  content: '';
  position: absolute;
  inset: -6px;
}

.stepper__button:active {
  background: var(--color-accent-soft);
}

.stepper__button:disabled {
  opacity: 0.35;
}

.is-active .stepper__button--add {
  background: var(--color-accent-strong);
  color: #ffffff;
}

.stepper__quantity {
  min-width: 26px;
  font-size: 1rem;
  font-weight: 600;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
</style>
