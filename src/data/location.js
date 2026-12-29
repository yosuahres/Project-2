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
