<script setup>
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import logo from '@/assets/icons/ip-logo.png'
import { useI18n } from '@/i18n'
import { formatHours, getTodayHours } from '@/data/menu'
import { useMenu } from '@/data/menu-store'

const props = defineProps({
  // Which page the "Discover More" button leads to.
  discover: {
    type: String,
    required: true,
    validator: (value) => ['menu', 'fields'].includes(value),
  },
})

const { lang, t } = useI18n()
const { outlet } = useMenu()

const todayHours = computed(() => {
  if (!outlet.value) return ''
  const hours = formatHours(getTodayHours(outlet.value))
  return hours ? t('intro.openToday', { hours }) : t('intro.closedToday')
})
const discoverIcon = computed(() => (props.discover === 'menu' ? 'utensils' : 'flag'))
</script>

<template>
  <section class="intro">
    <img :src="logo" alt="Indah Puri" class="intro__logo" width="343" height="153" />

    <!-- One card: the outlet (leading to About), the way to the other page, and under them
         whatever the page adds, such as the link to an order on its way. -->
    <div class="intro__card">
      <div class="intro__row">
        <RouterLink v-if="outlet" :to="{ name: 'about', params: { lang } }" class="intro__outlet">
          <h1 class="intro__name">{{ outlet.name }}</h1>
          <p class="intro__hours">{{ todayHours }}</p>
        </RouterLink>
        <RouterLink :to="{ name: discover, params: { lang } }" class="intro__pill">
          <AppIcon :name="discoverIcon" :size="16" />
          {{ t(`nav.${discover}`) }}
        </RouterLink>
      </div>
      <slot />
    </div>
  </section>
</template>

<style scoped>
/* Kept short: guests come for the menu, so it should start well inside the first screen. */
.intro {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0 16px 8px;
}

/* Sits up in the header's row, beside the menu button, instead of taking a band of its own. */
.intro__logo {
  width: min(170px, 46%);
  height: auto;
  margin: calc(-1 * var(--header-height) + 8px) auto 0;
}

.intro__card {
  overflow: hidden;
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.intro__row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 12px 16px;
}

.intro__outlet {
  flex: 1;
  min-width: 0;
}

.intro__name {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
}

.intro__hours {
  margin-top: 2px;
  color: var(--color-muted);
  font-size: 13px;
}

.intro__pill {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  transition: background-color 0.15s ease;
}

.intro__pill:active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
}
</style>
