'use strict';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const YT_ORIGIN = 'https://www.youtube.com';
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const MAX_LIST_VIDEOS = 100;

function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function normalizeInputUrl(inputUrl) {
  if (!inputUrl || typeof inputUrl !== 'string') return null;
  let raw = inputUrl.trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) {
    raw = 'https://' + raw;
  }
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function isYoutubeHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtu.be' ||
    host === 'youtube-nocookie.com' ||
    host === 'www.youtube-nocookie.com'
  );
}

function isYoutubeUrl(inputUrl) {
  const parsed = normalizeInputUrl(inputUrl);
  return Boolean(parsed && isYoutubeHost(parsed.hostname));
}

function extractVideoIdFromUrl(inputUrl) {
  const parsed = normalizeInputUrl(inputUrl);
  if (!parsed || !isYoutubeHost(parsed.hostname)) return null;

  const host = parsed.hostname.toLowerCase();
  const pathParts = parsed.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    const id = pathParts[0] || '';
    return VIDEO_ID_RE.test(id) ? id : null;
  }

  const vParam = parsed.searchParams.get('v') || '';
  if (VIDEO_ID_RE.test(vParam)) return vParam;

  if (
    pathParts.length >= 2 &&
    (pathParts[0] === 'shorts' || pathParts[0] === 'live' || pathParts[0] === 'embed' || pathParts[0] === 'v')
  ) {
    const id = pathParts[1] || '';
    return VIDEO_ID_RE.test(id) ? id : null;
  }

  return null;
}

function isAutoMixPlaylist(listId) {
  return /^RD/i.test(String(listId || ''));
}

function parseYoutubeUrl(inputUrl) {
  const parsed = normalizeInputUrl(inputUrl);
  if (!parsed || !isYoutubeHost(parsed.hostname)) {
    throw new Error('請提供有效的 YouTube 網址（影片、Shorts、播放清單或頻道）');
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  const pathParts = pathname.split('/').filter(Boolean);
  const listParam = (parsed.searchParams.get('list') || '').trim();
  const videoId = extractVideoIdFromUrl(parsed.toString());

  if (pathname === '/playlist' && listParam) {
    return {
      kind: 'playlist',
      playlistId: listParam,
      videoId: null,
      detailUrl: `${YT_ORIGIN}/playlist?list=${encodeURIComponent(listParam)}`,
      isLiveHint: false,
    };
  }

  if (videoId) {
    const isLiveHint = host !== 'youtu.be' && pathParts[0] === 'live';
    if (listParam && !isAutoMixPlaylist(listParam)) {
      return {
        kind: 'video_in_playlist',
        videoId,
        playlistId: listParam,
        detailUrl: `${YT_ORIGIN}/watch?v=${videoId}&list=${encodeURIComponent(listParam)}`,
        videoUrl: `${YT_ORIGIN}/watch?v=${videoId}`,
        playlistUrl: `${YT_ORIGIN}/playlist?list=${encodeURIComponent(listParam)}`,
        isLiveHint,
      };
    }
    return {
      kind: 'video',
      videoId,
      playlistId: null,
      detailUrl: `${YT_ORIGIN}/watch?v=${videoId}`,
      isLiveHint,
    };
  }

  // Channel or handle URLs: /@handle, /channel/UC..., /c/..., /user/...
  const first = pathParts[0] || '';
  const isHandle = first.startsWith('@') && first.length > 1;
  const isNamedChannel =
    (first === 'channel' || first === 'c' || first === 'user') && Boolean(pathParts[1]);

  if (isHandle || isNamedChannel) {
    const baseParts = isHandle ? [first] : [first, pathParts[1]];
    const basePath = '/' + baseParts.join('/');
    const subPage = isHandle ? pathParts[1] || '' : pathParts[2] || '';

    if (subPage === 'live') {
      return {
        kind: 'channel_live',
        channelBaseUrl: YT_ORIGIN + basePath,
        channelId: first === 'channel' ? pathParts[1] : null,
        detailUrl: `${YT_ORIGIN}${basePath}/live`,
        isLiveHint: true,
      };
    }

    return {
      kind: 'channel',
      channelBaseUrl: YT_ORIGIN + basePath,
      channelId: first === 'channel' ? pathParts[1] : null,
      detailUrl: `${YT_ORIGIN}${basePath}/videos`,
      isLiveHint: false,
    };
  }

  throw new Error('不支援的 YouTube 網址格式，請貼上影片、Shorts、播放清單或頻道網址');
}

async function fetchYoutubeHtml(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
      Cookie: 'SOCS=CAI',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 429) {
    throw new Error('YouTube 暫時限制連線次數，請稍後再試');
  }
  if (!res.ok) {
    throw new Error(`無法載入 YouTube 頁面 (${res.status})`);
  }
  return res.text();
}

async function fetchOembed(videoId) {
  const watchUrl = `${YT_ORIGIN}/watch?v=${videoId}`;
  const fallbackPoster = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  try {
    const res = await fetch(
      `${YT_ORIGIN}/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
      {
        headers: { 'User-Agent': UA, 'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8' },
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!res.ok) {
      return {
        title: `YouTube 影片 (${videoId})`,
        author: '',
        poster: fallbackPoster,
      };
    }
    const data = await res.json();
    return {
      title: String(data.title || `YouTube 影片 (${videoId})`).trim(),
      author: String(data.author_name || '').trim(),
      poster: String(data.thumbnail_url || fallbackPoster).trim(),
    };
  } catch {
    return {
      title: `YouTube 影片 (${videoId})`,
      author: '',
      poster: fallbackPoster,
    };
  }
}

function extractYtInitialData(html) {
  if (!html) return null;
  const match = html.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function extractMeta(html, prop) {
  if (!html) return '';
  const re1 = new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${prop}["']`, 'i');
  const m = html.match(re1) || html.match(re2);
  return m ? decodeHtmlEntities(m[1].trim()) : '';
}

function pickThumbnailUrl(sources, videoId) {
  if (Array.isArray(sources) && sources.length > 0) {
    const last = sources[sources.length - 1];
    if (last && typeof last.url === 'string' && last.url) {
      return last.url;
    }
  }
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function extractVideosFromInitialData(data) {
  const videos = [];
  const seen = new Set();

  function addVideo(videoId, title, thumbnail) {
    if (!VIDEO_ID_RE.test(videoId) || seen.has(videoId)) return;
    seen.add(videoId);
    videos.push({
      videoId,
      title: String(title || `YouTube 影片 (${videoId})`).trim(),
      thumbnail: thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      playUrl: `${YT_ORIGIN}/watch?v=${videoId}`,
    });
  }

  function walk(node) {
    if (!node || typeof node !== 'object' || videos.length >= MAX_LIST_VIDEOS) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item);
        if (videos.length >= MAX_LIST_VIDEOS) break;
      }
      return;
    }

    // 2026+ lockupViewModel
    if (node.lockupViewModel && typeof node.lockupViewModel === 'object') {
      const lm = node.lockupViewModel;
      const cid = String(lm.contentId || '');
      if (VIDEO_ID_RE.test(cid)) {
        const title = lm.metadata?.lockupMetadataViewModel?.title?.content || '';
        const sources = lm.contentImage?.thumbnailViewModel?.image?.sources;
        addVideo(cid, title, pickThumbnailUrl(sources, cid));
      }
    }

    // Legacy playlistVideoRenderer / videoRenderer
    const renderer = node.playlistVideoRenderer || node.videoRenderer;
    if (renderer && typeof renderer === 'object') {
      const vid = String(renderer.videoId || '');
      if (VIDEO_ID_RE.test(vid)) {
        const title =
          renderer.title?.runs?.map((r) => r.text).join('') ||
          renderer.title?.simpleText ||
          '';
        const sources = renderer.thumbnail?.thumbnails;
        addVideo(vid, title, pickThumbnailUrl(sources, vid));
      }
    }

    for (const key of Object.keys(node)) {
      if (key === 'lockupViewModel' || key === 'playlistVideoRenderer' || key === 'videoRenderer') {
        continue;
      }
      walk(node[key]);
      if (videos.length >= MAX_LIST_VIDEOS) break;
    }
  }

  walk(data);
  return videos;
}

async function fetchAtomFeed(type, id) {
  const param = type === 'playlist' ? 'playlist_id' : 'channel_id';
  const url = `${YT_ORIGIN}/feeds/videos.xml?${param}=${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`無法取得 YouTube 列表 (${res.status})`);
  }
  const xml = await res.text();

  const headerPart = xml.split('<entry>')[0] || '';
  const feedTitleMatch = headerPart.match(/<title>([\s\S]*?)<\/title>/i);
  const authorMatch = headerPart.match(/<author>\s*<name>([\s\S]*?)<\/name>/i);

  const videos = [];
  const seen = new Set();
  const entryRe = /<entry>([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = entryRe.exec(xml)) !== null && videos.length < MAX_LIST_VIDEOS) {
    const entry = m[1];
    const vidMatch = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/i);
    const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/i);
    const thumbMatch = entry.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i);
    const vid = vidMatch ? vidMatch[1].trim() : '';
    if (!VIDEO_ID_RE.test(vid) || seen.has(vid)) continue;
    seen.add(vid);
    videos.push({
      videoId: vid,
      title: decodeHtmlEntities(titleMatch ? titleMatch[1].trim() : `YouTube 影片 (${vid})`),
      thumbnail: thumbMatch ? decodeHtmlEntities(thumbMatch[1].trim()) : `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
      playUrl: `${YT_ORIGIN}/watch?v=${vid}`,
    });
  }

  return {
    title: decodeHtmlEntities(feedTitleMatch ? feedTitleMatch[1].trim() : ''),
    author: decodeHtmlEntities(authorMatch ? authorMatch[1].trim() : ''),
    videos,
  };
}

function videosToEpisodes(videos, isLive = false) {
  return videos.map((v, idx) => ({
    nid: String(idx + 1),
    label: v.title,
    title: v.title,
    videoId: v.videoId,
    playUrl: v.playUrl || `${YT_ORIGIN}/watch?v=${v.videoId}`,
    thumbnail: v.thumbnail || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
    streamType: 'youtube',
    isLive: Boolean(isLive),
  }));
}

async function parseSingleVideo(videoId, isLiveHint = false) {
  const meta = await fetchOembed(videoId);
  const episodes = [
    {
      nid: '1',
      label: isLiveHint ? '直播' : '正片',
      title: meta.title,
      videoId,
      playUrl: `${YT_ORIGIN}/watch?v=${videoId}`,
      thumbnail: meta.poster,
      streamType: 'youtube',
      isLive: Boolean(isLiveHint),
    },
  ];

  return {
    sourceType: 'youtube',
    youtubeKind: 'video',
    youtubeId: videoId,
    videoId,
    detailUrl: `${YT_ORIGIN}/watch?v=${videoId}`,
    title: meta.title,
    poster: meta.poster,
    description: meta.author ? `頻道：${meta.author}` : '',
    preselectedSid: 'video',
    routes: [
      {
        sid: 'video',
        name: isLiveHint ? 'YouTube 直播' : 'YouTube 影片',
        streamType: 'youtube',
        episodes,
      },
    ],
  };
}

async function parsePlaylist(playlistId) {
  const detailUrl = `${YT_ORIGIN}/playlist?list=${encodeURIComponent(playlistId)}`;
  let title = '';
  let author = '';
  let poster = '';
  let videos = [];

  try {
    const html = await fetchYoutubeHtml(detailUrl);
    const data = extractYtInitialData(html);
    if (data) {
      title =
        data?.metadata?.playlistMetadataRenderer?.title ||
        extractMeta(html, 'og:title') ||
        '';
      poster = extractMeta(html, 'og:image') || '';
      videos = extractVideosFromInitialData(data);
    }
  } catch {
    // fallback to Atom feed below
  }

  if (videos.length === 0 || !title) {
    try {
      const feed = await fetchAtomFeed('playlist', playlistId);
      if (!title && feed.title) title = feed.title;
      if (!author && feed.author) author = feed.author;
      if (videos.length === 0) videos = feed.videos;
    } catch {
      // handled below if videos still empty
    }
  }

  if (videos.length === 0) {
    throw new Error('找不到公開的播放清單影片（可能為私人或無法存取的清單）');
  }

  if (!poster) poster = videos[0].thumbnail;
  if (!title) title = `YouTube 播放清單 (${playlistId})`;

  return {
    sourceType: 'youtube',
    youtubeKind: 'playlist',
    youtubeId: playlistId,
    playlistId,
    detailUrl,
    title,
    poster,
    description: author ? `播放清單建立者：${author}（共 ${videos.length} 部）` : `YouTube 播放清單（共 ${videos.length} 部）`,
    preselectedSid: 'playlist',
    routes: [
      {
        sid: 'playlist',
        name: 'YouTube 播放清單',
        streamType: 'youtube',
        episodes: videosToEpisodes(videos),
      },
    ],
  };
}

async function parseChannel(urlInfo) {
  const html = await fetchYoutubeHtml(urlInfo.detailUrl);
  const data = extractYtInitialData(html);

  const cidMatch =
    html.match(/"externalId":"(UC[\w-]+)"/) ||
    html.match(/channel_id=(UC[\w-]+)/);
  const channelId = urlInfo.channelId || (cidMatch ? cidMatch[1] : '');

  let title =
    data?.metadata?.channelMetadataRenderer?.title ||
    extractMeta(html, 'og:title') ||
    '';
  let poster =
    data?.metadata?.channelMetadataRenderer?.avatar?.thumbnails?.slice(-1)?.[0]?.url ||
    extractMeta(html, 'og:image') ||
    '';
  const desc =
    data?.metadata?.channelMetadataRenderer?.description ||
    extractMeta(html, 'og:description') ||
    '';

  let videos = data ? extractVideosFromInitialData(data) : [];

  if (videos.length === 0 && channelId) {
    try {
      const feed = await fetchAtomFeed('channel', channelId);
      if (!title && feed.title) title = feed.title;
      videos = feed.videos;
    } catch {
      // handled below
    }
  }

  if (videos.length === 0) {
    throw new Error('此頻道目前沒有可公開讀取的影片');
  }

  if (!poster) poster = videos[0].thumbnail;
  if (!title) title = 'YouTube 頻道';

  return {
    sourceType: 'youtube',
    youtubeKind: 'channel',
    youtubeId: channelId || urlInfo.channelBaseUrl.split('/').pop(),
    channelId: channelId || '',
    detailUrl: urlInfo.detailUrl,
    title,
    poster,
    description: desc || `YouTube 頻道最新 ${videos.length} 部影片`,
    preselectedSid: 'channel',
    routes: [
      {
        sid: 'channel',
        name: 'YouTube 頻道',
        streamType: 'youtube',
        episodes: videosToEpisodes(videos),
      },
    ],
  };
}

async function parseChannelLive(urlInfo) {
  const html = await fetchYoutubeHtml(urlInfo.detailUrl);
  const canonicalMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i);
  const canonicalUrl = canonicalMatch ? canonicalMatch[1] : '';
  const canonicalVid = extractVideoIdFromUrl(canonicalUrl);
  const cidMatch =
    html.match(/"externalId":"(UC[\w-]+)"/) ||
    html.match(/channel_id=(UC[\w-]+)/);
  const channelId = urlInfo.channelId || (cidMatch ? cidMatch[1] : '');

  if (canonicalVid) {
    const meta = await fetchOembed(canonicalVid);
    return {
      sourceType: 'youtube',
      youtubeKind: 'channel_live',
      youtubeId: channelId || canonicalVid,
      channelId: channelId || '',
      detailUrl: urlInfo.detailUrl,
      title: meta.title || `${meta.author || 'YouTube'} 直播`,
      poster: meta.poster,
      description: meta.author ? `頻道直播：${meta.author}` : 'YouTube 頻道直播',
      preselectedSid: 'channel_live',
      routes: [
        {
          sid: 'channel_live',
          name: 'YouTube 直播',
          streamType: 'youtube',
          episodes: [
            {
              nid: '1',
              label: '直播中',
              title: meta.title,
              videoId: canonicalVid,
              playUrl: `${YT_ORIGIN}/watch?v=${canonicalVid}`,
              thumbnail: meta.poster,
              streamType: 'youtube',
              isLive: true,
            },
          ],
        },
      ],
    };
  }

  // Channel is not currently live -> fallback to channel videos while keeping detailUrl as /live
  const channelResult = await parseChannel({
    ...urlInfo,
    kind: 'channel',
    detailUrl: `${urlInfo.channelBaseUrl}/videos`,
  });
  return {
    ...channelResult,
    youtubeKind: 'channel_live',
    detailUrl: urlInfo.detailUrl,
    description: `${channelResult.title}（目前未開播，已載入最新影片）`,
    preselectedSid: 'channel_live',
    routes: [
      {
        sid: 'channel_live',
        name: 'YouTube 頻道',
        streamType: 'youtube',
        episodes: channelResult.routes[0].episodes,
      },
    ],
  };
}

async function parseYoutube(inputUrl) {
  const urlInfo = parseYoutubeUrl(inputUrl);

  if (urlInfo.kind === 'video') {
    return parseSingleVideo(urlInfo.videoId, urlInfo.isLiveHint);
  }

  if (urlInfo.kind === 'playlist') {
    return parsePlaylist(urlInfo.playlistId);
  }

  if (urlInfo.kind === 'video_in_playlist') {
    const single = await parseSingleVideo(urlInfo.videoId, urlInfo.isLiveHint);
    try {
      const playlist = await parsePlaylist(urlInfo.playlistId);
      return {
        sourceType: 'youtube',
        youtubeKind: 'video_in_playlist',
        youtubeId: playlist.playlistId,
        playlistId: playlist.playlistId,
        videoId: urlInfo.videoId,
        detailUrl: urlInfo.detailUrl,
        title: playlist.title,
        poster: playlist.poster || single.poster,
        description: playlist.description || single.description,
        preselectedSid: 'playlist',
        routes: [
          playlist.routes[0],
          single.routes[0],
        ],
      };
    } catch {
      return single;
    }
  }

  if (urlInfo.kind === 'channel_live') {
    return parseChannelLive(urlInfo);
  }

  return parseChannel(urlInfo);
}

module.exports = {
  isYoutubeUrl,
  extractVideoIdFromUrl,
  parseYoutubeUrl,
  parseYoutube,
};
