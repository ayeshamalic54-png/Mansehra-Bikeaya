import React from 'react';
import ReactDOM from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import App from './App';
import './index.css';

if (typeof window !== 'undefined' && 'caches' in window) {
  caches
    .keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== 'safargo-shell-v4').map((k) => caches.delete(k))))
    .catch(() => {});
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        reg.addEventListener('updatefound', () => {
          const nextWorker = reg.installing;
          if (!nextWorker) return;
          nextWorker.addEventListener('statechange', () => {
            if (nextWorker.state === 'installed' && navigator.serviceWorker.controller) {
              nextWorker.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });

        let lastSwCheck = 0;
        const triggerSwCheck = () => {
          const now = Date.now();
          if (now - lastSwCheck < 10000) return;
          lastSwCheck = now;
          reg.update().catch(() => {});
        };

        window.addEventListener('focus', triggerSwCheck);
        window.addEventListener('safargo-app-resume', triggerSwCheck);
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) triggerSwCheck();
        });
        setInterval(() => {
          if (!document.hidden) triggerSwCheck();
        }, 60000);
        reg.update().catch(() => {});
      })
      .catch(() => {});

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) {
        window.dispatchEvent(new Event('safargo-sw-updated'));
      }
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
