const CACHE_NAME = 'safargo-shell-v4';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('message', (event) => {
  const data = event?.data;
  if (!data) return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'CLEAR_CACHES') {
    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))).catch(() => {});
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() =>
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
          clients.forEach((c) => {
            try {
              c.postMessage({ type: 'SAFARGO_SW_ACTIVATED' });
            } catch {
              // ignore postMessage failures
            }
          });
        })
      )
  );
});

const OFFLINE_FALLBACK_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>SafarGo — Reconnecting</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:48px 20px;background:#F4F6FB;color:#0F172A;">
  <div style="width:52px;height:52px;margin:0 auto 14px;border-radius:16px;background:#009E4D;color:#fff;font-weight:800;font-size:24px;line-height:52px;">S</div>
  <h2 style="margin:0 0 8px;color:#043A22;">SafarGo — Reconnecting...</h2>
  <p style="margin:0 0 18px;font-size:14px;color:#475569;">Please check your internet connection. App will load the latest live version automatically.</p>
  <button onclick="window.location.reload()" style="background:#009E4D;color:#fff;border:none;padding:12px 24px;border-radius:12px;font-weight:700;font-size:14px;cursor:pointer;">Retry Now</button>
  <script>setTimeout(function(){window.location.reload();},4500);</script>
</body>
</html>`;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/sw.js' || url.pathname === '/manifest.json') return;

  // Never cache HTML navigation shells in SW so updated JS/CSS bundles load immediately without uninstalling
  const acceptsHtml = (req.headers.get('accept') || '').includes('text/html');
  if (req.mode === 'navigate' || acceptsHtml || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(new Request(req, { cache: 'no-store' })).catch(
        () =>
          new Response(OFFLINE_FALLBACK_HTML, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          })
      )
    );
    return;
  }

  // Network-first for icons/assets so UI updates are always live
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
