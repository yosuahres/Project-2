// How the delivery page sorts the orders it can see, for the runner looking at it.

// Free to take: being prepared, or sent out by the front office with nobody's name on it.
export const isAvailable = (order) =>
  order.status === 'preparing' || (order.status === 'delivering' && !order.runner_id)

export const sortDeliveries = (orders, runnerId) => {
  const isMine = (order) => order.runner_id === runnerId
  const isOut = (order) => order.status === 'delivering' && Boolean(order.runner_id)
  return {
    mine: orders.filter((order) => isOut(order) && isMine(order)),
    available: orders.filter(isAvailable),
    others: orders.filter((order) => isOut(order) && !isMine(order)),
    // Cancelled ones too: the runner may still be carrying the food. Newest first.
    finished: orders
      .filter((order) => isMine(order) && ['delivered', 'cancelled'].includes(order.status))
      .reverse(),
  }
}

// What changed between two fetches that a runner should hear about: orders newly there to take
// (or now sent out and still nobody's), and their own delivery being cancelled under them.
export const findDeliveryNews = (before, after, runnerId) => {
  const previous = new Map(before.map((order) => [order.id, order]))
  const wasMine = (order) => previous.get(order.id)?.runner_id === runnerId
  return {
    // One the runner just gave back is not news to them.
    toTake: after.filter(
      (order) =>
        isAvailable(order) && !wasMine(order) && previous.get(order.id)?.status !== order.status,
    ),
    cancelled: after.filter(
      (order) =>
        order.status === 'cancelled' &&
        wasMine(order) &&
        previous.get(order.id).status === 'delivering',
    ),
  }
}
