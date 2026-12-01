// Requests to the backend in flight, so the app shell can show that something
// is loading. apiRequest reports each request; ActivityBar listens.
let pendingRequests = 0;
const listeners = new Set();

export function changePendingRequests(delta) {
  pendingRequests = Math.max(0, pendingRequests + delta);
  listeners.forEach((listener) => listener(pendingRequests));
}

export function subscribeToRequests(listener) {
  listeners.add(listener);
  listener(pendingRequests);
  return () => { listeners.delete(listener); };
}
