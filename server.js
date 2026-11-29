'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

// Load .env if present (without external dependencies)
(function loadDotEnv() {
  const envPath = path.join(process.cwd(), '.env');
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // .env not found, skip
  }
})();

const { createApp } = require('./lib/app');
const { startMdnsResponder } = require('./lib/mdns');
const storage = require('./lib/storage');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const MDNS_HOST =
  String(process.env.MDNS_HOST || 'denHome')
    .replace(/\.local\.?$/i, '')
    .trim() || 'denHome';

const app = createApp({ port: PORT, mdnsHost: MDNS_HOST });
const server = http.createServer(app);

server.listen(PORT, HOST, () => {
  const mdns = startMdnsResponder(MDNS_HOST);
  const store = storage.getStorageInfo();

  console.log(`\nTVAPP 已啟動！`);
  console.log(`  儲存模式:       ${store.mode === 'github-gist' ? 'GitHub Gist 雲端同步' : '本機 JSON'}`);
  console.log(`  本機管理後台:   http://localhost:${PORT}/admin`);
  console.log(`  固定區網主機名: http://${mdns.fqdn}:${PORT}/tv`);

  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        console.log(`  備用區網 IP:    http://${iface.address}:${PORT}/tv`);
      }
    }
  }
  console.log('');
});
