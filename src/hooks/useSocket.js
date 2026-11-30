import { useEffect, useState } from 'react';
import axios from 'axios';
import { io } from 'socket.io-client';

const getSocketConfig = () => {
  let url = 'http://localhost:5000';
  let path = '/socket.io';

  if (typeof window !== 'undefined') {
    url = window.location.origin;
    const isP2t = window.location.pathname.startsWith('/p2t') || 
                  (import.meta.env.VITE_API_BASE_URL || '').includes('p2t-backend') ||
                  (import.meta.env.VITE_SERVER_URL || '').includes('p2t-backend');
    if (isP2t) {
      path = '/p2t-backend/socket.io';
    }
  } else {
    const envUrl = import.meta.env.VITE_SERVER_URL || import.meta.env.VITE_API_BASE_URL;
    if (envUrl && !envUrl.startsWith('/')) {
      url = envUrl.replace(/\/api\/v1\/?$/, '');
    }
  }

  return { url, path };
};

const { url: socketUrl, path: socketPath } = getSocketConfig();

export const socket = io(socketUrl, {
  path: socketPath,
  autoConnect: false,
  withCredentials: true,
  transports: ['websocket', 'polling']
});

export const disconnectSocket = () => socket.disconnect();

let refreshingPromise = null;
async function refreshSocket() {
  const oldToken = sessionStorage.getItem('token');
  if (!oldToken) return;
  if (refreshingPromise) return refreshingPromise;
  refreshingPromise = (async () => {
    try {
      const { refreshAccessToken } = await import('../services/api');
      const token = await refreshAccessToken();
      socket.auth = { token };
      if (!socket.connected) socket.connect();
    } catch (err) {
      socket.disconnect();
      const status = err?.response?.status;
      const msg = String(err?.message || '');
      if (status === 401 || status === 403 || msg.includes('Session switched')) {
        try {
          const { clearStoredSession } = await import('../services/api');
          clearStoredSession();
          const base = String(import.meta.env.BASE_URL || '/');
          if (typeof window !== 'undefined' && !window.location.pathname.endsWith('/login')) {
            window.location.href = `${base.endsWith('/') ? base : `${base}/`}login`;
          }
        } catch {}
      }
    } finally {
      refreshingPromise = null;
    }
  })();
  return refreshingPromise;
}

socket.on('connect_error', error => {
  const msg = String(error?.message || '').toLowerCase();
  if (msg.includes('session expired') || msg.includes('jwt expired') || msg.includes('unauthorized')) {
    refreshSocket();
  }
});
socket.on('disconnect', reason => {
  if (reason === 'io server disconnect' && sessionStorage.getItem('token')) refreshSocket();
});

export const useSocket = () => {
  const [isConnected, setIsConnected] = useState(socket.connected);
  useEffect(() => {
    let cleanupTokenSync = () => {};
    import('../services/api').then(({ onTokenRefreshed }) => {
      cleanupTokenSync = onTokenRefreshed((newToken) => {
        socket.auth = { token: newToken };
        if (socket.connected) {
          socket.disconnect().connect();
        }
      });
    }).catch(() => {});

    const token = sessionStorage.getItem('token');
    const connected = () => setIsConnected(true);
    const disconnected = () => setIsConnected(false);
    socket.on('connect', connected);
    socket.on('disconnect', disconnected);
    if (token && !socket.connected) {
      socket.auth = { token };
      socket.connect();
    }
    return () => {
      cleanupTokenSync();
      socket.off('connect', connected);
      socket.off('disconnect', disconnected);
    };
  }, []);
  return { socket, isConnected };
};
