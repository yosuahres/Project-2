<script setup>
import QuantityStepper from './QuantityStepper.vue'
import { formatPrice } from '@/data/menu'
import { useCart } from '@/data/cart'
import { canOrder } from '@/data/orders'
import { useI18n } from '@/i18n'

defineProps({
  item: { type: Object, required: true },
})

const { t } = useI18n()
const cart = useCart()
</script>

<template>
  <article class="item" :class="{ 'is-sold-out': item.isSoldOut, 'is-orderable': canOrder }">
    <h4 class="item__name">
      {{ item.name }}
      <span v-if="item.isSoldOut" class="item__sold-out">{{ t('menu.soldOut') }}</span>
    </h4>
    <p class="item__price">{{ formatPrice(item.price) }}</p>
    <QuantityStepper
      v-if="canOrder && !item.isSoldOut"
      class="item__stepper"
      :quantity="cart.quantityOf(item.id)"
      :name="item.name"
      @add="cart.add(item.id)"
      @remove="cart.remove(item.id)"
    />
  </article>
</template>

<style scoped>
/* One line per item: name on the left where the eye scans, price on the same baseline at the right,
   then the button that adds it to the order. Long names wrap; the price never does. */
.item {
  display: flex;
  align-items: baseline;
  gap: 12px;
  min-height: 52px;
  padding: 14px 0;
}

.item__name {
  flex: 1;
  min-width: 0;
  font-size: 1rem;
  font-weight: 500;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.item__price {
  flex-shrink: 0;
  font-size: 1rem;
  font-weight: 400;
  line-height: 1.4;
  white-space: nowrap;
  font-variant-numeric: tabular-nums lining-nums;
}

/* With ordering on, the price moves under the name and the right-hand column is kept at the full
   width of "− 20 +" on every row, so picking an item never re-wraps the name or moves the row. */
.item.is-orderable {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 86px;
  align-items: center;
  column-gap: 12px;
  row-gap: 2px;
}

.is-orderable .item__name,
.is-orderable .item__price {
  grid-column: 1;
}

.is-orderable .item__price {
  font-size: 15px;
}

.item__stepper {
  grid-column: 2;
  grid-row: 1 / span 2;
  justify-content: flex-end;
}

/* Still listed so guests know it exists, but clearly not orderable today. */
.is-sold-out .item__name,
.is-sold-out .item__price {
  color: var(--color-muted);
}

.is-sold-out .item__price {
  text-decoration: line-through;
}

.item__sold-out {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--color-bg);
  color: var(--color-text);
  font-size: 13px;
  font-weight: 600;
  vertical-align: 1px;
  white-space: nowrap;
}
</style>
