// Added to the generated service worker.

// ---- Notifications from the server -----------------------------------------------------------
// A push carries nothing. It only wakes this worker, which asks the server what happened (using the
// trip key saved on this device) and shows that. If the app is on screen, nothing is shown at all.

const open = (name) =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const all = (db, store) =>
  new Promise((resolve) => {
    try {
      const request = db.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

async function whatHappened() {
  const db = await open('trek');
  try {
    const trips = await all(db, 'trips');
    const device = (await all(db, 'kv')).find((row) => row.k === 'device')?.v;
    if (!device) return null;
    for (const trip of trips) {
      const res = await fetch(`/api/trips/${trip.id}/push/note?device=${encodeURIComponent(device)}`, { headers: { Authorization: `Bearer ${trip.key}` } }).catch(() => null);
      const note = res && res.ok ? (await res.json()).note : null;
      if (note) return note;
    }
    return null;
  } finally {
    db.close();
  }
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const note = await whatHappened().catch(() => null);
      // Open and on screen: the app shows it itself. (The server already avoids knocking then; this covers the moment in between.)
      if (windows.some((w) => w.visibilityState === 'visible')) return;
      const shown = note ?? { title: 'Trip Companion', body: 'Something new in your trip.', tag: 'trip', url: '/' };
      const urgent = String(shown.tag).startsWith('alert-');
      await self.registration.showNotification(shown.title, {
        body: shown.body,
        tag: shown.tag, // the same kind replaces the one already showing, so they never pile up
        renotify: urgent || shown.tag === 'chat',
        requireInteraction: urgent,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        data: { url: shown.url },
      });
    })(),
  );
});

// ---- Tapping a notification ------------------------------------------------------------------
self.addEventListener('notificationclick', (event) => {
  const card = event.notification.tag === 'emergency-card';
  const url = card ? '/card' : (event.notification.data && event.notification.data.url) || '/';
  // The emergency-card notification is left in place on purpose: it should stay until its owner swipes it away.
  if (!card) event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const w of windows) if ('focus' in w) return w.navigate(url).then((c) => (c ?? w).focus());
      return self.clients.openWindow(url);
    }),
  );
});
