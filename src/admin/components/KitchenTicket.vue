<script setup>
// The slip the kitchen works from and the runner carries out to the hole. Invisible on screen;
// when the Orders page prints, everything else on the page is hidden and only this is printed.
// Sized for an 80 mm receipt printer (72 mm printable), and still readable on A4, where it sits
// in the top left corner. No line prices: the kitchen doesn't need them, and the total at the
// bottom is what the runner collects.
defineProps({
  order: { type: Object, required: true },
})

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const formatRupiah = (value) => `Rp ${value.toLocaleString('id-ID')}`
</script>

<template>
  <Teleport to="body">
    <div class="kitchen-ticket">
      <p class="kitchen-ticket__no">#{{ order.order_no }}</p>
      <p class="kitchen-ticket__hole">HOLE {{ order.hole }}</p>
      <p class="kitchen-ticket__name">{{ order.customer_name }}</p>
      <p class="kitchen-ticket__time">
        {{ day.format(new Date(order.created_at)) }}, ordered
        {{ clock.format(new Date(order.created_at)) }} · printed {{ clock.format(new Date()) }}
      </p>

      <table class="kitchen-ticket__lines">
        <tbody>
          <tr v-for="line in order.order_items" :key="line.id">
            <td class="kitchen-ticket__quantity">{{ line.quantity }}×</td>
            <td>
              {{ line.name }}
              <span v-if="line.note" class="kitchen-ticket__line-note">» {{ line.note }}</span>
            </td>
          </tr>
        </tbody>
      </table>

      <p v-if="order.note" class="kitchen-ticket__note">NOTE: {{ order.note }}</p>

      <p class="kitchen-ticket__total">
        <span>Total</span>
        <strong>{{ formatRupiah(order.total) }}</strong>
      </p>
    </div>
  </Teleport>
</template>

<!-- Not scoped: printing has to hide the rest of the page, which lives outside this component. -->
<style>
@media screen {
  .kitchen-ticket {
    display: none;
  }
}

@media print {
  @page {
    margin: 4mm;
  }

  /* The admin frame is a fixed-height, clipped box; the printed page needs to grow instead. */
  html,
  body {
    height: auto !important;
    overflow: visible !important;
    background: #ffffff !important;
  }

  body > :not(.kitchen-ticket) {
    display: none !important;
  }

  .kitchen-ticket {
    display: block;
    width: 72mm;
    color: #000000;
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 12pt;
    line-height: 1.35;
  }

  .kitchen-ticket p {
    margin: 0;
  }

  .kitchen-ticket__no {
    font-size: 28pt;
    font-weight: 700;
    line-height: 1.1;
  }

  /* Black band: the hole is what the runner reads first. Receipt printers print solid black;
     print-color-adjust keeps browsers from dropping the background to save ink. */
  .kitchen-ticket__hole {
    margin-top: 2mm !important;
    padding: 1mm 2mm;
    background: #000000;
    color: #ffffff;
    font-size: 20pt;
    font-weight: 700;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .kitchen-ticket__name {
    margin-top: 2mm !important;
    font-size: 14pt;
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .kitchen-ticket__time {
    font-size: 9pt;
  }

  .kitchen-ticket__lines {
    width: 100%;
    margin-top: 3mm;
    padding-top: 2mm;
    border-top: 1px dashed #000000;
    border-collapse: collapse;
  }

  .kitchen-ticket__lines td {
    padding: 1mm 0;
    vertical-align: top;
    overflow-wrap: anywhere;
  }

  .kitchen-ticket__quantity {
    width: 10mm;
    font-weight: 700;
  }

  .kitchen-ticket__line-note {
    display: block;
    font-weight: 700;
  }

  .kitchen-ticket__note {
    margin-top: 2mm !important;
    padding: 1.5mm 2mm;
    border: 1.5px solid #000000;
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .kitchen-ticket__total {
    display: flex;
    justify-content: space-between;
    margin-top: 3mm !important;
    padding-top: 2mm;
    border-top: 1px dashed #000000;
  }
}
</style>
