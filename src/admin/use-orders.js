// The last day's orders, kept up to date while any admin page or the delivery page is open, so the
// front office hears a new order arrive whichever page they are on. Supabase's realtime service
// rings the moment an order is placed or changed, and the list is fetched again; it only ever says
// "look again", so moving to another backend means swapping that ring for a different one. Asking
// again every so often stays underneath, in case the connection drops without anyone noticing.
import { computed, ref } from 'vue'
import { describeError } from './menu-admin-api'
import { fetchOrders, watchOrderChanges } from './orders-api'
import { showToast } from './toast'

const POLL_MS = 30_000
const WINDOW_MS = 24 * 60 * 60 * 1000

export const STATUS_LABELS = {
  new: 'New',
  confirmed: 'Confirmed',
  preparing: 'Preparing',
  delivering: 'On the way',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
}

// The step each status moves on to, and what the button that does it says.
export const NEXT_STEP = {
  new: { status: 'confirmed', label: 'Confirm order' },
  confirmed: { status: 'preparing', label: 'Start preparing' },
  preparing: { status: 'delivering', label: 'Send out' },
  delivering: { status: 'delivered', label: 'Mark delivered' },
}

// For undoing a button pressed by mistake.
export const PREVIOUS_STATUS = {
  confirmed: 'new',
  preparing: 'confirmed',
  delivering: 'preparing',
  delivered: 'delivering',
}

export const isFinished = (order) => order.status === 'delivered' || order.status === 'cancelled'

const orders = ref([])
const status = ref('idle')
const loadError = ref('')
// When the list was last fetched, which is also the clock the "12 min ago" labels read.
const checkedAt = ref(new Date())

// Orders already announced, so each one chimes once.
const announcedIds = new Set()
let hasLoadedOnce = false

// Browsers keep a page silent until someone clicks or types on it. Signing in counts, but an
// admin reopened while still signed in starts silent, so the first click or key press anywhere
// turns sound on, and the Orders page asks for that click until it has had one.
const soundBlocked = ref(false)
let audio = null

const updateSoundBlocked = () => {
  soundBlocked.value = Boolean(audio) && audio.state !== 'running'
}

// On an iPad, Web Audio follows the silent switch and Control Centre mute unless the page says
// it is playing on purpose, the way a music app does (Safari 16.4 and later).
const playEvenWhenSilenced = () => {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback'
  } catch {
    // Older Safari: the silent switch wins, nothing to be done from the page.
  }
}

const unlockSound = () => {
  keepScreenOn()
  try {
    if (!audio) playEvenWhenSilenced()
    audio ??= new AudioContext()
    audio.onstatechange = updateSoundBlocked
    audio.resume().then(updateSoundBlocked, updateSoundBlocked)
    updateSoundBlocked()
  } catch {
    // No sound on this device; the toast and the badge still show, and there is nothing to ask.
    audio = null
    soundBlocked.value = false
  }
}

// iPad Safari only lets audio start from some of these, so listen for all of them.
const UNLOCK_EVENTS = ['pointerdown', 'touchend', 'click', 'keydown']

// A tablet left on the front desk dims and locks after a while, and a locked iPad runs no page
// at all: no updates, no chime. While the admin is open the screen stays on. The lock is given up
// whenever the tab is hidden, so it is asked for again each time the page comes back.
let wakeLock = null

const keepScreenOn = async () => {
  if (!navigator.wakeLock || document.visibilityState !== 'visible') return
  if (wakeLock && !wakeLock.released) return
  try {
    wakeLock = await navigator.wakeLock.request('screen')
  } catch {
    // Refused (low battery mode, or not allowed yet); the next tap tries again.
  }
}

const letScreenSleep = () => {
  wakeLock?.release().catch(() => {})
  wakeLock = null
}

// Two rising tones, played twice, loud enough to carry across a front office.
export const chime = () => {
  if (!audio) return
  if (audio.state !== 'running') {
    audio.resume().catch(() => {})
    return
  }
  for (const [index, frequency] of [880, 1175, 880, 1175].entries()) {
    const start = audio.currentTime + index * 0.18 + (index >= 2 ? 0.25 : 0)
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.frequency.value = frequency
    volume.gain.setValueAtTime(0.4, start)
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.3)
    tone.connect(volume).connect(audio.destination)
    tone.start(start)
    tone.stop(start + 0.3)
  }
}

// Orders a guest called off while the page was watching: the card leaves the Active tab on its
// own, and someone may have been about to confirm it.
const announceGuestCancels = (fetched) => {
  const before = new Map(orders.value.map((order) => [order.id, order.status]))
  for (const order of fetched) {
    const was = before.get(order.id)
    if (order.cancelled_by_guest && order.status === 'cancelled' && was && was !== 'cancelled') {
      showToast(
        `Order #${order.order_no} (${order.customer_name}) was cancelled by the guest.`,
        'error',
      )
    }
  }
}

// What the front office hears about. The delivery page passes its own to startOrderWatch.
const announceNew = (fetched, { isFirstLoad }) => {
  const fresh = fetched.filter((order) => order.status === 'new' && !announcedIds.has(order.id))
  for (const order of fetched) announcedIds.add(order.id)
  // Orders already waiting when the admin was opened are on screen; they are not news.
  if (isFirstLoad) return
  announceGuestCancels(fetched)
  if (!fresh.length) return
  chime()
  for (const order of fresh) {
    showToast(`New order #${order.order_no}: ${order.customer_name}, hole ${order.hole}.`)
  }
}

let loading = null
let loadAgain = false

// One fetch at a time; a ring that arrives mid-fetch gets one more fetch after it, so a burst of
// changes never leaves the list a step behind.
const load = async () => {
  if (loading) {
    loadAgain = true
    return loading
  }
  loading = fetchLatest()
  try {
    await loading
  } finally {
    loading = null
  }
  if (loadAgain && timer) {
    loadAgain = false
    await load()
  }
}

const fetchLatest = async () => {
  if (status.value === 'idle') status.value = 'loading'
  try {
    const fetched = await fetchOrders(new Date(Date.now() - WINDOW_MS))
    // Signed out while this was on its way.
    if (!timer) return
    announce(fetched, { before: orders.value, isFirstLoad: !hasLoadedOnce })
    hasLoadedOnce = true
    orders.value = fetched
    checkedAt.value = new Date()
    loadError.value = ''
    status.value = 'ready'
  } catch (cause) {
    // Keep showing the last list if there is one; the next tick tries again.
    loadError.value = describeError(cause)
    if (status.value !== 'ready') status.value = 'error'
  }
}

let timer = null
let announce = announceNew
let stopWatching = null

// Browsers slow timers in a hidden tab, so coming back to it checks straight away.
const loadWhenShown = () => {
  if (document.visibilityState !== 'visible') return
  load()
  keepScreenOn()
}

// Called by the admin frame, and the delivery page, as it appears and goes. `announcer` is called
// with each list fetched, before it replaces the one on screen.
export const startOrderWatch = (announcer = announceNew) => {
  if (timer) return
  announce = announcer
  timer = setInterval(load, POLL_MS)
  stopWatching = watchOrderChanges(load)
  document.addEventListener('visibilitychange', loadWhenShown)
  unlockSound()
  for (const event of UNLOCK_EVENTS) document.addEventListener(event, unlockSound, true)
  load()
}

export const stopOrderWatch = () => {
  clearInterval(timer)
  timer = null
  stopWatching?.()
  stopWatching = null
  loadAgain = false
  document.removeEventListener('visibilitychange', loadWhenShown)
  for (const event of UNLOCK_EVENTS) document.removeEventListener(event, unlockSound, true)
  letScreenSleep()
  status.value = 'idle'
  orders.value = []
  announcedIds.clear()
  hasLoadedOnce = false
}

// Puts a saved order in place of its old self.
const upsert = (saved) => {
  orders.value = orders.value.map((order) => (order.id === saved.id ? saved : order))
}

const newCount = computed(() => orders.value.filter((order) => order.status === 'new').length)

export const useOrders = () => ({
  orders,
  status,
  loadError,
  checkedAt,
  newCount,
  soundBlocked,
  turnOnSound: unlockSound,
  reload: load,
  upsert,
})
