// 오프라인 지원: 앱 파일을 캐시해 두고, 온라인이면 뒤에서 새 버전으로 갱신한다.
const CACHE = 'jindo-bookmark-v0.5.3';
const ASSETS = [
  './', './index.html', './styles.css', './app.js', './db.js', './sync.js', './config.js', './terms.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // 앱 화면(주소가 / 또는 index.html)만 index.html로 다룬다.
  // 다른 파일을 주소창으로 직접 열었을 때 그 내용이 앱 화면 자리에 저장되면 앱이 깨진다.
  const appPage = req.mode === 'navigate' && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'));
  if (req.mode === 'navigate' && !appPage) return;
  const key = appPage ? './index.html' : req;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(key, { ignoreSearch: true });
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(key, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    })
  );
});
