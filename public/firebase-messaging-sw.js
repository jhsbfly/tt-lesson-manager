self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = {};
  }
  const n = payload.notification || payload.data || {};
  const title = n.title || "탁구 레슨 라이브";
  const options = {
    body: n.body || "레슨 알림이 도착했습니다.",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    vibrate: [250, 120, 250],
    tag: n.tag || "tt-lesson-fcm",
    renotify: true,
    data: { url: n.url || "/" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow(targetUrl) : undefined;
    })
  );
});
