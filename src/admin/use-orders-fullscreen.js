// Orders on a screen of their own, for a tablet left on the front desk: the admin's sidebar and
// top bar step aside, and where the browser allows it (iPad Safari does, an iPhone does not) its
// own address bar and tabs go too. Leaving the browser's full screen, with Esc or its own
// controls, leaves this as well, so the two never disagree.
import { ref } from 'vue'

export const isOrdersFullscreen = ref(false)

const browserFullscreenElement = () =>
  document.fullscreenElement ?? document.webkitFullscreenElement ?? null

const onBrowserChange = () => {
  if (!browserFullscreenElement()) exitOrdersFullscreen()
}

const onKeydown = (event) => {
  if (event.key === 'Escape') exitOrdersFullscreen()
}

const stopListening = () => {
  document.removeEventListener('fullscreenchange', onBrowserChange)
  document.removeEventListener('webkitfullscreenchange', onBrowserChange)
  document.removeEventListener('keydown', onKeydown)
}

export const enterOrdersFullscreen = async () => {
  if (isOrdersFullscreen.value) return
  isOrdersFullscreen.value = true
  document.addEventListener('keydown', onKeydown)

  const root = document.documentElement
  const request = root.requestFullscreen ?? root.webkitRequestFullscreen
  if (!request) return
  try {
    await request.call(root)
    document.addEventListener('fullscreenchange', onBrowserChange)
    document.addEventListener('webkitfullscreenchange', onBrowserChange)
  } catch {
    // Refused; the admin's own frame is still out of the way.
  }
}

export const exitOrdersFullscreen = () => {
  if (!isOrdersFullscreen.value) return
  isOrdersFullscreen.value = false
  stopListening()
  if (!browserFullscreenElement()) return
  try {
    const exit = document.exitFullscreen ?? document.webkitExitFullscreen
    Promise.resolve(exit.call(document)).catch(() => {})
  } catch {
    // Already on its way out.
  }
}
