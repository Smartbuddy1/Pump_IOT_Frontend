import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

const guardedEmitters = new WeakSet();
const guardEmitter = (emitter) => {
  if (!emitter || typeof emitter.on !== 'function' || guardedEmitters.has(emitter)) return;
  guardedEmitters.add(emitter);
  emitter.on('error', () => {});
};

const socketResetGuardPlugin = () => ({
  name: 'socket-reset-guard',
  configureServer(server) {
    const httpServer = server.httpServer;
    if (httpServer && typeof httpServer.on === 'function') {
      httpServer.on('connection', (socket) => guardEmitter(socket));
      httpServer.on('secureConnection', (socket) => guardEmitter(socket));
      httpServer.on('request', (req, res) => {
        guardEmitter(req);
        guardEmitter(req?.socket);
        guardEmitter(res);
        guardEmitter(res?.socket);
      });
      httpServer.on('upgrade', (req, socket) => {
        guardEmitter(req);
        guardEmitter(req?.socket);
        guardEmitter(socket);
      });
      httpServer.on('clientError', (_err, socket) => {
        guardEmitter(socket);
        if (socket && !socket.destroyed && typeof socket.destroy === 'function') {
          try {
            socket.destroy();
          } catch {}
        }
      });
    }

    if (server.ws && typeof server.ws.on === 'function') {
      server.ws.on('error', () => {});
      server.ws.on('connection', (client, req) => {
        guardEmitter(client);
        guardEmitter(client?._socket);
        guardEmitter(req);
        guardEmitter(req?.socket);
      });
    }
  },
});

const attachProxySafety = (proxy, { spoofOrigin = true } = {}) => {
  const handleProxyReset = (_err, req, res) => {
    // Ignore transient client/backend resets (Node 24 throws unhandled error otherwise)
    guardEmitter(req);
    guardEmitter(req?.socket);
    guardEmitter(res);
    if (res && !res.headersSent && typeof res.writeHead === 'function') {
      try {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, message: 'Backend temporarily unavailable' }));
      } catch {}
    } else if (res && typeof res.destroy === 'function') {
      try {
        res.destroy();
      } catch {}
    }
  };

  proxy.on('error', handleProxyReset);
  proxy.on('econnreset', handleProxyReset);
  proxy.on('proxyReq', (proxyReq, req, res) => {
    if (spoofOrigin) {
      proxyReq.setHeader('origin', 'http://13.232.110.133');
    }
    guardEmitter(proxyReq);
    guardEmitter(req);
    guardEmitter(req?.socket);
    guardEmitter(res);
    guardEmitter(res?.socket);
    proxyReq.on('socket', (sock) => guardEmitter(sock));
  });
  proxy.on('proxyReqWs', (proxyReq, req, socket) => {
    if (spoofOrigin) {
      proxyReq.setHeader('origin', 'http://13.232.110.133');
    }
    guardEmitter(proxyReq);
    guardEmitter(req);
    guardEmitter(req?.socket);
    guardEmitter(socket);
    proxyReq.on('socket', (sock) => guardEmitter(sock));
  });
  proxy.on('proxyRes', (proxyRes, req, res) => {
    guardEmitter(proxyRes);
    guardEmitter(proxyRes?.socket);
    guardEmitter(req);
    guardEmitter(res);
  });
  proxy.on('open', (proxySocket) => guardEmitter(proxySocket));
  proxy.on('close', (_res, proxySocket) => guardEmitter(proxySocket));
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  const backendTarget = process.env.VITE_SERVER_URL || env.VITE_SERVER_URL || 'http://127.0.0.1:5000';
  const useHttps = env.VITE_HTTPS === 'true' || process.env.VITE_HTTPS === 'true' || process.argv.includes('--https');

  return {
    base: env.VITE_BASE_PATH || '/p2t/',
    plugins: useHttps
      ? [react(), basicSsl(), socketResetGuardPlugin()]
      : [react(), socketResetGuardPlugin()],
    server: {
      port: 5175,
      host: '0.0.0.0', // Listen on all local IPv4 IPs
      https: useHttps ? true : false,
      allowedHosts: true,
      cors: true,
      proxy: {
        '/p2t-backend': {
          target: backendTarget,
          changeOrigin: true,
          ws: true,
          rewrite: url => url.replace(/^\/p2t-backend/, ''),
          configure: (proxy) => attachProxySafety(proxy, { spoofOrigin: false }),
        },
        '/api': {
          target: backendTarget,
          changeOrigin: true,
          configure: (proxy) => {
            attachProxySafety(proxy);
            proxy.on('proxyRes', (proxyRes, req) => {
              if (req.headers.origin) {
                proxyRes.headers['access-control-allow-origin'] = req.headers.origin;
                proxyRes.headers['access-control-allow-credentials'] = 'true';
              }
            });
          },
        },
        '/uploads': {
          target: backendTarget,
          changeOrigin: true,
          configure: attachProxySafety,
        },
        '/socket.io': {
          target: backendTarget,
          ws: true,
          changeOrigin: true,
          configure: attachProxySafety,
        },
        '/s3-proxy': {
          target: 'https://smartbuddyiot.s3.ap-south-1.amazonaws.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/s3-proxy/, ''),
          configure: (proxy) => attachProxySafety(proxy, { spoofOrigin: false })
        }
      }
    }
  };
});
