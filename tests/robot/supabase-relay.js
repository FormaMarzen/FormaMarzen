// Lokalny pośrednik do TESTOWEJ bazy Supabase (tylko dla środowiska testowego w chmurze,
// gdzie ruch wychodzi przez serwer proxy). Aplikacja i robot łączą się z http://localhost:54321,
// a pośrednik przekazuje ruch (HTTP i WebSocket) do projektu testowego.
//
// Użycie: TEST_URL=https://<ref>.supabase.co node tests/robot/supabase-relay.js

const http = require('http');
const https = require('https');
const tls = require('tls');
const net = require('net');

const TARGET = new URL(process.env.TEST_URL);
const PROXY = process.env.https_proxy || process.env.HTTPS_PROXY ? new URL(process.env.https_proxy || process.env.HTTPS_PROXY) : null;
const PORT = Number(process.env.RELAY_PORT || 54321);

if (!TARGET.hostname.startsWith('ypognkhsibobapmcesxd')) {
  console.error('STOP: pośrednik działa wyłącznie dla testowej bazy.');
  process.exit(2);
}

function tunnel(cb) {
  if (!PROXY) {
    const s = tls.connect({ host: TARGET.hostname, port: 443, servername: TARGET.hostname }, () => cb(null, s));
    s.on('error', cb);
    return;
  }
  const req = http.request({ host: PROXY.hostname, port: PROXY.port, method: 'CONNECT', path: `${TARGET.hostname}:443` });
  req.on('connect', (res, socket) => {
    if (res.statusCode !== 200) return cb(new Error('CONNECT ' + res.statusCode));
    const s = tls.connect({ socket, servername: TARGET.hostname }, () => cb(null, s));
    s.on('error', cb);
  });
  req.on('error', cb);
  req.end();
}

const server = http.createServer((req, res) => {
  const headers = { ...req.headers, host: TARGET.hostname };
  delete headers['accept-encoding'];
  const upstream = https.request({
    hostname: TARGET.hostname, port: 443, path: req.url, method: req.method, headers,
    createConnection: (opts, cb) => { tunnel(cb); },
  }, up => {
    res.writeHead(up.statusCode, up.headers);
    up.pipe(res);
  });
  upstream.on('error', e => {
    if (res.headersSent) res.destroy();
    else { res.writeHead(502); res.end('relay error: ' + e.message); }
  });
  req.on('error', () => upstream.destroy());
  res.on('error', () => {});
  req.pipe(upstream);
});

server.on('upgrade', (req, clientSocket, head) => {
  tunnel((err, s) => {
    if (err) { clientSocket.destroy(); return; }
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (const [k, v] of Object.entries({ ...req.headers, host: TARGET.hostname })) lines.push(`${k}: ${v}`);
    s.write(lines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) s.write(head);
    s.pipe(clientSocket); clientSocket.pipe(s);
    s.on('error', () => clientSocket.destroy()); clientSocket.on('error', () => s.destroy());
  });
});

process.on('uncaughtException', e => console.error('relay (zignorowano):', e.message));

server.listen(PORT, () => console.log(`Pośrednik testowej bazy: http://localhost:${PORT} -> ${TARGET.origin}`));
