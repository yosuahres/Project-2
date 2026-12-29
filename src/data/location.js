// Where the phone is, to show an order comes from the resort. The database decides whether it does
// (supabase/migrations/0007_order_location.sql).
const FIX_TIMEOUT_MS = 10_000
// Some in-app browsers never answer at all, and the browser's own timeout does not start until
// the guest has answered its question.
const GIVE_UP_MS = 30_000
const MAX_AGE_MS = 60_000

// { lat, lng, accuracy } with accuracy in metres, or null when the phone can't or won't say.
// Never throws: an order goes through without a position, marked for the front office to check.
export const locatePhone = () =>
  new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve(null)
      return
    }
    const giveUp = setTimeout(() => resolve(null), GIVE_UP_MS)
    const finish = (position) => {
      clearTimeout(giveUp)
      resolve(position)
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        finish({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }),
      () => finish(null),
      { enableHighAccuracy: true, timeout: FIX_TIMEOUT_MS, maximumAge: MAX_AGE_MS },
    )
  })

// Whether to ask as the menu opens: once per visit, and not when the phone already allows it.
const ASKED_KEY = 'indah-puri:location-asked'

export const shouldAskAtStart = async () => {
  if (!navigator.geolocation) return false
  try {
    if (sessionStorage.getItem(ASKED_KEY)) return false
  } catch {
    // Storage can be unavailable (private mode); ask anyway.
  }
  try {
    const { state } = await navigator.permissions.query({ name: 'geolocation' })
    return state !== 'granted'
  } catch {
    // Older browsers can't say.
    return true
  }
}

export const stopAskingAtStart = () => {
  try {
    sessionStorage.setItem(ASKED_KEY, '1')
  } catch {
    // As above: the guest is asked again next time the menu opens.
  }
}
