'use strict';

const http = require('http');
const os = require('os');
const { createApp } = require('./lib/app');
const { startMdnsResponder } = require('./lib/mdns');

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

  console.log(`\nTVAPP 已啟動！`);
  console.log(`  本機入口:       http://localhost:${PORT}/`);
  console.log(`  固定區網主機名: http://${mdns.fqdn}:${PORT}/tv`);
  console.log(`  管理後台:       http://${mdns.fqdn}:${PORT}/admin`);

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
