'use strict';

const dgram = require('dgram');
const os = require('os');

const MDNS_ADDR = '224.0.0.251';
const MDNS_PORT = 5353;

function getLocalIpv4s() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

function encodeName(fqdn) {
  const parts = fqdn
    .replace(/\.$/, '')
    .split('.')
    .filter(Boolean);
  const chunks = [];
  for (const part of parts) {
    const buf = Buffer.from(part, 'utf8');
    chunks.push(Buffer.from([buf.length]));
    chunks.push(buf);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

function decodeName(buf, offset) {
  const labels = [];
  let pos = offset;
  let jumped = false;
  let endOffset = offset;
  let jumps = 0;

  while (pos < buf.length && jumps < 12) {
    const len = buf[pos];
    if (len === 0) {
      if (!jumped) endOffset = pos + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) return null;
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1];
      if (!jumped) endOffset = pos + 2;
      pos = ptr;
      jumped = true;
      jumps += 1;
      continue;
    }
    pos += 1;
    if (pos + len > buf.length) return null;
    labels.push(buf.slice(pos, pos + len).toString('utf8'));
    pos += len;
  }

  return { name: labels.join('.'), nextOffset: endOffset };
}

function buildAResponse(fqdn, ips) {
  const validIps = ips.filter((ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip));
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0); // ID = 0 for mDNS
  header.writeUInt16BE(0x8400, 2); // QR=1, AA=1
  header.writeUInt16BE(0, 4); // QDCOUNT
  header.writeUInt16BE(validIps.length, 6); // ANCOUNT
  header.writeUInt16BE(0, 8); // NSCOUNT
  header.writeUInt16BE(0, 10); // ARCOUNT

  const encodedName = encodeName(fqdn);
  const records = validIps.map((ip) => {
    const meta = Buffer.alloc(10);
    meta.writeUInt16BE(1, 0); // TYPE A
    meta.writeUInt16BE(0x8001, 2); // CLASS IN + cache-flush
    meta.writeUInt32BE(120, 4); // TTL 120s
    meta.writeUInt16BE(4, 8); // RDLENGTH 4
    const rdata = Buffer.from(ip.split('.').map(Number));
    return Buffer.concat([encodedName, meta, rdata]);
  });

  return Buffer.concat([header, ...records]);
}

function startMdnsResponder(hostname = 'denHome') {
  const cleanHost = String(hostname).replace(/\.local\.?$/i, '').trim() || 'denHome';
  const fqdn = `${cleanHost}.local`;
  const targetLower = fqdn.toLowerCase();

  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let closed = false;

  socket.on('error', (err) => {
    console.warn(`[mDNS] 無法啟動 ${fqdn} 廣播 (${err.message})，請改用區網 IP 連線。`);
  });

  socket.on('listening', () => {
    try {
      socket.setMulticastTTL(255);
      socket.setMulticastLoopback(true);
    } catch {
      // ignore if unsupported
    }

    const ips = getLocalIpv4s();
    for (const ip of ips) {
      try {
        socket.addMembership(MDNS_ADDR, ip);
      } catch {
        // ignore duplicate or interface errors
      }
    }
    try {
      socket.addMembership(MDNS_ADDR);
    } catch {
      // ignore
    }

    if (ips.length > 0) {
      const announce = buildAResponse(fqdn, ips);
      socket.send(announce, 0, announce.length, MDNS_PORT, MDNS_ADDR, () => {});
    }
  });

  socket.on('message', (msg, rinfo) => {
    if (closed || msg.length < 12) return;
    const flags = msg.readUInt16BE(2);
    if ((flags & 0x8000) !== 0) return; // ignore responses

    const qdcount = msg.readUInt16BE(4);
    let offset = 12;

    for (let i = 0; i < qdcount && offset < msg.length; i++) {
      const decoded = decodeName(msg, offset);
      if (!decoded || decoded.nextOffset + 4 > msg.length) break;
      const qtype = msg.readUInt16BE(decoded.nextOffset);
      const qclass = msg.readUInt16BE(decoded.nextOffset + 2);
      offset = decoded.nextOffset + 4;

      if (decoded.name.toLowerCase() === targetLower && (qtype === 1 || qtype === 255)) {
        const ips = getLocalIpv4s();
        if (ips.length === 0) return;
        const resp = buildAResponse(fqdn, ips);
        socket.send(resp, 0, resp.length, MDNS_PORT, MDNS_ADDR, () => {});
        if ((qclass & 0x8000) !== 0 || rinfo.port !== MDNS_PORT) {
          socket.send(resp, 0, resp.length, rinfo.port, rinfo.address, () => {});
        }
        return;
      }
    }
  });

  socket.bind(MDNS_PORT, '0.0.0.0');

  return {
    fqdn,
    close() {
      if (closed) return;
      closed = true;
      try {
        socket.close();
      } catch {
        // ignore
      }
    },
  };
}

module.exports = {
  startMdnsResponder,
  encodeName,
  decodeName,
  buildAResponse,
};
