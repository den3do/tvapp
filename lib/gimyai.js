'use strict';

const net = require('net');
const dns = require('dns/promises');

const BASE_ORIGIN = 'https://gimyai.tw';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CATEGORY_MAP = {
  home: '/',
  drama: '/genre/2.html',
  anime: '/genre/4.html',
  variety: '/genre/29.html',
  short: '/genre/34.html',
  movie: '/genre/1.html',
};

function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripTags(html) {
  if (!html) return '';
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function isDirectMediaUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^https?:\/\/[^\s"'<>]+\.(m3u8|mp4)(\?[^\s"'<>]*)?$/i.test(url.trim());
}

function decryptPlayerUrl(url, encrypt) {
  if (!url || typeof url !== 'string') return '';
  const mode = Number(encrypt || 0);
  try {
    if (mode === 1) {
      return decodeURIComponent(url);
    }
    if (mode === 2) {
      const b64 = Buffer.from(url, 'base64').toString('utf8');
      return decodeURIComponent(b64);
    }
  } catch {
    return url;
  }
  return url;
}

function normalizeGimyaiUrl(inputUrl) {
  if (!inputUrl || typeof inputUrl !== 'string') {
    throw new Error('請提供有效的 Gimy 劇迷網址');
  }
  let raw = inputUrl.trim();
  if (raw.startsWith('/')) {
    raw = BASE_ORIGIN + raw;
  } else if (!/^https?:\/\//i.test(raw)) {
    raw = 'https://' + raw;
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('網址格式不正確');
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'gimyai.tw' && !host.endsWith('.gimyai.tw')) {
    throw new Error('目前僅支援 gimyai.tw 網址，其他來源請使用「自訂網址」頁籤');
  }

  const detailMatch = parsed.pathname.match(/\/detail\/(\d+)\.html/);
  if (detailMatch) {
    const vodId = detailMatch[1];
    return {
      vodId,
      preselectedSid: null,
      detailUrl: `${BASE_ORIGIN}/detail/${vodId}.html`,
    };
  }

  const playMatch = parsed.pathname.match(/\/play\/(\d+)-(\d+)-(\d+)\.html/);
  if (playMatch) {
    const vodId = playMatch[1];
    const sid = playMatch[2];
    return {
      vodId,
      preselectedSid: sid,
      detailUrl: `${BASE_ORIGIN}/detail/${vodId}.html`,
    };
  }

  throw new Error('請貼上劇集介紹頁 (/detail/xxx.html) 或播放頁 (/play/xxx-x-x.html) 的網址');
}

async function fetchHtml(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
      Referer: BASE_ORIGIN + '/',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 403) {
    throw new Error(`目標網站拒絕存取 (403)，可能暫時受防護限制：${url}`);
  }
  if (!res.ok) {
    throw new Error(`無法載入網頁 (${res.status})：${url}`);
  }
  return res.text();
}

function extractMeta(html, prop) {
  const re1 = new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${prop}["']`, 'i');
  const m = html.match(re1) || html.match(re2);
  return m ? decodeHtmlEntities(m[1].trim()) : '';
}

function parseRoutesFromHtml(html) {
  const routes = [];
  const seenSid = new Set();

  // Prefer the complete <div class="eps-all"> section which lists every cloud + episodes
  const epsAllIdx = html.indexOf('<div class="eps-all"');
  const scopeHtml = epsAllIdx >= 0 ? html.slice(epsAllIdx) : html;

  // Match each <div class="route-title">...</div> followed by <div class="eps ... data-route-sid="...">...</div>
  const routeBlockRe =
    /<div class="route-title"[^>]*>([\s\S]*?)<\/div>\s*<div[^>]*data-route-sid=["'](\d+)["'][^>]*>([\s\S]*?)<\/div>/gi;

  let match;
  while ((match = routeBlockRe.exec(scopeHtml)) !== null) {
    const rawName = match[1];
    const sid = match[2];
    const epsHtml = match[3];
    if (seenSid.has(sid)) continue;

    const name = stripTags(rawName).replace(/\s*HD\s*$/i, '').trim() || `線路 ${sid}`;
    const episodes = extractEpisodes(epsHtml);
    if (episodes.length > 0) {
      seenSid.add(sid);
      routes.push({
        sid,
        name,
        streamType: 'hls',
        episodes,
      });
    }
  }

  // Fallback: parse any .episodes-route[data-route-sid]
  if (routes.length === 0) {
    const fallbackRe = /<div[^>]*class="[^"]*episodes-route[^"]*"[^>]*data-route-sid=["'](\d+)["'][^>]*>([\s\S]*?)<\/div>/gi;
    while ((match = fallbackRe.exec(html)) !== null) {
      const sid = match[1];
      if (seenSid.has(sid)) continue;
      const episodes = extractEpisodes(match[2]);
      if (episodes.length > 0) {
        seenSid.add(sid);
        routes.push({
          sid,
          name: `線路 ${sid}`,
          streamType: 'hls',
          episodes,
        });
      }
    }
  }

  return routes;
}

function extractEpisodes(epsHtml) {
  const episodes = [];
  const epRe = /<a[^>]*href=["'](\/play\/\d+-\d+-(\d+)\.html)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = epRe.exec(epsHtml)) !== null) {
    const href = m[1];
    const nid = m[2];
    const label = stripTags(m[3]) || `第${nid}集`;
    episodes.push({
      nid,
      label,
      playUrl: BASE_ORIGIN + href,
    });
  }
  return episodes;
}

function extractGpeLines(playHtml) {
  const m = playHtml.match(/<script[^>]*id=["']gpe-lines["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return [];
  try {
    const arr = JSON.parse(m[1]);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function extractPlayerAaaa(playHtml) {
  const m = playHtml.match(/var\s+player_aaaa\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

async function parseDetail(inputUrl) {
  const { vodId, preselectedSid, detailUrl } = normalizeGimyaiUrl(inputUrl);
  const html = await fetchHtml(detailUrl);

  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const titleTagMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  let title = h1Match ? stripTags(h1Match[1]) : '';
  if (!title && titleTagMatch) {
    title = stripTags(titleTagMatch[1]).replace(/線上看\s*-\s*Gimy.*$/i, '').trim();
  }
  if (!title) title = `劇集 ${vodId}`;

  const poster = extractMeta(html, 'og:image');
  const description = extractMeta(html, 'og:description');
  const routes = parseRoutesFromHtml(html);

  if (routes.length === 0) {
    throw new Error('找不到任何播放線路或集數，請確認網址是否正確');
  }

  // Probe the first episode once to tag each route's streamType (hls vs web)
  const probeUrl = routes[0].episodes[0]?.playUrl;
  if (probeUrl) {
    try {
      const playHtml = await fetchHtml(probeUrl);
      const gpeLines = extractGpeLines(playHtml);
      const typeBySid = new Map();
      for (const line of gpeLines) {
        const sidStr = String(line.sid);
        typeBySid.set(sidStr, isDirectMediaUrl(line.url) ? 'hls' : 'web');
      }
      for (const route of routes) {
        if (typeBySid.has(String(route.sid))) {
          route.streamType = typeBySid.get(String(route.sid));
        }
      }
    } catch {
      // Non-fatal: keep default streamType
    }
  }

  return {
    vodId,
    detailUrl,
    title,
    poster,
    description,
    preselectedSid,
    routes,
  };
}

async function resolvePlay(playUrl, preferredSid) {
  if (!playUrl || typeof playUrl !== 'string') {
    throw new Error('缺少播放頁網址');
  }
  let targetUrl = playUrl.trim();
  if (targetUrl.startsWith('/')) {
    targetUrl = BASE_ORIGIN + targetUrl;
  }
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error('播放頁網址格式錯誤');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'gimyai.tw' && !host.endsWith('.gimyai.tw')) {
    throw new Error('非 gimyai.tw 播放頁');
  }

  const html = await fetchHtml(targetUrl);
  const gpeLines = extractGpeLines(html);
  const playerAaaa = extractPlayerAaaa(html);

  const allRoutes = gpeLines.map((line) => ({
    sid: String(line.sid),
    nid: String(line.nid || ''),
    name: line.name || `線路 ${line.sid}`,
    from: line.from || '',
    streamType: isDirectMediaUrl(line.url) ? 'hls' : 'web',
    streamUrl: isDirectMediaUrl(line.url) ? line.url : '',
    playUrl: line.href ? (line.href.startsWith('http') ? line.href : BASE_ORIGIN + line.href) : targetUrl,
  }));

  let selected = null;
  if (preferredSid) {
    selected = allRoutes.find((r) => r.sid === String(preferredSid));
  }
  if (!selected && playerAaaa) {
    const rawUrl = decryptPlayerUrl(playerAaaa.url, playerAaaa.encrypt);
    const sidMatch = (playerAaaa.link || targetUrl).match(/\/play\/\d+-(\d+)-(\d+)\.html/);
    const sid = sidMatch ? sidMatch[1] : String(preferredSid || '');
    const fromRoute = allRoutes.find((r) => r.sid === sid);
    selected = {
      sid,
      name: fromRoute ? fromRoute.name : playerAaaa.from || '預設線路',
      from: playerAaaa.from || '',
      streamType: isDirectMediaUrl(rawUrl) ? 'hls' : 'web',
      streamUrl: isDirectMediaUrl(rawUrl) ? rawUrl : '',
      playUrl: fromRoute ? fromRoute.playUrl : targetUrl,
    };
  }
  if (!selected && allRoutes.length > 0) {
    selected = allRoutes[0];
  }

  if (!selected) {
    return {
      mode: 'web',
      streamUrl: '',
      playUrl: targetUrl,
      sid: String(preferredSid || ''),
      routeName: '網頁模式',
      episodeLabel: '',
      nextPlayUrl: '',
      prevPlayUrl: '',
      allRoutes,
    };
  }

  const mode = selected.streamType === 'hls' && selected.streamUrl ? 'hls' : 'web';
  return {
    mode,
    streamUrl: selected.streamUrl || '',
    playUrl: selected.playUrl || targetUrl,
    sid: selected.sid,
    routeName: selected.name,
    episodeLabel: '',
    nextPlayUrl: playerAaaa?.link_next ? BASE_ORIGIN + playerAaaa.link_next : '',
    prevPlayUrl: playerAaaa?.link_pre ? BASE_ORIGIN + playerAaaa.link_pre : '',
    allRoutes,
  };
}

async function browseCategory(cat = 'home') {
  const pathSuffix = CATEGORY_MAP[cat] || CATEGORY_MAP.home;
  const html = await fetchHtml(BASE_ORIGIN + pathSuffix);
  const items = [];
  const seen = new Set();

  // Match anchor cards linking to /detail/<vodId>.html
  const cardRe = /<a[^>]*href=["'](\/detail\/(\d+)\.html)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = cardRe.exec(html)) !== null) {
    const href = m[1];
    const vodId = m[2];
    const inner = m[3];
    if (seen.has(vodId)) continue;

    // Extract poster if present inside the card
    const imgMatch =
      inner.match(/data-src=["']([^"']+)["']/i) ||
      inner.match(/data-original=["']([^"']+)["']/i) ||
      inner.match(/src=["']([^"']+)["']/i);
    if (!imgMatch) continue; // skip text-only nav links

    let poster = imgMatch[1].trim();
    if (poster.startsWith('//')) poster = 'https:' + poster;
    else if (poster.startsWith('/')) poster = BASE_ORIGIN + poster;

    const altMatch = inner.match(/alt=["']([^"']+)["']/i);
    const titleMatch =
      inner.match(/class=["'][^"']*(?:title|name)[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i) ||
      altMatch;
    let title = titleMatch ? stripTags(titleMatch[1]) : stripTags(inner);
    if (!title) continue;

    const badgeMatch = inner.match(/class=["'][^"']*(?:note|badge|state|tag|ep)[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
    const badge = badgeMatch ? stripTags(badgeMatch[1]) : '';

    seen.add(vodId);
    items.push({
      vodId,
      title,
      poster,
      badge,
      detailUrl: BASE_ORIGIN + href,
    });

    if (items.length >= 36) break;
  }

  return items;
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 0) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd');
  }
  return true;
}

async function assertSafeExternalUrl(targetUrl) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error('無效的串流網址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('僅支援 HTTP/HTTPS 串流網址');
  }
  const host = parsed.hostname;
  if (host === 'localhost' || host.endsWith('.local')) {
    throw new Error('禁止存取本機位址');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('禁止存取私有網段');
  } else {
    const records = await dns.lookup(host, { all: true });
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        throw new Error('禁止存取私有網段');
      }
    }
  }
  return parsed;
}

function rewriteM3u8Content(content, baseUrl) {
  return content
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." inside tags like #EXT-X-KEY or #EXT-X-MAP
        return line.replace(/URI="([^"]+)"/gi, (_, uri) => {
          const abs = new URL(uri, baseUrl).toString();
          return `URI="/api/stream-proxy?url=${encodeURIComponent(abs)}"`;
        });
      }
      const abs = new URL(trimmed, baseUrl).toString();
      return `/api/stream-proxy?url=${encodeURIComponent(abs)}`;
    })
    .join('\n');
}

async function proxyStream(targetUrl, res) {
  const parsed = await assertSafeExternalUrl(targetUrl);
  const upstream = await fetch(parsed.toString(), {
    headers: {
      'User-Agent': UA,
      Referer: parsed.origin + '/',
    },
    signal: AbortSignal.timeout(20000),
  });

  if (!upstream.ok) {
    res.writeHead(upstream.status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(JSON.stringify({ error: `串流來源回應 ${upstream.status}` }));
    return;
  }

  const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
  const isPlaylist =
    parsed.pathname.toLowerCase().endsWith('.m3u8') ||
    contentType.toLowerCase().includes('mpegurl');

  if (isPlaylist) {
    const text = await upstream.text();
    const rewritten = rewriteM3u8Content(text, parsed.toString());
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
    });
    res.end(rewritten);
    return;
  }

  const buffer = Buffer.from(await upstream.arrayBuffer());
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=300',
  });
  res.end(buffer);
}

async function preResolveEpisodes(episodes, lockedSid, existingEpisodes = []) {
  const cachedByPlayUrl = new Map();
  for (const oldEp of existingEpisodes || []) {
    if (oldEp && oldEp.playUrl && oldEp.streamUrl) {
      cachedByPlayUrl.set(oldEp.playUrl, {
        streamUrl: oldEp.streamUrl,
        streamType: oldEp.streamType || 'hls',
      });
    }
  }

  const results = episodes.map((ep) => {
    const cached = cachedByPlayUrl.get(ep.playUrl);
    return cached ? { ...ep, ...cached } : { ...ep };
  });

  const pendingIndices = [];
  results.forEach((ep, idx) => {
    if (!ep.streamUrl && ep.streamType !== 'web') {
      pendingIndices.push(idx);
    }
  });

  const CONCURRENCY = 5;
  for (let i = 0; i < pendingIndices.length; i += CONCURRENCY) {
    const batch = pendingIndices.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (idx) => {
        const ep = results[idx];
        try {
          const resolved = await resolvePlay(ep.playUrl, lockedSid);
          results[idx] = {
            ...ep,
            streamUrl: resolved.streamUrl || '',
            streamType: resolved.mode || 'web',
          };
        } catch {
          // Keep unresolved episode; player can still fallback later
        }
      })
    );
  }

  return results;
}

module.exports = {
  normalizeGimyaiUrl,
  parseDetail,
  resolvePlay,
  preResolveEpisodes,
  browseCategory,
  proxyStream,
  isDirectMediaUrl,
};
