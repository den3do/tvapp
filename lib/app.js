'use strict';

const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const storage = require('./storage');
const gimyai = require('./gimyai');
const youtube = require('./youtube');
const auth = require('./auth');

const PUBLIC_DIR = path.join(process.cwd(), 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendRedirect(res, location) {
  res.writeHead(302, {
    Location: location,
    'Cache-Control': 'no-store',
  });
  res.end();
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 2 * 1024 * 1024) {
      throw new Error('請求內容過大');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('JSON 格式錯誤');
  }
}

function getLanUrls(port) {
  const interfaces = os.networkInterfaces();
  const urls = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push(`http://${iface.address}:${port}`);
      }
    }
  }
  return urls;
}

async function serveStatic(res, relPath) {
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: '禁止存取' });
    return;
  }
  try {
    const data = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch (err) {
    if (err.code === 'ENOENT') {
      sendJson(res, 404, { error: '找不到檔案' });
      return;
    }
    sendJson(res, 500, { error: '讀取靜態檔案失敗' });
  }
}

function buildGimyaiItem(parsed, selectedSid, existingItem) {
  const targetRoute =
    parsed.routes.find((r) => String(r.sid) === String(selectedSid)) || parsed.routes[0];
  if (!targetRoute) {
    throw new Error('找不到可用的播放線路');
  }

  const now = new Date().toISOString();
  const availableRoutes = parsed.routes.map((r) => ({
    sid: String(r.sid),
    name: r.name,
    count: r.episodes.length,
    streamType: r.streamType || 'hls',
  }));

  const episodes = targetRoute.episodes.map((ep) => ({
    nid: String(ep.nid),
    label: ep.label,
    playUrl: ep.playUrl,
  }));

  return {
    id: `gimyai-${parsed.vodId}`,
    sourceType: 'gimyai',
    vodId: parsed.vodId,
    detailUrl: parsed.detailUrl,
    title: parsed.title,
    poster: parsed.poster || existingItem?.poster || '',
    description: parsed.description || existingItem?.description || '',
    lockedRouteSid: String(targetRoute.sid),
    lockedRouteName: targetRoute.name,
    lockedRouteType: targetRoute.streamType || 'hls',
    availableRoutes,
    episodes,
    enabled: existingItem ? existingItem.enabled !== false : true,
    progress: existingItem?.progress || {
      nid: episodes[0]?.nid || '1',
      label: episodes[0]?.label || '',
      currentTime: 0,
      duration: 0,
      updatedAt: null,
    },
    addedAt: existingItem?.addedAt || now,
    refreshedAt: now,
  };
}

function buildYoutubeItem(parsed, selectedSid, existingItem) {
  const routes = Array.isArray(parsed.routes) ? parsed.routes : [];
  const targetRoute =
    routes.find((r) => String(r.sid) === String(selectedSid)) || routes[0];
  if (!targetRoute || !Array.isArray(targetRoute.episodes) || targetRoute.episodes.length === 0) {
    throw new Error('找不到可用的 YouTube 影片或清單');
  }

  const sid = String(targetRoute.sid);
  let effectiveKind = parsed.youtubeKind || sid;
  if (sid === 'video') effectiveKind = 'video';
  else if (sid === 'playlist') effectiveKind = 'playlist';
  else if (sid === 'channel') effectiveKind = 'channel';
  else if (sid === 'channel_live') effectiveKind = 'channel_live';

  const firstEp = targetRoute.episodes[0];
  let itemId;
  let itemDetailUrl = parsed.detailUrl;
  let itemTitle = parsed.title;
  let itemPoster = parsed.poster || firstEp.thumbnail || '';

  if (effectiveKind === 'video') {
    const vid = firstEp.videoId || parsed.videoId || parsed.youtubeId;
    itemId = `yt-v-${vid}`;
    itemDetailUrl = `https://www.youtube.com/watch?v=${vid}`;
    itemTitle = firstEp.title || parsed.title;
    itemPoster = firstEp.thumbnail || itemPoster;
  } else if (effectiveKind === 'playlist') {
    const pid = parsed.playlistId || parsed.youtubeId;
    itemId = `yt-pl-${pid}`;
    itemDetailUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(pid)}`;
  } else if (effectiveKind === 'channel_live') {
    const cid = parsed.channelId || parsed.youtubeId;
    itemId = `yt-live-${cid}`;
  } else {
    const cid = parsed.channelId || parsed.youtubeId;
    itemId = `yt-ch-${cid}`;
  }

  const now = new Date().toISOString();
  const availableRoutes = routes.map((r) => ({
    sid: String(r.sid),
    name: r.name,
    count: r.episodes.length,
    streamType: 'youtube',
  }));

  const episodes = targetRoute.episodes.map((ep, idx) => ({
    nid: String(ep.nid || idx + 1),
    label: ep.label || ep.title || `第${idx + 1}部`,
    title: ep.title || ep.label || '',
    videoId: ep.videoId || '',
    playUrl: ep.playUrl,
    thumbnail: ep.thumbnail || '',
    streamType: 'youtube',
    isLive: Boolean(ep.isLive),
  }));

  return {
    id: existingItem?.id || itemId,
    sourceType: 'youtube',
    youtubeKind: effectiveKind,
    youtubeId: parsed.youtubeId || '',
    vodId: '',
    detailUrl: itemDetailUrl,
    title: itemTitle,
    poster: itemPoster || existingItem?.poster || '',
    description: parsed.description || existingItem?.description || '',
    lockedRouteSid: sid,
    lockedRouteName: targetRoute.name || 'YouTube',
    lockedRouteType: 'youtube',
    availableRoutes,
    episodes,
    enabled: existingItem ? existingItem.enabled !== false : true,
    progress: existingItem?.progress || {
      nid: episodes[0]?.nid || '1',
      label: episodes[0]?.label || '',
      currentTime: 0,
      duration: 0,
      updatedAt: null,
    },
    addedAt: existingItem?.addedAt || now,
    refreshedAt: now,
  };
}

function createApp(options = {}) {
  const port = Number(options.port || process.env.PORT || 3000);
  const mdnsHost =
    String(options.mdnsHost || process.env.MDNS_HOST || 'denHome')
      .replace(/\.local\.?$/i, '')
      .trim() || 'denHome';

  return async function handleRequest(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }

    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = reqUrl.pathname;
    if (pathname === '/api/index.js' && reqUrl.searchParams.has('__path')) {
      pathname = reqUrl.searchParams.get('__path') || '/';
    }

    try {
      // Public auth routes (before auth guard)
      if (req.method === 'GET' && (pathname === '/login' || pathname === '/login/' || pathname === '/login.html')) {
        if (auth.isAuthenticated(req)) {
          sendRedirect(res, auth.sanitizeNextPath(reqUrl.searchParams.get('next')));
          return;
        }
        await serveStatic(res, 'login.html');
        return;
      }

      if (req.method === 'GET' && pathname === '/api/auth/status') {
        sendJson(res, 200, { authenticated: auth.isAuthenticated(req) });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/auth/app-entry') {
        const nextPath = auth.sanitizeNextPath(reqUrl.searchParams.get('next') || '/tv');
        if (auth.isAppKeyAuthenticated(req)) {
          const token = auth.createSessionToken();
          res.writeHead(302, {
            Location: nextPath,
            'Set-Cookie': auth.buildSessionCookie(req, token),
            'Cache-Control': 'no-store',
          });
          res.end();
          return;
        }
        sendRedirect(res, `/login?next=${encodeURIComponent(nextPath)}`);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/login') {
        const limit = auth.checkRateLimit(req);
        if (!limit.allowed) {
          sendJson(res, 429, {
            error: `嘗試次數過多，請於 ${Math.ceil(limit.retryAfterSec / 60)} 分鐘後再試`,
            retryAfterSec: limit.retryAfterSec,
          });
          return;
        }
        const body = await readJsonBody(req);
        if (auth.verifyPassword(body.password)) {
          auth.clearFailedAttempts(req);
          const token = auth.createSessionToken();
          sendJson(
            res,
            200,
            { ok: true, expiresInDays: 90 },
            { 'Set-Cookie': auth.buildSessionCookie(req, token) }
          );
          return;
        }
        const status = auth.recordFailedAttempt(req);
        await new Promise((r) => setTimeout(r, auth.FAIL_DELAY_MS));
        if (status.locked) {
          sendJson(res, 429, {
            error: '密碼錯誤次數過多，已暫時鎖定 10 分鐘',
            retryAfterSec: status.retryAfterSec,
          });
          return;
        }
        sendJson(res, 401, {
          error: `密碼錯誤（還剩 ${status.remainingAttempts} 次嘗試機會）`,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': auth.buildClearCookie(req) }
        );
        return;
      }

      // Site-wide authentication guard
      if (!auth.isAuthenticated(req)) {
        if (pathname.startsWith('/api/')) {
          sendJson(res, 401, { error: '請先輸入密碼登入', authRequired: true });
          return;
        }
        const isHtmlPage =
          req.method === 'GET' &&
          (pathname === '/' ||
            pathname === '/index.html' ||
            pathname === '/tv' ||
            pathname === '/tv/' ||
            pathname === '/tv.html' ||
            pathname === '/admin' ||
            pathname === '/admin/' ||
            pathname === '/admin.html');
        if (isHtmlPage) {
          const nextUrl = `${reqUrl.pathname}${reqUrl.search}`;
          sendRedirect(res, `/login?next=${encodeURIComponent(nextUrl)}`);
          return;
        }
        sendJson(res, 401, { error: '請先輸入密碼登入', authRequired: true });
        return;
      }

      // Static page routes
      if (req.method === 'GET' && pathname === '/') {
        await serveStatic(res, 'index.html');
        return;
      }
      if (req.method === 'GET' && (pathname === '/tv' || pathname === '/tv/')) {
        await serveStatic(res, 'tv.html');
        return;
      }
      if (req.method === 'GET' && (pathname === '/admin' || pathname === '/admin/')) {
        await serveStatic(res, 'admin.html');
        return;
      }

      // API: Info
      if (req.method === 'GET' && pathname === '/api/info') {
        const state = await storage.getState();
        const storageInfo = storage.getStorageInfo();
        const isCloud = Boolean(process.env.VERCEL);
        sendJson(res, 200, {
          version: '1.0.0',
          storageMode: storageInfo.mode,
          locked: state.locked,
          itemCount: state.items.length,
          lanUrls: isCloud ? [] : getLanUrls(port),
          mdnsUrl: isCloud ? '' : `http://${mdnsHost}.local:${port}`,
        });
        return;
      }

      // API: Get watchlist
      if (req.method === 'GET' && pathname === '/api/watchlist') {
        const state = await storage.getState();
        const tvOnly = reqUrl.searchParams.get('tv') === '1';
        const items = tvOnly ? state.items.filter((i) => i.enabled !== false) : state.items;
        sendJson(res, 200, {
          locked: state.locked,
          updatedAt: state.updatedAt,
          items,
        });
        return;
      }

      // API: Toggle global list lock
      if (req.method === 'POST' && pathname === '/api/watchlist/lock') {
        const body = await readJsonBody(req);
        const locked = Boolean(body.locked);
        const { state } = await storage.mutateState((current) => ({
          state: { ...current, locked },
        }));
        sendJson(res, 200, { locked: state.locked, updatedAt: state.updatedAt });
        return;
      }

      // API: Add item to watchlist
      if (req.method === 'POST' && pathname === '/api/watchlist') {
        const body = await readJsonBody(req);
        const current = await storage.getState();
        if (current.locked) {
          sendJson(res, 423, { error: '清單目前已鎖定，請先解除鎖定再新增劇集' });
          return;
        }

        if (body.sourceType === 'custom') {
          const title = String(body.title || '').trim();
          const playUrl = String(body.playUrl || '').trim();
          if (!title || !playUrl) {
            sendJson(res, 400, { error: '請填寫名稱與播放網址' });
            return;
          }
          const ytVideoId = youtube.isYoutubeUrl(playUrl)
            ? youtube.extractVideoIdFromUrl(playUrl)
            : null;
          const isDirect = !ytVideoId && gimyai.isDirectMediaUrl(playUrl);
          const streamType = ytVideoId
            ? 'youtube'
            : body.streamType || (isDirect ? 'hls' : 'web');
          const routeName =
            streamType === 'youtube'
              ? 'YouTube'
              : streamType === 'hls'
              ? '自訂串流'
              : '自訂網頁';
          const poster =
            String(body.poster || '').trim() ||
            (ytVideoId ? `https://i.ytimg.com/vi/${ytVideoId}/hqdefault.jpg` : '');
          const episode = {
            nid: '1',
            label: '正片',
            playUrl: ytVideoId ? `https://www.youtube.com/watch?v=${ytVideoId}` : playUrl,
            ...(ytVideoId ? { videoId: ytVideoId, streamType: 'youtube', thumbnail: poster } : {}),
          };
          const now = new Date().toISOString();
          const item = {
            id: `custom-${crypto.randomUUID().slice(0, 8)}`,
            sourceType: 'custom',
            vodId: '',
            detailUrl: episode.playUrl,
            title,
            poster,
            description: String(body.description || '').trim(),
            lockedRouteSid: 'custom',
            lockedRouteName: routeName,
            lockedRouteType: streamType,
            availableRoutes: [
              { sid: 'custom', name: routeName, count: 1, streamType },
            ],
            episodes: [episode],
            enabled: true,
            progress: { nid: '1', label: '正片', currentTime: 0, duration: 0, updatedAt: null },
            addedAt: now,
            refreshedAt: now,
          };
          const { state } = await storage.mutateState((st) => {
            if (st.locked) throw Object.assign(new Error('清單目前已鎖定'), { statusCode: 423 });
            return { state: { ...st, items: [item, ...st.items] } };
          });
          sendJson(res, 201, { item, locked: state.locked });
          return;
        }

        if (body.sourceType === 'youtube') {
          let parsed = body.parsed;
          if (!parsed || !Array.isArray(parsed.routes)) {
            if (!body.url) {
              sendJson(res, 400, { error: '請提供 YouTube 網址或解析結果' });
              return;
            }
            parsed = await youtube.parseYoutube(body.url);
          }
          const selectedSid = body.sid || parsed.preselectedSid || parsed.routes[0]?.sid;
          const draft = buildYoutubeItem(parsed, selectedSid, null);
          const id = draft.id;

          const { extra } = await storage.mutateState((st) => {
            if (st.locked) throw Object.assign(new Error('清單目前已鎖定'), { statusCode: 423 });
            const existingIdx = st.items.findIndex((i) => i.id === id);
            const items = [...st.items];
            if (existingIdx >= 0) {
              items[existingIdx] = {
                ...draft,
                enabled: st.items[existingIdx].enabled !== false,
                progress: st.items[existingIdx].progress || draft.progress,
                addedAt: st.items[existingIdx].addedAt || draft.addedAt,
              };
              return { state: { ...st, items }, extra: items[existingIdx] };
            }
            items.unshift(draft);
            return { state: { ...st, items }, extra: draft };
          });

          sendJson(res, 201, { item: extra });
          return;
        }

        // Default: gimyai source
        let parsed = body.parsed;
        if (!parsed || !Array.isArray(parsed.routes)) {
          if (!body.url) {
            sendJson(res, 400, { error: '請提供 Gimy 網址或解析結果' });
            return;
          }
          parsed = await gimyai.parseDetail(body.url);
        }
        const selectedSid = body.sid || parsed.preselectedSid || parsed.routes[0]?.sid;
        const id = `gimyai-${parsed.vodId}`;
        const existingItem = current.items.find((i) => i.id === id) || null;
        const previewItem = buildGimyaiItem(parsed, selectedSid, existingItem);

        if (!process.env.VERCEL) {
          const reuseCached =
            existingItem && String(existingItem.lockedRouteSid) === String(previewItem.lockedRouteSid)
              ? existingItem.episodes
              : [];
          previewItem.episodes = await gimyai.preResolveEpisodes(
            previewItem.episodes,
            previewItem.lockedRouteSid,
            reuseCached
          );
        }

        const { extra } = await storage.mutateState((st) => {
          if (st.locked) throw Object.assign(new Error('清單目前已鎖定'), { statusCode: 423 });
          const existingIdx = st.items.findIndex((i) => i.id === id);
          const items = [...st.items];
          if (existingIdx >= 0) {
            items[existingIdx] = {
              ...previewItem,
              enabled: st.items[existingIdx].enabled !== false,
              progress: st.items[existingIdx].progress || previewItem.progress,
              addedAt: st.items[existingIdx].addedAt || previewItem.addedAt,
            };
            return { state: { ...st, items }, extra: items[existingIdx] };
          }
          items.unshift(previewItem);
          return { state: { ...st, items }, extra: previewItem };
        });

        sendJson(res, 201, { item: extra });
        return;
      }

      // Dynamic item routes: /api/watchlist/:id(/refresh|/progress)
      const itemRefreshMatch = pathname.match(/^\/api\/watchlist\/([^/]+)\/refresh$/);
      if (req.method === 'POST' && itemRefreshMatch) {
        const id = decodeURIComponent(itemRefreshMatch[1]);
        const current = await storage.getState();
        const existing = current.items.find((i) => i.id === id);
        if (!existing) {
          sendJson(res, 404, { error: '找不到該劇集' });
          return;
        }
        if (existing.sourceType === 'youtube') {
          const parsed = await youtube.parseYoutube(existing.detailUrl);
          const refreshedPreview = buildYoutubeItem(parsed, existing.lockedRouteSid, existing);
          const { extra } = await storage.mutateState((st) => {
            const idx = st.items.findIndex((i) => i.id === id);
            if (idx < 0) throw Object.assign(new Error('找不到該劇集'), { statusCode: 404 });
            const updated = {
              ...refreshedPreview,
              id: st.items[idx].id,
              enabled: st.items[idx].enabled !== false,
              progress: st.items[idx].progress || refreshedPreview.progress,
              addedAt: st.items[idx].addedAt || refreshedPreview.addedAt,
            };
            const items = [...st.items];
            items[idx] = updated;
            return { state: { ...st, items }, extra: updated };
          });
          sendJson(res, 200, { item: extra });
          return;
        }
        if (existing.sourceType !== 'gimyai') {
          sendJson(res, 200, { item: existing });
          return;
        }
        const parsed = await gimyai.parseDetail(existing.detailUrl);
        const refreshedPreview = buildGimyaiItem(parsed, existing.lockedRouteSid, existing);
        if (!process.env.VERCEL) {
          refreshedPreview.episodes = await gimyai.preResolveEpisodes(
            refreshedPreview.episodes,
            refreshedPreview.lockedRouteSid,
            existing.episodes || []
          );
        }

        const { extra } = await storage.mutateState((st) => {
          const idx = st.items.findIndex((i) => i.id === id);
          if (idx < 0) throw Object.assign(new Error('找不到該劇集'), { statusCode: 404 });
          const updated = {
            ...refreshedPreview,
            enabled: st.items[idx].enabled !== false,
            progress: st.items[idx].progress || refreshedPreview.progress,
            addedAt: st.items[idx].addedAt || refreshedPreview.addedAt,
          };
          const items = [...st.items];
          items[idx] = updated;
          return { state: { ...st, items }, extra: updated };
        });
        sendJson(res, 200, { item: extra });
        return;
      }

      const itemProgressMatch = pathname.match(/^\/api\/watchlist\/([^/]+)\/progress$/);
      if (req.method === 'POST' && itemProgressMatch) {
        const id = decodeURIComponent(itemProgressMatch[1]);
        const body = await readJsonBody(req);
        const { extra } = await storage.mutateState((st) => {
          const idx = st.items.findIndex((i) => i.id === id);
          if (idx < 0) throw Object.assign(new Error('找不到該劇集'), { statusCode: 404 });
          const target = st.items[idx];
          const updated = {
            ...target,
            progress: {
              nid: String(body.nid || target.progress?.nid || '1'),
              label: String(body.label || target.progress?.label || ''),
              currentTime: Math.max(0, Number(body.currentTime || 0)),
              duration: Math.max(0, Number(body.duration || 0)),
              updatedAt: new Date().toISOString(),
            },
          };
          const items = [...st.items];
          items[idx] = updated;
          return { state: { ...st, items }, extra: updated };
        });
        sendJson(res, 200, { item: extra });
        return;
      }

      const itemMatch = pathname.match(/^\/api\/watchlist\/([^/]+)$/);
      if (itemMatch) {
        const id = decodeURIComponent(itemMatch[1]);
        if (req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const current = await storage.getState();
          if (current.locked) {
            sendJson(res, 423, { error: '清單目前已鎖定，請先解除鎖定再修改' });
            return;
          }
          const target = current.items.find((i) => i.id === id);
          if (!target) {
            sendJson(res, 404, { error: '找不到該劇集' });
            return;
          }

          let preResolvedForRoute = null;
          if (
            body.lockedRouteSid &&
            String(body.lockedRouteSid) !== String(target.lockedRouteSid)
          ) {
            if (target.sourceType === 'gimyai') {
              const parsedForRoute = await gimyai.parseDetail(target.detailUrl);
              preResolvedForRoute = buildGimyaiItem(parsedForRoute, body.lockedRouteSid, target);
              if (!process.env.VERCEL) {
                preResolvedForRoute.episodes = await gimyai.preResolveEpisodes(
                  preResolvedForRoute.episodes,
                  preResolvedForRoute.lockedRouteSid,
                  []
                );
              }
            } else if (target.sourceType === 'youtube') {
              const parsedForRoute = await youtube.parseYoutube(target.detailUrl);
              preResolvedForRoute = buildYoutubeItem(parsedForRoute, body.lockedRouteSid, target);
            }
          }

          const { extra } = await storage.mutateState((st) => {
            if (st.locked) throw Object.assign(new Error('清單目前已鎖定'), { statusCode: 423 });
            const idx = st.items.findIndex((i) => i.id === id);
            if (idx < 0) throw Object.assign(new Error('找不到該劇集'), { statusCode: 404 });

            const items = [...st.items];
            let updated = items[idx];

            if (preResolvedForRoute) {
              updated = {
                ...preResolvedForRoute,
                enabled: updated.enabled !== false,
                progress: updated.progress || preResolvedForRoute.progress,
                addedAt: updated.addedAt || preResolvedForRoute.addedAt,
              };
            }
            if (typeof body.enabled === 'boolean') {
              updated = { ...updated, enabled: body.enabled };
            }
            if (typeof body.title === 'string' && body.title.trim()) {
              updated = { ...updated, title: body.title.trim() };
            }
            items[idx] = updated;

            if (body.move === 'up' && idx > 0) {
              [items[idx - 1], items[idx]] = [items[idx], items[idx - 1]];
            } else if (body.move === 'down' && idx < items.length - 1) {
              [items[idx + 1], items[idx]] = [items[idx], items[idx + 1]];
            }

            return { state: { ...st, items }, extra: updated };
          });

          sendJson(res, 200, { item: extra });
          return;
        }

        if (req.method === 'DELETE') {
          const current = await storage.getState();
          if (current.locked) {
            sendJson(res, 423, { error: '清單目前已鎖定，無法刪除劇集' });
            return;
          }
          await storage.mutateState((st) => {
            if (st.locked) throw Object.assign(new Error('清單目前已鎖定'), { statusCode: 423 });
            const filtered = st.items.filter((i) => i.id !== id);
            if (filtered.length === st.items.length) {
              throw Object.assign(new Error('找不到該劇集'), { statusCode: 404 });
            }
            return { state: { ...st, items: filtered } };
          });
          sendJson(res, 200, { deleted: true, id });
          return;
        }
      }

      // API: YouTube parse
      if (req.method === 'GET' && pathname === '/api/youtube/parse') {
        const urlParam = reqUrl.searchParams.get('url');
        const parsed = await youtube.parseYoutube(urlParam);
        sendJson(res, 200, parsed);
        return;
      }

      // API: Gimy parse / browse / resolve / stream-proxy
      if (req.method === 'GET' && pathname === '/api/gimyai/parse') {
        const urlParam = reqUrl.searchParams.get('url');
        const parsed = await gimyai.parseDetail(urlParam);
        sendJson(res, 200, parsed);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/gimyai/browse') {
        const cat = reqUrl.searchParams.get('cat') || 'home';
        const items = await gimyai.browseCategory(cat);
        sendJson(res, 200, { cat, items });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/gimyai/resolve') {
        const playUrl = reqUrl.searchParams.get('playUrl');
        const sid = reqUrl.searchParams.get('sid') || '';
        const resolved = await gimyai.resolvePlay(playUrl, sid);
        sendJson(res, 200, resolved);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/stream-proxy') {
        const targetUrl = reqUrl.searchParams.get('url');
        if (!targetUrl) {
          sendJson(res, 400, { error: '缺少 url 參數' });
          return;
        }
        await gimyai.proxyStream(targetUrl, res);
        return;
      }

      // Serve static files from public/
      if (req.method === 'GET') {
        await serveStatic(res, pathname.replace(/^\/+/, ''));
        return;
      }

      sendJson(res, 404, { error: '找不到路徑' });
    } catch (err) {
      const code = err.statusCode || 400;
      sendJson(res, code, { error: err.message || '伺服器發生錯誤' });
    }
  };
}

module.exports = { createApp };
