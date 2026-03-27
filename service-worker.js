const CACHE_NAME = 'otask-smart-v2';
const urlsToCache = [
  './',
  './index.html',
  './home.html',
  './admin_auth.html',
  './profile.html',
  './Race.html',
  './settings.html',
  './explore.html',
  './admin_core.html',
  './header.html',
  './sidebar.html',
  './assets/css/style.css',
  './assets/js/main.js',
  './manifest.json'
];

// Install Event - Caching core files
self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('Opened cache');
        return cache.addAll(urlsToCache);
      })
      .catch(err => console.error('Cache error:', err))
  );
});

// Fetch Event - Serving cached content when offline
self.addEventListener('fetch', event => {
  event.respondWith(
    caches.match(event.request)
      .then(response => {
        // Cache hit - return response
        if (response) {
          return response;
        }

        // Clone the request because it's a one-time-use stream
        const fetchRequest = event.request.clone();

        return fetch(fetchRequest).then(
          function(response) {
            // Check if we received a valid response
            if(!response || response.status !== 200 || response.type !== 'basic') {
              return response;
            }

            // Clone the response because it's a stream too
            const responseToCache = response.clone();

            caches.open(CACHE_NAME)
              .then(function(cache) {
                // Ignore API/dynamic requests from caching
                if (event.request.url.startsWith(self.location.origin)) {
                   cache.put(event.request, responseToCache);
                }
              });

            return response;
          }
        ).catch(() => {
          // If network fails and we are trying to access a page, return the cached index/home
          if (event.request.mode === 'navigate') {
             return caches.match('./home.html');
          }
        });
      })
  );
});

// Activate Event - Clean up old caches
self.addEventListener('activate', event => {
  const cacheWhitelist = [CACHE_NAME];
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheWhitelist.indexOf(cacheName) === -1) {
            return caches.delete(cacheName);
          }
        })
      );
    })
  );
  self.clients.claim();
});
