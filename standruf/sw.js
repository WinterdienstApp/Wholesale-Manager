// Zeigt Mitteilungen an, auch wenn Standruf zu und das Handy gesperrt ist.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let m = {}; try { m = e.data.json(); } catch { /* leer */ }
  // Empfang bestätigen, damit Stand 2 sieht, dass die Meldung auf dem Handy ist
  if (m.id) e.waitUntil(fetch("/api/empfang", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: m.id, weg: "push" }) }).catch(() => {}));
  e.waitUntil(self.registration.showNotification(m.titel || "Standruf", { body: m.text || "", tag: m.tag || "standruf", renotify: true, icon: "/icon.png", vibrate: [300, 120, 300] }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const [f] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    return f ? f.focus() : self.clients.openWindow("/");
  })());
});
