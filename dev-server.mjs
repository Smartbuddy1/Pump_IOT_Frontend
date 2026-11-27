import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import tls from 'node:tls';
import { createServer as createViteServer } from 'vite';
import { getCertificate } from '@vitejs/plugin-basic-ssl';

const PUBLIC_PORT = Number(process.env.PORT || 5175);
const INTERNAL_VITE_PORT = Number(process.env.INTERNAL_VITE_PORT || 5176);

const guarded = new WeakSet();
const guard = (emitter) => {
  if (!emitter || typeof emitter.on !== 'function' || guarded.has(emitter)) return;
  guarded.add(emitter);
  emitter.on('error', () => {});
};

const pipeSockets = (a, b, initialChunk = null) => {
  guard(a);
  guard(b);
  if (initialChunk && initialChunk.length > 0) {
    b.write(initialChunk);
  }
  a.pipe(b);
  b.pipe(a);
  a.on('close', () => b.destroy());
  b.on('close', () => a.destroy());
};

const getLanIps = () => {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        ips.push(entry.address);
      }
    }
  }
  return ips;
};

async function startDevGateway() {
  const lanIps = getLanIps();
  const certCacheDir = path.resolve(process.cwd(), 'node_modules/.vite/basic-ssl-lan');
  const certPem = await getCertificate(certCacheDir, 'smartbuddy-lan', ['localhost', '127.0.0.1', ...lanIps]);

  const viteServer = await createViteServer({
    configFile: path.resolve(process.cwd(), 'vite.config.js'),
    server: {
      host: '127.0.0.1',
      port: INTERNAL_VITE_PORT,
      strictPort: false,
      https: false,
      hmr: {
        clientPort: PUBLIC_PORT
      }
    }
  });

  await viteServer.listen();
  const viteAddr = viteServer.httpServer?.address();
  const vitePort = (viteAddr && typeof viteAddr === 'object') ? viteAddr.port : INTERNAL_VITE_PORT;

  // Ephemeral loopback TLS terminator so OpenSSL reads a fresh TCP _handle
  const tlsServer = tls.createServer(
    {
      key: certPem,
      cert: certPem,
      ALPNProtocols: ['http/1.1']
    },
    (clearSock) => {
      const upstream = net.connect(vitePort, '127.0.0.1');
      pipeSockets(clearSock, upstream);
    }
  );
  tlsServer.on('tlsClientError', () => {});
  tlsServer.on('error', () => {});

  await new Promise((resolve) => tlsServer.listen(0, '127.0.0.1', resolve));
  const tlsPort = tlsServer.address().port;

  const frontServer = net.createServer((clientSock) => {
    guard(clientSock);
    let buf = Buffer.alloc(0);
    let resolved = false;

    const cleanup = () => {
      clientSock.removeListener('data', onData);
    };

    const onData = (chunk) => {
      if (resolved) return;
      buf = Buffer.concat([buf, chunk]);

      // TLS ClientHello begins with 0x16 (https:// or wss://)
      if (buf[0] === 0x16) {
        resolved = true;
        cleanup();
        const upstreamTls = net.connect(tlsPort, '127.0.0.1');
        pipeSockets(clientSock, upstreamTls, buf);
        return;
      }

      const headText = buf.toString('latin1');
      const headerEndIdx = headText.indexOf('\r\n\r\n');
      if (headerEndIdx === -1 && buf.length < 8192) {
        return;
      }

      resolved = true;
      cleanup();

      const reqMatch = headText.match(/^[A-Z]+\s+(\S+)\s+HTTP/i);
      const reqPath = reqMatch?.[1] || '/p2t/';
      const hostMatch = headText.match(/\r?\nhost:\s*([^\r\n]+)/i);
      const rawHost = (hostMatch?.[1] || '').trim();
      const hostname = rawHost.replace(/:\d+$/, '').toLowerCase();
      const isLocalHost = !hostname || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

      if (isLocalHost || !rawHost) {
        const upstreamHttp = net.connect(vitePort, '127.0.0.1');
        pipeSockets(clientSock, upstreamHttp, buf);
        return;
      }

      // Redirect LAN HTTP (e.g. http://192.168.1.42:5175) -> https://192.168.1.42:5175
      // so mobile browsers run in a Secure Context and allow live camera QR scanning.
      const redirectUrl = `https://${rawHost}${reqPath}`;
      const response =
        `HTTP/1.1 307 Temporary Redirect\r\n` +
        `Location: ${redirectUrl}\r\n` +
        `Cache-Control: no-store\r\n` +
        `Content-Length: 0\r\n` +
        `Connection: close\r\n\r\n`;
      try {
        clientSock.end(response);
      } catch {}
    };

    clientSock.on('data', onData);
  });

  frontServer.on('error', (err) => {
    console.error('Dev gateway error:', err);
    process.exit(1);
  });

  frontServer.listen(PUBLIC_PORT, '0.0.0.0', () => {
    console.log(`\n  SMARTBUDDY DEV GATEWAY READY`);
    console.log(`  Local:   http://localhost:${PUBLIC_PORT}/p2t/`);
    for (const ip of lanIps) {
      console.log(`  Mobile:  https://${ip}:${PUBLIC_PORT}/p2t/  (http:// auto-redirects to https:// for QR scanner)`);
    }
    console.log('');
  });

  const shutdown = async () => {
    frontServer.close();
    tlsServer.close();
    await viteServer.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startDevGateway().catch((err) => {
  console.error('Failed to start dev gateway:', err);
  process.exit(1);
});
