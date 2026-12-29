<script setup>
import { formatPrice } from '@/data/menu'

// One order as a runner needs it: the hole first and largest, then who, what, and how much to
// collect. The buttons go in the slot.
defineProps({
  order: { type: Object, required: true },
  isMine: { type: Boolean, default: false },
})
</script>

<template>
  <article class="card" :class="{ 'card--mine': isMine }">
    <header class="card__head">
      <span class="card__hole">Hole {{ order.hole }}</span>
      <span class="card__no">#{{ order.order_no }}</span>
    </header>
    <p class="card__name">{{ order.customer_name }}</p>

    <ul class="card__lines">
      <li v-for="line in order.order_items" :key="line.id">
        <span class="card__quantity">{{ line.quantity }}×</span>
        <span class="card__item">
          {{ line.name }}
          <span v-if="line.note" class="card__line-note">{{ line.note }}</span>
        </span>
      </li>
    </ul>

    <p v-if="order.note" class="card__note">Note: {{ order.note }}</p>

    <p class="card__total">
      <span>Total</span>
      <strong>{{ formatPrice(order.total) }}</strong>
    </p>

    <footer class="card__actions"><slot /></footer>
  </article>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--line-12);
  border-radius: 12px;
}

.card--mine {
  border-color: var(--n-900);
  box-shadow: 0 0 0 1px var(--n-900);
}

.card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}

.card__hole {
  font-size: 28px;
  font-weight: 700;
  line-height: 1.1;
}

.card__no {
  color: var(--n-500);
  font-size: 16px;
  font-weight: 600;
}

.card__name {
  font-size: 17px;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.card__lines {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 12px;
  border-top: 1px solid var(--line-8);
  font-size: 16px;
}

.card__lines li {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.card__quantity {
  flex-shrink: 0;
  min-width: 28px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.card__item {
  min-width: 0;
  overflow-wrap: anywhere;
}

.card__line-note {
  display: block;
  color: var(--orange-700);
  font-size: 14px;
}

.card__note {
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--orange-100);
  color: var(--orange-700);
  overflow-wrap: anywhere;
}

.card__total {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding-top: 12px;
  border-top: 1px solid var(--line-8);
  color: var(--n-600);
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.card__total strong {
  color: var(--n-900);
  font-weight: 600;
}

.card__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
