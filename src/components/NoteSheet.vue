<script setup>
import { nextTick, ref, watch } from 'vue'
import BottomSheet from './BottomSheet.vue'
import { useI18n } from '@/i18n'

// A sheet for typing one note: for an item on the order, or for the order as a whole. Nothing
// is kept until Save; closing the sheet any other way leaves the note as it was.
const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, required: true },
  // The note as it stands, to start from.
  note: { type: String, default: '' },
  maxLength: { type: Number, required: true },
})

const emit = defineEmits(['close', 'save'])
const { t } = useI18n()

const draft = ref('')
const field = ref(null)

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    draft.value = props.note
    await nextTick()
    field.value?.focus()
  },
)

const save = () => emit('save', draft.value.trim())
</script>

<template>
  <BottomSheet :open="open" :title="title" @close="emit('close')">
    <form class="note" @submit.prevent="save">
      <textarea
        ref="field"
        v-model="draft"
        class="note__field"
        rows="3"
        enterkeyhint="done"
        :maxlength="maxLength"
        :placeholder="t('order.notePlaceholder')"
        :aria-label="title"
        @keydown.enter.prevent="save"
      />
      <p class="note__count" aria-hidden="true">{{ draft.length }}/{{ maxLength }}</p>
      <button type="submit" class="note__save">{{ t('order.saveNote') }}</button>
    </form>
  </BottomSheet>
</template>

<style scoped>
.note {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 16px text, so iOS doesn't zoom the page when the field is tapped. */
.note__field {
  width: 100%;
  padding: 12px 14px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: 16px;
  resize: none;
}

.note__count {
  color: var(--color-muted);
  font-size: 13px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.note__save {
  min-height: 52px;
  border-radius: var(--radius-sm);
  background: var(--color-accent-strong);
  color: #ffffff;
  font-size: 16px;
  font-weight: 600;
}
</style>
