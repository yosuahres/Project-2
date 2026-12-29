<script setup>
import { onMounted, ref } from 'vue'
import LocationSheet from './LocationSheet.vue'
import { useI18n } from '@/i18n'
import { locatePhone, shouldAskAtStart, stopAskingAtStart } from '@/data/location'

// Asks for the location as the menu opens, once per visit, and once more if the answer is no.
// Checkout asks again before sending, so nothing here stops a guest from just reading the menu.
const { t } = useI18n()
const isOpen = ref(false)
const isRetry = ref(false)
const isLocating = ref(false)

onMounted(async () => {
  isOpen.value = await shouldAskAtStart()
})

const close = () => {
  stopAskingAtStart()
  isOpen.value = false
}

const share = async () => {
  isLocating.value = true
  const position = await locatePhone()
  isLocating.value = false
  if (position) close()
  else isRetry.value = true
}
</script>

<template>
  <LocationSheet
    :open="isOpen"
    :is-retry="isRetry"
    :is-locating="isLocating"
    :skip-label="t('location.browse')"
    @share="share"
    @skip="close"
    @close="close"
  />
</template>
