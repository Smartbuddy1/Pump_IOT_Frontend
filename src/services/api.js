import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api/v1',
  withCredentials: true,
});

const getDevMockHandler = async () => {
  if (!import.meta.env.DEV) return null;
  const mod = await import('./mockStorage');
  return mod.handleMockRequest;
};

let refreshPromise = null;
const tokenListeners = new Set();

export const onTokenRefreshed = (listener) => {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
};

const decodeJwtClaims = (token) => {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
};

const readStoredUser = () => {
  try {
    const raw = sessionStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const isTokenMatchingUser = (token, userObj) => {
  if (!token || !userObj) return true;
  if (token.startsWith('mock_')) return true;
  const claims = decodeJwtClaims(token);
  if (!claims) return true;
  if (userObj.id != null && claims.id != null && String(userObj.id) !== String(claims.id)) return false;
  if (userObj.role && claims.role && String(userObj.role) !== String(claims.role)) return false;
  return true;
};

export const clearStoredSession = () => {
  sessionStorage.removeItem('token');
  sessionStorage.removeItem('user');
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  delete axios.defaults.headers.common['Authorization'];
};

export async function refreshAccessToken() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const storedUser = readStoredUser();
    const res = await axios.get(`${api.defaults.baseURL}/auth/refresh`, {
      params: storedUser?.id != null ? { expectedUserId: storedUser.id } : undefined,
      withCredentials: true,
    });
    const newToken = res.data?.success ? res.data?.data?.token : null;
    const refreshedUser = res.data?.data?.user || null;
    if (!newToken) {
      throw new Error('Refresh response did not contain an access token');
    }
    if (storedUser && (!isTokenMatchingUser(newToken, storedUser) || (refreshedUser?.id != null && storedUser.id != null && String(refreshedUser.id) !== String(storedUser.id)))) {
      throw new Error('Session switched to a different account in another tab');
    }
    sessionStorage.setItem('token', newToken);
    axios.defaults.headers.common['Authorization'] = `Bearer ${newToken}`;
    tokenListeners.forEach((cb) => {
      try { cb(newToken); } catch {}
    });
    return newToken;
  })();

  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

api.interceptors.request.use(
  (config) => {
    const token = sessionStorage.getItem('token') || localStorage.getItem('token');
    const storedUser = readStoredUser();
    if (token && storedUser && !isTokenMatchingUser(token, storedUser)) {
      clearStoredSession();
      const base = String(import.meta.env.BASE_URL || '/');
      if (typeof window !== 'undefined') {
        window.location.href = `${base.endsWith('/') ? base : `${base}/`}login`;
      }
      return Promise.reject(new axios.Cancel('Session invalidated due to account switch in another tab'));
    }
    if (token) {
      config.headers['Authorization'] = `Bearer ${token}`;
    }

    // Only allow mock interception during local Vite dev builds, never in production
    if (import.meta.env.DEV && token && token.startsWith('mock_')) {
      config.adapter = async (cfg) => {
        const handleMockRequest = await getDevMockHandler();
        let url = cfg.url || '';
        const method = (cfg.method || 'get').toLowerCase();
        let body = {};
        try {
          body = typeof cfg.data === 'string' ? JSON.parse(cfg.data) : (cfg.data || {});
        } catch (e) {
          body = cfg.data || {};
        }

        if (cfg.params && typeof cfg.params === 'object') {
          body = { ...cfg.params, ...body };
          const searchParams = new URLSearchParams();
          Object.entries(cfg.params).forEach(([k, v]) => {
            if (v !== undefined && v !== null) {
              searchParams.append(k, String(v));
            }
          });
          const paramStr = searchParams.toString();
          if (paramStr) {
            url = url.includes('?') ? `${url}&${paramStr}` : `${url}?${paramStr}`;
          }
        }

        const mockRes = handleMockRequest ? handleMockRequest(url, method, body) : { success: false };
        if (mockRes && mockRes.success === false) {
          return Promise.reject({
            response: { status: 400, data: mockRes },
            message: mockRes.message || 'Operation failed',
            config: cfg
          });
        }
        return {
          data: mockRes,
          status: 200,
          statusText: 'OK',
          headers: {},
          config: cfg,
        };
      };
    }

    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const token = sessionStorage.getItem('token') || localStorage.getItem('token');
    const method = (originalRequest?.method || 'get').toLowerCase();
    const isMutation = ['post', 'put', 'delete', 'patch'].includes(method);

    if (import.meta.env.DEV && token && token.startsWith('mock_')) {
      const handleMockRequest = await getDevMockHandler();
      const url = originalRequest?.url || '';
      let body = originalRequest?.data || {};
      try {
        if (typeof body === 'string') body = JSON.parse(body);
      } catch (e) {}
      if (originalRequest?.params && typeof originalRequest.params === 'object') {
        body = { ...originalRequest.params, ...body };
      }
      const mockRes = handleMockRequest ? handleMockRequest(url, method, body) : { success: false };
      if (mockRes && mockRes.success === false) {
        return Promise.reject({
          response: { status: 400, data: mockRes },
          message: mockRes.message || 'Operation failed'
        });
      }
      return Promise.resolve({ data: mockRes, status: 200 });
    }

    if (!isMutation && (!error.response || error.code === 'ERR_NETWORK')) {
      console.warn('[API Network Error] Backend server unreachable. Returning network error.');
      return Promise.reject(error);
    }

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      originalRequest._retry = true;
      try {
        const newToken = await refreshAccessToken();
        originalRequest.headers['Authorization'] = `Bearer ${newToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        if (token && !(import.meta.env.DEV && token.startsWith('mock_'))) {
          clearStoredSession();
          const base = String(import.meta.env.BASE_URL || '/');
          window.location.href = `${base.endsWith('/') ? base : `${base}/`}login`;
        }
        return Promise.reject(refreshError);
      }
    }
    return Promise.reject(error);
  }
);

export async function readPages(url, params, size = 500) {
  const result = [];
  let beforeId;
  while (true) {
    const response = await api.get(url, { params: { ...params, beforeId, limit: size } });
    const rows = Array.isArray(response?.data?.data) ? response.data.data : [];
    result.push(...rows);
    const lastId = rows.at(-1)?.id;
    if (rows.length < size || lastId === undefined || lastId === null || lastId === beforeId) {
      return { data: { success: true, data: result } };
    }
    beforeId = lastId;
  }
}

export default api;
