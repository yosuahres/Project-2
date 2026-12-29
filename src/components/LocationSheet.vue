<script setup>
import AppIcon from './AppIcon.vue'
import BottomSheet from './BottomSheet.vue'
import { useI18n } from '@/i18n'

// Asks the guest to share their location, saying why before the phone's own question appears.
// With `isRetry` it asks a second time: a browser that was told no often won't show its question
// again, so this explains how to turn location back on.
defineProps({
  open: { type: Boolean, default: false },
  isRetry: { type: Boolean, default: false },
  isLocating: { type: Boolean, default: false },
  // What the button for going on without a location says.
  skipLabel: { type: String, required: true },
})

const emit = defineEmits(['share', 'skip', 'close'])
const { t } = useI18n()
</script>

<template>
  <BottomSheet
    :open="open"
    :title="t(isRetry ? 'location.retryTitle' : 'location.title')"
    @close="emit('close')"
  >
    <p class="location__text">{{ t(isRetry ? 'location.retryText' : 'location.text') }}</p>
    <ul v-if="isRetry" class="location__steps">
      <li>{{ t('location.stepsIphone') }}</li>
      <li>{{ t('location.stepsAndroid') }}</li>
    </ul>
    <div class="location__actions">
      <button type="button" class="location__share" :disabled="isLocating" @click="emit('share')">
        <AppIcon name="pin" :size="20" />
        <template v-if="isLocating">{{ t('order.locating') }}</template>
        <template v-else>{{ t(isRetry ? 'location.tryAgain' : 'location.share') }}</template>
      </button>
      <button type="button" class="location__skip" :disabled="isLocating" @click="emit('skip')">
        {{ skipLabel }}
      </button>
    </div>
  </BottomSheet>
</template>

<style scoped>
.location__text,
.location__steps {
  color: var(--color-muted);
}

.location__steps {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
  padding-left: 18px;
  font-size: 14px;
  list-style: disc;
}

.location__actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 16px;
}

.location__share,
.location__skip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 52px;
  border-radius: var(--radius-sm);
  font-size: 16px;
  font-weight: 600;
}

.location__share {
  background: var(--color-accent-strong);
  color: #ffffff;
}

.location__skip {
  border: 1px solid var(--color-border-strong);
}

.location__share:disabled,
.location__skip:disabled {
  opacity: 0.6;
}
</style>
