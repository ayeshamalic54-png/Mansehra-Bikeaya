import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { apiRequest, getStoredToken, setStoredToken } from '../api/client';

const AuthContext = createContext(null);

function getRunningBundleScript() {
  if (typeof document === 'undefined') return '';
  const el = document.querySelector('script[src*="/assets/index-"], script[src*="assets/index-"]');
  if (!el) return '';
  try {
    return new URL(el.src, window.location.origin).pathname;
  } catch {
    return el.getAttribute('src') || '';
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [bootstrap, setBootstrap] = useState({
    zones: [],
    pricing_rules: [],
    settings: {},
    releases: [],
  });
  const [loading, setLoading] = useState(true);
  const [serverWaking, setServerWaking] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [dbError, setDbError] = useState(null);
  const lastSyncRef = useRef(0);

  const checkLiveBuildAndUpdate = (data) => {
    const runningScript = getRunningBundleScript();
    const serverScript = data?.asset_script || '';
    const serverBuildId = data?.build_id || '';
    if (
      runningScript.includes('/assets/index-') &&
      serverScript.includes('/assets/index-') &&
      runningScript !== serverScript &&
      serverBuildId &&
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem('safargo_reloaded_build') !== serverBuildId
    ) {
      sessionStorage.setItem('safargo_reloaded_build', serverBuildId);
      setUpdatingApp(true);
      if (typeof window !== 'undefined' && 'caches' in window) {
        caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
          .catch(() => {});
      }
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker
          .getRegistration()
          .then((reg) => {
            if (reg?.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            return reg?.update();
          })
          .catch(() => {});
      }
      fetch('/', { cache: 'reload' })
        .catch(() => {})
        .finally(() => {
          window.location.reload();
        });
      return true;
    }
    return false;
  };

  const refreshBootstrap = async ({ retryOnWake = false } = {}) => {
    const maxAttempts = retryOnWake ? 6 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const data = await apiRequest('/api/public/bootstrap', { auth: false });
        setBootstrap(data);
        setServerWaking(false);
        setDbError(null);
        lastSyncRef.current = Date.now();
        checkLiveBuildAndUpdate(data);
        return true;
      } catch (err) {
        if (err?.code === 'db_quota_exceeded' || err?.code === 'db_unavailable') {
          setServerWaking(false);
          setDbError({
            code: err.code,
            message: err.message,
          });
          return false;
        }
        if (attempt < maxAttempts) {
          setServerWaking(true);
          await new Promise((r) => setTimeout(r, 4000));
        } else {
          console.error('Bootstrap error:', err);
        }
      }
    }
    setServerWaking(false);
    return false;
  };

  const refreshMe = async () => {
    const token = getStoredToken();
    if (!token) {
      setUser(null);
      return null;
    }
    try {
      const res = await apiRequest('/api/auth/me');
      setUser(res.user);
      return res.user;
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        setStoredToken(null);
        setUser(null);
      }
      return null;
    }
  };

  useEffect(() => {
    (async () => {
      await refreshBootstrap({ retryOnWake: true });
      await refreshMe();
      setLoading(false);
    })();
  }, []);

  // Auto-sync live Admin toggles, settings, and newly deployed builds when user resumes or keeps app open
  useEffect(() => {
    const syncNow = (force = false) => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      if (!force && now - lastSyncRef.current < 8000) return;
      refreshBootstrap({ retryOnWake: false });
    };
    const onVisible = () => {
      if (!document.hidden) syncNow(false);
    };
    const onFocus = () => syncNow(false);
    const onResume = () => syncNow(true);
    const onSwUpdated = () => syncNow(true);

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('safargo-app-resume', onResume);
    window.addEventListener('safargo-sw-updated', onSwUpdated);
    const timer = setInterval(() => {
      if (!document.hidden) syncNow(false);
    }, 45000);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('safargo-app-resume', onResume);
      window.removeEventListener('safargo-sw-updated', onSwUpdated);
    };
  }, []);

  const login = async (phone_or_email, password) => {
    const res = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { phone_or_email, password },
      auth: false,
    });
    setStoredToken(res.access_token);
    setUser(res.user);
    return res.user;
  };

  const register = async (payload) => {
    const res = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: payload,
      auth: false,
    });
    setStoredToken(res.access_token);
    setUser(res.user);
    return res.user;
  };

  const logout = () => {
    setStoredToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        bootstrap,
        loading,
        serverWaking,
        updatingApp,
        dbError,
        login,
        register,
        logout,
        refreshMe,
        refreshBootstrap,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
