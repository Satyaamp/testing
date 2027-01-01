const CACHE_NAME = "dhanrekha-v260"; // UPDATE THIS VERSION ON EVERY DEPLOY TO FORCE REFRESH

const STATIC_ASSETS = [
  "/",
  "/login",
  "/signup",
  "/dashboard",
  "/monthly",
  "/yearly",
  "/history",
  "/patches",
  "/profile",
  "/statement",
  "/shared.html",
  "/forgot-password",

  "/css/index.css",
  "/css/loader.css",
  "/css/glass.css",
  "/css/dashboard.css",
  "/css/monthly.css",
  "/css/history.css",
  "/css/quickSearch.css",

  "/js/api.js",
  "/js/authGuard.js",
  "/js/home.js",
  "/js/auth.js",
  "/js/signup.js",
  "/js/dashboard.js",
  "/js/monthly.js",
  "/js/history.js",
  "/js/patches.js",
  "/js/statement.js",
  "/js/quickSearch.js",
  "/js/expenseAttachment.js",

  "/assets/logo1.png",
  "/assets/banner.png",

  //ICONS (IMPORTANT FOR PWA INSTALL)
  "/assets/icons/icon-72.png",
  "/assets/icons/icon-96.png",
  "/assets/icons/icon-128.png",
  "/assets/icons/icon-144.png",
  "/assets/icons/icon-152.png",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-384.png",
  "/assets/icons/icon-512.png"
];

/* ================================
   INSTALL
================================ */
self.addEventListener("install", event => {
  console.log("Service Worker installing...");
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      console.log("Caching static assets");
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting(); // force activate
});

/* ================================
   ACTIVATE
================================ */
self.addEventListener("activate", event => {
  console.log("🚀 Service Worker activating...");
  event.waitUntil(
    Promise.all([
      // Delete old caches
      caches.keys().then(keys =>
        Promise.all(
          keys.map(key => {
            if (key !== CACHE_NAME) {
              console.log("🧹 Deleting old cache:", key);
              return caches.delete(key);
            }
          })
        )
      ),
      self.clients.claim() // take control immediately
    ])
  );
});

/* ================================
   FETCH
================================ */
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // 1. Network First for HTML/Navigation, JS, and CSS (Ensures latest deploy always appears)
  const isCodeOrPage =
    event.request.mode === "navigate" ||
    url.pathname.indexOf(".") === -1 ||
    /\.(js|css)$/i.test(url.pathname);

  if (isCodeOrPage) {
    event.respondWith(
      fetch(event.request)
        .then(networkResponse => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
          }
          return networkResponse;
        })
        .catch(() => caches.match(event.request))
    );
  } else {
    // 2. Cache First for Static Media (Images, Icons, Fonts)
    event.respondWith(
      caches.match(event.request).then(cached => {
        if (cached) return cached;
        return fetch(event.request).then(response => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
          }
          return response;
        });
      })
    );
  }
});

/* ================================
   WEB PUSH NOTIFICATIONS
================================ */
self.addEventListener("push", event => {
  let data = {
    title: "🔔 Dhan₹ekha Daily Reminder",
    body: "Have you logged your expenses for today? Tap to record your spending!",
    icon: "/assets/icons/icon-192.png",
    badge: "/assets/icons/icon-72.png",
    url: "/dashboard?action=add-expense"
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    } catch (e) {
      data.body = event.data.text();
    }
  }

  const options = {
    body: data.body,
    icon: data.icon || "/assets/icons/icon-192.png",
    badge: "/assets/icons/icon-72.png",
    ...(data.silent ? { silent: true } : { vibrate: [100, 50, 100] }),
    ...(data.requireInteraction ? { requireInteraction: true } : {}),
    ...(data.tag ? { tag: data.tag, renotify: data.renotify !== undefined ? Boolean(data.renotify) : true } : {}),
    data: {
      url: data.url || "/dashboard?action=add-expense",
      action: (data.data && data.data.action) || "add-expense"
    }
  };

  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || "/dashboard?action=add-expense";
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(async clientList => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          try {
            if ("navigate" in client) await client.navigate(targetUrl);
          } catch (_) {
            // Fallback handled by focus or openWindow below
          }
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
