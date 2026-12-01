(() => {
  'use strict';

  const appState = {
    view: 'home', // 'home' | 'detail' | 'player'
    locked: false,
    items: [],
    currentItem: null,
    currentEpIdx: 0,
    activeSid: '',
    activeRouteName: '',
    resolvedRoutes: [],
    currentPlayUrl: '',
    focusedEl: null,
    modalOpen: false,
    modalReturnEl: null,
    osdVisible: false,
    playerMode: 'hls', // 'hls' | 'youtube' | 'web'
    hlsInstance: null,
    ytPlayer: null,
    ytUiTimer: null,
    ytAutoplayTimer: null,
    ytApiPromise: null,
    proxyRetried: false,
    progressTimer: null,
    osdHideTimer: null,
    nextTimer: null,
  };

  const els = {
    viewHome: document.getElementById('view-home'),
    viewDetail: document.getElementById('view-detail'),
    viewPlayer: document.getElementById('view-player'),
    tvLockBadge: document.getElementById('tvLockBadge'),
    homeRefreshBtn: document.getElementById('homeRefreshBtn'),
    emptyRefreshBtn: document.getElementById('emptyRefreshBtn'),
    tvClock: document.getElementById('tvClock'),
    osdClock: document.getElementById('osdClock'),
    homeGrid: document.getElementById('homeGrid'),
    homeEmpty: document.getElementById('homeEmpty'),
    adminHintUrl: document.getElementById('adminHintUrl'),
    detailPoster: document.getElementById('detailPoster'),
    detailTitle: document.getElementById('detailTitle'),
    detailCloudBadge: document.getElementById('detailCloudBadge'),
    detailEpCount: document.getElementById('detailEpCount'),
    detailDesc: document.getElementById('detailDesc'),
    detailPlayBtn: document.getElementById('detailPlayBtn'),
    detailRefreshBtn: document.getElementById('detailRefreshBtn'),
    detailRouteBtn: document.getElementById('detailRouteBtn'),
    detailBackBtn: document.getElementById('detailBackBtn'),
    detailEpGrid: document.getElementById('detailEpGrid'),
    videoEl: document.getElementById('videoEl'),
    ytPlayerWrap: document.getElementById('ytPlayerWrap'),
    ytClickShield: document.getElementById('ytClickShield'),
    webFallbackWrap: document.getElementById('webFallbackWrap'),
    webIframe: document.getElementById('webIframe'),
    webInfoText: document.getElementById('webInfoText'),
    webSwitchHlsBtn: document.getElementById('webSwitchHlsBtn'),
    webOpenNewBtn: document.getElementById('webOpenNewBtn'),
    webBackBtn: document.getElementById('webBackBtn'),
    playerLoading: document.getElementById('playerLoading'),
    playerLoadingText: document.getElementById('playerLoadingText'),
    playerError: document.getElementById('playerError'),
    playerErrorTitle: document.getElementById('playerErrorTitle'),
    playerErrorDesc: document.getElementById('playerErrorDesc'),
    errSwitchRouteBtn: document.getElementById('errSwitchRouteBtn'),
    errWebModeBtn: document.getElementById('errWebModeBtn'),
    errBackBtn: document.getElementById('errBackBtn'),
    nextCountdown: document.getElementById('nextCountdown'),
    nextText: document.getElementById('nextText'),
    nextPlayNowBtn: document.getElementById('nextPlayNowBtn'),
    nextCancelBtn: document.getElementById('nextCancelBtn'),
    seekBadge: document.getElementById('seekBadge'),
    playerOsd: document.getElementById('playerOsd'),
    osdTitle: document.getElementById('osdTitle'),
    osdSub: document.getElementById('osdSub'),
    osdCurrTime: document.getElementById('osdCurrTime'),
    osdDurTime: document.getElementById('osdDurTime'),
    osdBarFill: document.getElementById('osdBarFill'),
    osdPlayPauseBtn: document.getElementById('osdPlayPauseBtn'),
    osdPrevBtn: document.getElementById('osdPrevBtn'),
    osdNextBtn: document.getElementById('osdNextBtn'),
    osdRouteBtn: document.getElementById('osdRouteBtn'),
    osdWebBtn: document.getElementById('osdWebBtn'),
    osdBackBtn: document.getElementById('osdBackBtn'),
    routeModal: document.getElementById('routeModal'),
    routeModalList: document.getElementById('routeModalList'),
    routeModalCloseBtn: document.getElementById('routeModalCloseBtn'),
    tvToast: document.getElementById('tvToast'),
  };

  let toastTimer = null;
  function showToast(msg) {
    els.tvToast.textContent = msg;
    els.tvToast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.tvToast.classList.add('hidden'), 2600);
  }

  function updateClock() {
    const now = new Date();
    const str = now.toTimeString().slice(0, 5);
    els.tvClock.textContent = str;
    els.osdClock.textContent = str;
  }
  updateClock();
  setInterval(updateClock, 15000);

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(rem)}` : `${pad(m)}:${pad(rem)}`;
  }

  function extractYoutubeVideoId(url) {
    if (!url || typeof url !== 'string') return '';
    try {
      const parsed = new URL(url, location.href);
      const host = parsed.hostname.toLowerCase();
      if (host === 'youtu.be') {
        const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
        return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : '';
      }
      if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
        const v = parsed.searchParams.get('v') || '';
        if (/^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
        const parts = parsed.pathname.split('/').filter(Boolean);
        if (parts.length >= 2 && ['shorts', 'live', 'embed', 'v'].includes(parts[0])) {
          return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : '';
        }
      }
    } catch {
      // ignore invalid URL
    }
    return '';
  }

  function loadYoutubeApi() {
    if (window.YT && typeof window.YT.Player === 'function') {
      return Promise.resolve(window.YT);
    }
    if (appState.ytApiPromise) return appState.ytApiPromise;

    appState.ytApiPromise = new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        appState.ytApiPromise = null;
        reject(new Error('YouTube 播放器載入逾時'));
      }, 10000);

      const prevReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timeoutId);
        if (typeof prevReady === 'function') prevReady();
        resolve(window.YT);
      };

      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        clearTimeout(timeoutId);
        appState.ytApiPromise = null;
        reject(new Error('無法載入 YouTube 播放器腳本'));
      };
      document.head.appendChild(script);
    });

    return appState.ytApiPromise;
  }

  function isPlayerPaused() {
    if (appState.playerMode === 'youtube' && appState.ytPlayer && typeof appState.ytPlayer.getPlayerState === 'function') {
      const st = appState.ytPlayer.getPlayerState();
      return st !== window.YT?.PlayerState?.PLAYING && st !== window.YT?.PlayerState?.BUFFERING;
    }
    return els.videoEl.paused;
  }

  function getPlayerCurrentTime() {
    if (appState.playerMode === 'youtube' && appState.ytPlayer && typeof appState.ytPlayer.getCurrentTime === 'function') {
      return Number(appState.ytPlayer.getCurrentTime() || 0);
    }
    return Number(els.videoEl.currentTime || 0);
  }

  function getPlayerDuration() {
    if (appState.playerMode === 'youtube' && appState.ytPlayer && typeof appState.ytPlayer.getDuration === 'function') {
      return Number(appState.ytPlayer.getDuration() || 0);
    }
    return Number(els.videoEl.duration || 0);
  }

  function togglePlayerPlayPause() {
    if (appState.playerMode === 'youtube' && appState.ytPlayer) {
      if (isPlayerPaused()) {
        appState.ytPlayer.playVideo?.();
      } else {
        appState.ytPlayer.pauseVideo?.();
      }
      return;
    }
    if (els.videoEl.paused) {
      els.videoEl.play().catch(() => {});
    } else {
      els.videoEl.pause();
    }
  }

  function seekPlayerTo(targetSec) {
    if (appState.playerMode === 'youtube' && appState.ytPlayer && typeof appState.ytPlayer.seekTo === 'function') {
      appState.ytPlayer.seekTo(targetSec, true);
      return;
    }
    els.videoEl.currentTime = targetSec;
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    if (res.status === 401) {
      location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
      throw new Error('請先登入');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `請求失敗 (${res.status})`);
    return data;
  }

  // ---- Spatial D-pad Focus Manager ----
  function getActiveFocusables() {
    if (appState.modalOpen) {
      return [...els.routeModal.querySelectorAll('.focusable')].filter(isVisible);
    }
    if (appState.view === 'home') {
      return [...els.viewHome.querySelectorAll('.focusable')].filter(isVisible);
    }
    if (appState.view === 'detail') {
      return [...els.viewDetail.querySelectorAll('.focusable')].filter(isVisible);
    }
    if (appState.view === 'player') {
      if (!els.playerError.classList.contains('hidden')) {
        return [...els.playerError.querySelectorAll('.focusable')].filter(isVisible);
      }
      if (!els.nextCountdown.classList.contains('hidden')) {
        return [...els.nextCountdown.querySelectorAll('.focusable')].filter(isVisible);
      }
      if (!els.webFallbackWrap.classList.contains('hidden')) {
        return [...els.webFallbackWrap.querySelectorAll('.focusable')].filter(isVisible);
      }
      if (appState.osdVisible) {
        return [...els.playerOsd.querySelectorAll('.focusable')].filter(isVisible);
      }
      return [];
    }
    return [];
  }

  function isVisible(el) {
    if (!el || el.disabled) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function setFocus(el) {
    if (!el || !isVisible(el)) return;
    if (appState.focusedEl && appState.focusedEl !== el) {
      appState.focusedEl.classList.remove('is-focused');
    }
    appState.focusedEl = el;
    el.classList.add('is-focused');
    el.focus({ preventScroll: true });
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }

  function ensureFocus() {
    const list = getActiveFocusables();
    if (list.length === 0) return;
    if (appState.focusedEl && list.includes(appState.focusedEl)) {
      setFocus(appState.focusedEl);
    } else {
      setFocus(list[0]);
    }
  }

  function moveFocus(dir) {
    const list = getActiveFocusables();
    if (list.length === 0) return;
    if (!appState.focusedEl || !list.includes(appState.focusedEl)) {
      setFocus(list[0]);
      return;
    }

    const cur = appState.focusedEl.getBoundingClientRect();
    const cx = cur.left + cur.width / 2;
    const cy = cur.top + cur.height / 2;

    let best = null;
    let bestScore = Infinity;

    for (const candidate of list) {
      if (candidate === appState.focusedEl) continue;
      const r = candidate.getBoundingClientRect();
      const tx = r.left + r.width / 2;
      const ty = r.top + r.height / 2;
      const dx = tx - cx;
      const dy = ty - cy;

      if (dir === 'left' && dx >= -4) continue;
      if (dir === 'right' && dx <= 4) continue;
      if (dir === 'up' && dy >= -4) continue;
      if (dir === 'down' && dy <= 4) continue;

      const primary = dir === 'left' || dir === 'right' ? Math.abs(dx) : Math.abs(dy);
      const secondary = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
      const score = primary + secondary * 2.4;
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    if (best) setFocus(best);
  }

  // ---- View Switching ----
  function switchView(name) {
    appState.view = name;
    els.viewHome.classList.toggle('is-active', name === 'home');
    els.viewDetail.classList.toggle('is-active', name === 'detail');
    els.viewPlayer.classList.toggle('is-active', name === 'player');
  }

  // ---- Home View ----
  async function loadWatchlist() {
    const data = await api('/api/watchlist?tv=1');
    appState.locked = Boolean(data.locked);
    appState.items = Array.isArray(data.items) ? data.items : [];
    els.tvLockBadge.textContent = appState.locked ? '🔒 已鎖定片單' : '🔓 可編輯片單';
    els.adminHintUrl.textContent = `${location.origin}/admin`;
    renderHome();
  }

  function renderHome() {
    els.homeGrid.innerHTML = '';
    if (appState.items.length === 0) {
      els.homeEmpty.classList.remove('hidden');
      if (appState.view === 'home') setFocus(els.emptyRefreshBtn);
      return;
    }

    els.homeEmpty.classList.add('hidden');
    appState.items.forEach((item) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'drama-card focusable';

      const wrap = document.createElement('div');
      wrap.className = 'drama-poster-wrap';

      const img = document.createElement('img');
      img.referrerPolicy = 'no-referrer';
      img.src = item.poster || 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 3"/>';
      img.alt = item.title;
      wrap.appendChild(img);

      const isYt = item.sourceType === 'youtube' || item.lockedRouteType === 'youtube';
      const cloudTag = document.createElement('div');
      cloudTag.className = `drama-cloud-tag${isYt ? ' is-yt' : ''}`;
      cloudTag.textContent = isYt ? `▶ ${item.lockedRouteName || 'YouTube'}` : (item.lockedRouteName || '預設線路');
      wrap.appendChild(cloudTag);

      if (item.progress && item.progress.updatedAt) {
        const resTag = document.createElement('div');
        resTag.className = 'drama-resume-tag';
        resTag.textContent = `續播 ${item.progress.label || '第' + item.progress.nid + '集'}`;
        wrap.appendChild(resTag);
      }

      const body = document.createElement('div');
      body.className = 'drama-body';

      const title = document.createElement('div');
      title.className = 'drama-title';
      title.textContent = item.title;

      const sub = document.createElement('div');
      sub.className = 'drama-sub';
      const epCount = item.episodes?.length || 0;
      if (isYt) {
        sub.textContent = item.episodes?.[0]?.isLive ? '直播頻道' : `共 ${epCount} 部`;
      } else {
        sub.textContent = `共 ${epCount} 集`;
      }

      body.appendChild(title);
      body.appendChild(sub);
      card.appendChild(wrap);
      card.appendChild(body);

      card.addEventListener('click', () => openDetail(item));
      els.homeGrid.appendChild(card);
    });

    if (appState.view === 'home') {
      const firstCard = els.homeGrid.querySelector('.focusable');
      setFocus(firstCard || els.homeRefreshBtn);
    }
  }

  // ---- Detail View ----
  function openDetail(item) {
    appState.currentItem = item;
    appState.activeSid = String(item.lockedRouteSid || '');
    appState.activeRouteName = item.lockedRouteName || '預設線路';
    appState.resolvedRoutes = item.availableRoutes || [];
    switchView('detail');
    renderDetail();
    setFocus(els.detailPlayBtn);
  }

  function renderDetail() {
    const item = appState.currentItem;
    if (!item) return;

    const isYt = item.sourceType === 'youtube' || item.lockedRouteType === 'youtube';
    els.detailPoster.src = item.poster || '';
    els.detailTitle.textContent = item.title;
    els.detailCloudBadge.textContent = isYt
      ? `▶ ${appState.activeRouteName}`
      : `🔒 鎖定線路：${appState.activeRouteName}`;
    els.detailEpCount.textContent = isYt
      ? `共 ${item.episodes?.length || 0} 部`
      : `共 ${item.episodes?.length || 0} 集`;
    els.detailDesc.textContent = item.description || '';

    const eps = item.episodes || [];
    const savedNid = item.progress?.nid ? String(item.progress.nid) : null;
    const resumeIdx = savedNid ? eps.findIndex((e) => String(e.nid) === savedNid) : -1;
    const playIdx = resumeIdx >= 0 ? resumeIdx : 0;

    if (item.progress?.updatedAt && eps[playIdx]) {
      els.detailPlayBtn.textContent = isYt ? '繼續觀看' : `繼續觀看 ${eps[playIdx].label}`;
    } else if (eps[0]) {
      els.detailPlayBtn.textContent = isYt ? '立即播放' : `立即播放 ${eps[0].label}`;
    } else {
      els.detailPlayBtn.textContent = '無可用集數';
    }
    els.detailPlayBtn.onclick = () => {
      if (eps[playIdx]) startPlayback(playIdx);
    };

    const canRefresh =
      item.sourceType === 'gimyai' || (item.sourceType === 'youtube' && item.youtubeKind !== 'video');
    els.detailRefreshBtn.classList.toggle('hidden', !canRefresh);
    els.detailRefreshBtn.textContent =
      item.sourceType === 'youtube' ? '更新影片列表' : '更新最新集數';

    els.detailRouteBtn.classList.toggle(
      'hidden',
      !Array.isArray(item.availableRoutes) || item.availableRoutes.length <= 1
    );

    const isYtList = isYt && eps.length > 1;
    els.detailEpGrid.classList.toggle('is-youtube-list', isYtList);
    els.detailEpGrid.innerHTML = '';
    eps.forEach((ep, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ep-btn focusable${isYtList ? ' is-yt-ep' : ''}${savedNid && String(ep.nid) === savedNid ? ' is-watched' : ''}`;
      btn.textContent = isYtList ? `${idx + 1}. ${ep.label}` : ep.label;
      btn.addEventListener('click', () => startPlayback(idx));
      els.detailEpGrid.appendChild(btn);
    });
  }

  // ---- Player View ----
  function destroyPlayerMedia() {
    clearInterval(appState.progressTimer);
    clearInterval(appState.ytUiTimer);
    clearTimeout(appState.ytAutoplayTimer);
    clearTimeout(appState.osdHideTimer);
    clearInterval(appState.nextTimer);
    appState.progressTimer = null;
    appState.ytUiTimer = null;
    appState.ytAutoplayTimer = null;
    appState.nextTimer = null;
    appState.playerMode = 'hls';

    els.nextCountdown.classList.add('hidden');
    els.playerError.classList.add('hidden');
    els.webFallbackWrap.classList.add('hidden');
    els.webIframe.src = 'about:blank';

    if (appState.ytPlayer) {
      try {
        appState.ytPlayer.destroy();
      } catch {
        // ignore destroy error
      }
      appState.ytPlayer = null;
    }
    els.ytPlayerWrap.classList.add('hidden');
    const mount = document.getElementById('ytPlayerMount');
    if (mount) {
      mount.innerHTML = '';
    } else {
      const fresh = document.createElement('div');
      fresh.id = 'ytPlayerMount';
      els.ytPlayerWrap.insertBefore(fresh, els.ytClickShield);
    }

    if (appState.hlsInstance) {
      appState.hlsInstance.destroy();
      appState.hlsInstance = null;
    }
    els.videoEl.classList.remove('hidden');
    els.videoEl.pause();
    els.videoEl.removeAttribute('src');
    els.videoEl.load();
  }

  async function startPlayback(epIdx, overrideSid) {
    const item = appState.currentItem;
    const eps = item?.episodes || [];
    if (!eps[epIdx]) return;

    destroyPlayerMedia();
    appState.currentEpIdx = epIdx;
    appState.proxyRetried = false;
    if (overrideSid) {
      appState.activeSid = String(overrideSid);
    }

    const ep = eps[epIdx];
    appState.currentPlayUrl = ep.playUrl;

    switchView('player');
    els.playerLoading.classList.remove('hidden');
    els.playerLoadingText.textContent = `正在載入 ${ep.label}（${appState.activeRouteName}）...`;
    hideOsd();

    try {
      const ytVideoId = ep.videoId || extractYoutubeVideoId(ep.playUrl);
      const isYoutube =
        item.sourceType === 'youtube' ||
        ep.streamType === 'youtube' ||
        item.lockedRouteType === 'youtube' ||
        Boolean(ytVideoId);

      if (isYoutube && ytVideoId) {
        await playYoutubeVideo(ep, ytVideoId);
        return;
      }

      if (item.sourceType === 'custom') {
        const isDirect = /^https?:\/\/[^\s]+\.(m3u8|mp4)(\?.*)?$/i.test(ep.playUrl);
        els.playerLoading.classList.add('hidden');
        if (isDirect) {
          playHlsStream(ep.playUrl);
        } else {
          openWebFallback(ep.playUrl, []);
        }
        return;
      }

      // Use pre-resolved streamUrl directly when available (works offline/on Vercel without calling gimyai.tw!)
      if (!overrideSid && ep.streamUrl && ep.streamType === 'hls') {
        appState.activeRouteName = item.lockedRouteName || appState.activeRouteName;
        els.playerLoading.classList.add('hidden');
        playHlsStream(ep.streamUrl);
        return;
      }
      if (!overrideSid && ep.streamType === 'web' && !ep.streamUrl) {
        els.playerLoading.classList.add('hidden');
        openWebFallback(ep.playUrl, item.availableRoutes || []);
        return;
      }

      const resolved = await api(
        `/api/gimyai/resolve?playUrl=${encodeURIComponent(ep.playUrl)}&sid=${encodeURIComponent(appState.activeSid)}`
      );
      appState.activeSid = resolved.sid || appState.activeSid;
      appState.activeRouteName = resolved.routeName || appState.activeRouteName;
      if (Array.isArray(resolved.allRoutes) && resolved.allRoutes.length > 0) {
        appState.resolvedRoutes = resolved.allRoutes;
      }
      appState.currentPlayUrl = resolved.playUrl || ep.playUrl;

      els.playerLoading.classList.add('hidden');

      if (resolved.mode === 'hls' && resolved.streamUrl) {
        playHlsStream(resolved.streamUrl);
      } else {
        openWebFallback(resolved.playUrl || ep.playUrl, appState.resolvedRoutes);
      }
    } catch (err) {
      els.playerLoading.classList.add('hidden');
      showPlayerError(
        '無法解析影片線路',
        `${err.message}（若在 Vercel 雲端觀看，請先從電腦版管理後台點「更新集數」同步串流網址）`
      );
    }
  }

  async function playYoutubeVideo(ep, videoId) {
    const item = appState.currentItem;
    appState.playerMode = 'youtube';
    els.videoEl.classList.add('hidden');
    els.ytPlayerWrap.classList.remove('hidden');

    els.osdTitle.textContent = item.title;
    els.osdSub.textContent =
      item.episodes.length > 1
        ? `${ep.label} · ${appState.activeRouteName}`
        : appState.activeRouteName;

    let resumeAt = 0;
    if (
      !ep.isLive &&
      item.progress &&
      String(item.progress.nid) === String(ep.nid) &&
      Number(item.progress.currentTime) > 10
    ) {
      const dur = Number(item.progress.duration || 0);
      if (!dur || Number(item.progress.currentTime) < dur - 25) {
        resumeAt = Math.floor(Number(item.progress.currentTime));
      }
    }

    let YT;
    try {
      YT = await loadYoutubeApi();
    } catch {
      // Fallback: direct embed iframe if iframe_api script cannot load
      els.playerLoading.classList.add('hidden');
      openWebFallback(ep.playUrl, []);
      return;
    }

    if (appState.view !== 'player' || appState.playerMode !== 'youtube') return;

    const mountEl = document.getElementById('ytPlayerMount');
    if (!mountEl) return;

    const playerVars = {
      autoplay: 1,
      controls: 0,
      rel: 0,
      playsinline: 1,
      fs: 0,
      disablekb: 1,
      iv_load_policy: 3,
      modestbranding: 1,
      enablejsapi: 1,
      origin: location.origin,
    };
    if (resumeAt > 0) {
      playerVars.start = resumeAt;
    }

    appState.ytPlayer = new YT.Player(mountEl, {
      videoId,
      playerVars,
      events: {
        onReady: (event) => {
          els.playerLoading.classList.add('hidden');
          const iframe = event.target?.getIframe?.();
          if (iframe) {
            iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
            iframe.setAttribute('tabindex', '-1');
          }
          if (resumeAt > 0) {
            showToast(`已從 ${formatTime(resumeAt)} 繼續播放`);
          }
          try {
            event.target.playVideo();
          } catch {
            // handled by autoplay check below
          }

          clearInterval(appState.progressTimer);
          if (!ep.isLive) {
            appState.progressTimer = setInterval(saveCurrentProgress, 10000);
          }

          clearInterval(appState.ytUiTimer);
          appState.ytUiTimer = setInterval(() => {
            if (appState.osdVisible && appState.playerMode === 'youtube') {
              updateOsdUi();
            }
          }, 1000);

          showOsd(false);

          clearTimeout(appState.ytAutoplayTimer);
          appState.ytAutoplayTimer = setTimeout(() => {
            if (
              appState.view === 'player' &&
              appState.playerMode === 'youtube' &&
              isPlayerPaused()
            ) {
              showOsd(true);
            }
          }, 2000);
        },
        onStateChange: (event) => {
          const st = event.data;
          if (st === YT.PlayerState.PLAYING) {
            updateOsdUi();
            if (appState.osdVisible) scheduleOsdHide(2500);
          } else if (st === YT.PlayerState.PAUSED) {
            clearTimeout(appState.osdHideTimer);
            updateOsdUi();
            if (!ep.isLive) saveCurrentProgress();
          } else if (st === YT.PlayerState.ENDED) {
            if (!ep.isLive) saveCurrentProgress();
            handlePlaybackEnded();
          }
        },
        onError: (event) => {
          els.playerLoading.classList.add('hidden');
          const code = Number(event?.data);
          let desc = '無法播放此 YouTube 影片，可改用網頁模式開啟。';
          if (code === 101 || code === 150) {
            desc = '此 YouTube 影片禁止外部嵌入播放，請點選「改用網頁模式播放」。';
          } else if (code === 100) {
            desc = '找不到此 YouTube 影片（可能已被刪除或設為私人影片）。';
          } else if (code === 153) {
            desc = 'YouTube 播放器驗證失敗，請改用網頁模式或新視窗開啟。';
          }
          showPlayerError('YouTube 無法播放', desc);
        },
      },
    });
  }

  function handlePlaybackEnded() {
    const eps = appState.currentItem?.episodes || [];
    if (appState.currentEpIdx + 1 >= eps.length) {
      showToast('已播放至最後一部');
      showOsd(true);
      return;
    }
    let sec = 5;
    const nextEp = eps[appState.currentEpIdx + 1];
    els.nextText.textContent = `${sec} 秒後自動播放 ${nextEp.label}`;
    els.nextCountdown.classList.remove('hidden');
    setFocus(els.nextPlayNowBtn);

    clearInterval(appState.nextTimer);
    appState.nextTimer = setInterval(() => {
      sec -= 1;
      if (sec <= 0) {
        clearInterval(appState.nextTimer);
        els.nextCountdown.classList.add('hidden');
        startPlayback(appState.currentEpIdx + 1);
      } else {
        els.nextText.textContent = `${sec} 秒後自動播放 ${nextEp.label}`;
      }
    }, 1000);
  }

  function playHlsStream(streamUrl) {
    const item = appState.currentItem;
    const ep = item.episodes[appState.currentEpIdx];
    els.osdTitle.textContent = item.title;
    els.osdSub.textContent = `${ep.label} · ${appState.activeRouteName}`;

    // Determine resume time
    let resumeAt = 0;
    if (
      item.progress &&
      String(item.progress.nid) === String(ep.nid) &&
      Number(item.progress.currentTime) > 10
    ) {
      const dur = Number(item.progress.duration || 0);
      if (!dur || Number(item.progress.currentTime) < dur - 25) {
        resumeAt = Number(item.progress.currentTime);
      }
    }

    // Phase 2 Android TV Thin-Shell Native ExoPlayer Bridge
    if (window.AndroidTVBridge && typeof window.AndroidTVBridge.playStream === 'function') {
      const absoluteUrl = new URL(streamUrl, location.href).href;
      const proxyUrl = streamUrl.startsWith('/api/stream-proxy')
        ? absoluteUrl
        : `${location.origin}/api/stream-proxy?url=${encodeURIComponent(absoluteUrl)}`;
      const eps = item.episodes || [];
      const nextEp = eps[appState.currentEpIdx + 1] || null;
      const payload = {
        url: absoluteUrl,
        proxyUrl,
        title: item.title || '',
        episodeLabel: ep.label || '',
        routeName: appState.activeRouteName || '',
        resumePositionSec: resumeAt,
        hasPrev: appState.currentEpIdx > 0,
        hasNext: appState.currentEpIdx + 1 < eps.length,
        nextEpisodeLabel: nextEp ? nextEp.label : '',
        playUrl: appState.currentPlayUrl || ep.playUrl || '',
      };
      window.AndroidTVBridge.playStream(JSON.stringify(payload));
      return;
    }

    const onReadyToPlay = () => {
      if (resumeAt > 0) {
        els.videoEl.currentTime = resumeAt;
        showToast(`已從 ${formatTime(resumeAt)} 繼續播放`);
      }
      els.videoEl.play().catch(() => {
        showOsd(true);
      });
    };

    const isMp4 = /\.mp4(\?.*)?$/i.test(streamUrl);
    if (!isMp4 && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: false,
      });
      appState.hlsInstance = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(els.videoEl);
      hls.on(window.Hls.Events.MANIFEST_PARSED, onReadyToPlay);
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (!appState.proxyRetried && !streamUrl.startsWith('/api/stream-proxy')) {
          appState.proxyRetried = true;
          hls.destroy();
          appState.hlsInstance = null;
          showToast('直連較慢，自動切換代理串流重試...');
          playHlsStream(`/api/stream-proxy?url=${encodeURIComponent(streamUrl)}`);
          return;
        }
        showPlayerError('串流播放失敗', '目前這個雲線路可能暫時無法連線，可切換其他雲或改用網頁模式。');
      });
    } else if (els.videoEl.canPlayType('application/vnd.apple.mpegurl') || isMp4) {
      els.videoEl.src = streamUrl;
      els.videoEl.addEventListener('loadedmetadata', onReadyToPlay, { once: true });
      els.videoEl.addEventListener(
        'error',
        () => {
          showPlayerError('影片載入失敗', '請嘗試切換其他雲線路或改用網頁模式。');
        },
        { once: true }
      );
    } else {
      openWebFallback(appState.currentPlayUrl, appState.resolvedRoutes);
      return;
    }

    clearInterval(appState.progressTimer);
    appState.progressTimer = setInterval(saveCurrentProgress, 10000);
    showOsd(false);
  }

  function openWebFallback(playUrl, routes) {
    // Phase 2 Android TV Thin-Shell Native Bridge Hook
    if (window.AndroidTVBridge && typeof window.AndroidTVBridge.openWebFallback === 'function') {
      window.AndroidTVBridge.openWebFallback(playUrl, appState.currentItem?.title || '');
      return;
    }

    appState.playerMode = 'web';
    const ep = appState.currentItem?.episodes?.[appState.currentEpIdx];
    els.webInfoText.textContent = `${appState.currentItem?.title || ''} ${ep?.label || ''}（網頁模式 · ${appState.activeRouteName}）`;
    const hasHlsAlt = Array.isArray(routes) && routes.some((r) => r.streamType === 'hls' && r.streamUrl);
    els.webSwitchHlsBtn.classList.toggle('hidden', !hasHlsAlt);

    const ytVid = extractYoutubeVideoId(playUrl);
    const iframeUrl = ytVid
      ? `https://www.youtube.com/embed/${ytVid}?autoplay=1&rel=0&playsinline=1`
      : playUrl;
    els.webIframe.src = iframeUrl;
    els.webFallbackWrap.classList.remove('hidden');
    setFocus(hasHlsAlt ? els.webSwitchHlsBtn : els.webBackBtn);
  }

  function showPlayerError(title, desc) {
    els.playerErrorTitle.textContent = title;
    els.playerErrorDesc.textContent = desc;
    const routes = appState.resolvedRoutes.length > 0
      ? appState.resolvedRoutes
      : appState.currentItem?.availableRoutes || [];
    const hasMultipleRoutes = routes.length > 1;
    els.errSwitchRouteBtn.classList.toggle('hidden', !hasMultipleRoutes);
    els.playerError.classList.remove('hidden');
    setFocus(hasMultipleRoutes ? els.errSwitchRouteBtn : els.errWebModeBtn);
  }

  async function saveProgressValues(currentTime, duration) {
    const item = appState.currentItem;
    const ep = item?.episodes?.[appState.currentEpIdx];
    if (!item || !ep) return;

    const cur = Math.max(0, Math.floor(Number(currentTime) || 0));
    const dur = Math.max(0, Math.floor(Number(duration) || 0));
    item.progress = {
      nid: String(ep.nid),
      label: ep.label,
      currentTime: cur,
      duration: dur,
      updatedAt: new Date().toISOString(),
    };

    try {
      await api(`/api/watchlist/${encodeURIComponent(item.id)}/progress`, {
        method: 'POST',
        body: JSON.stringify({ nid: ep.nid, label: ep.label, currentTime: cur, duration: dur }),
      });
    } catch {
      // ignore transient progress save errors
    }
  }

  async function saveCurrentProgress() {
    if (appState.playerMode === 'youtube') {
      const ep = appState.currentItem?.episodes?.[appState.currentEpIdx];
      if (!appState.ytPlayer || ep?.isLive) return;
      const cur = getPlayerCurrentTime();
      const dur = getPlayerDuration();
      if (cur > 0) {
        await saveProgressValues(cur, dur);
      }
      return;
    }
    if (els.videoEl.readyState < 1) return;
    await saveProgressValues(els.videoEl.currentTime || 0, els.videoEl.duration || 0);
  }

  function scheduleOsdHide(delayMs = 3000) {
    clearTimeout(appState.osdHideTimer);
    if (
      appState.view === 'player' &&
      appState.osdVisible &&
      !appState.modalOpen &&
      !isPlayerPaused()
    ) {
      appState.osdHideTimer = setTimeout(() => {
        if (!appState.modalOpen && !isPlayerPaused()) {
          hideOsd();
        }
      }, delayMs);
    }
  }

  function showOsd(focusControls = true) {
    appState.osdVisible = true;
    els.playerOsd.classList.remove('hidden');
    els.viewPlayer.classList.remove('is-osd-hidden');
    const routes = appState.resolvedRoutes.length > 0
      ? appState.resolvedRoutes
      : appState.currentItem?.availableRoutes || [];
    els.osdRouteBtn.classList.toggle('hidden', routes.length <= 1);
    updateOsdUi();
    if (focusControls) {
      setFocus(els.osdPlayPauseBtn);
    }
    scheduleOsdHide(3000);
  }

  function hideOsd() {
    appState.osdVisible = false;
    els.playerOsd.classList.add('hidden');
    els.viewPlayer.classList.add('is-osd-hidden');
    clearTimeout(appState.osdHideTimer);
    if (appState.focusedEl && els.playerOsd.contains(appState.focusedEl)) {
      appState.focusedEl.classList.remove('is-focused');
      appState.focusedEl.blur();
      appState.focusedEl = null;
    }
  }

  function updateOsdUi() {
    const cur = getPlayerCurrentTime();
    const dur = getPlayerDuration();
    els.osdCurrTime.textContent = formatTime(cur);
    els.osdDurTime.textContent = formatTime(dur);
    els.osdBarFill.style.width = dur > 0 ? `${Math.min(100, (cur / dur) * 100)}%` : '0%';
    els.osdPlayPauseBtn.textContent = isPlayerPaused() ? '繼續播放' : '暫停';
    els.osdPrevBtn.disabled = appState.currentEpIdx <= 0;
    els.osdNextBtn.disabled = appState.currentEpIdx >= (appState.currentItem?.episodes?.length || 0) - 1;
  }

  let seekBadgeTimer = null;
  function seekBy(seconds) {
    const dur = getPlayerDuration();
    if (!dur) return;
    const cur = getPlayerCurrentTime();
    const target = Math.max(0, Math.min(dur, cur + seconds));
    seekPlayerTo(target);
    els.seekBadge.textContent = `${seconds > 0 ? '+' : ''}${seconds}秒 (${formatTime(target)})`;
    els.seekBadge.classList.remove('hidden');
    clearTimeout(seekBadgeTimer);
    seekBadgeTimer = setTimeout(() => els.seekBadge.classList.add('hidden'), 1100);
    updateOsdUi();
  }

  function exitPlayerToDetail() {
    saveCurrentProgress();
    destroyPlayerMedia();
    switchView('detail');
    renderDetail();
    setFocus(els.detailPlayBtn);
  }

  // ---- Route Switch Modal ----
  function openRouteModal(routes, onSelect) {
    appState.modalReturnEl = appState.focusedEl;
    appState.modalOpen = true;
    els.routeModalList.innerHTML = '';

    routes.forEach((r) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tv-btn focusable${String(r.sid) === String(appState.activeSid) ? ' tv-btn-primary' : ''}`;
      const badge = r.streamType === 'web' ? ' (網頁)' : '';
      btn.textContent = `${r.name}${badge}`;
      btn.addEventListener('click', () => {
        closeRouteModal();
        onSelect(r);
      });
      els.routeModalList.appendChild(btn);
    });

    els.routeModal.classList.remove('hidden');
    const first = els.routeModalList.querySelector('.focusable');
    setFocus(first || els.routeModalCloseBtn);
  }

  function closeRouteModal() {
    appState.modalOpen = false;
    els.routeModal.classList.add('hidden');
    if (appState.modalReturnEl && isVisible(appState.modalReturnEl)) {
      setFocus(appState.modalReturnEl);
    } else {
      ensureFocus();
    }
  }

  // ---- Video Events ----
  els.videoEl.addEventListener('timeupdate', () => {
    if (appState.osdVisible) updateOsdUi();
  });
  els.videoEl.addEventListener('play', () => {
    updateOsdUi();
    if (appState.osdVisible) scheduleOsdHide(2500);
  });
  els.videoEl.addEventListener('playing', () => {
    updateOsdUi();
    if (appState.osdVisible) scheduleOsdHide(2500);
  });
  els.videoEl.addEventListener('pause', () => {
    clearTimeout(appState.osdHideTimer);
    updateOsdUi();
    saveCurrentProgress();
  });
  els.videoEl.addEventListener('ended', () => {
    saveCurrentProgress();
    handlePlaybackEnded();
  });

  // ---- Button Click Bindings ----
  els.homeRefreshBtn.addEventListener('click', () => {
    loadWatchlist().then(() => showToast('片單已更新'));
  });
  els.emptyRefreshBtn.addEventListener('click', () => loadWatchlist());

  els.detailBackBtn.addEventListener('click', () => {
    switchView('home');
    renderHome();
  });

  els.detailRefreshBtn.addEventListener('click', async () => {
    const item = appState.currentItem;
    if (!item) return;
    els.detailRefreshBtn.textContent = '更新中...';
    try {
      const data = await api(`/api/watchlist/${encodeURIComponent(item.id)}/refresh`, { method: 'POST' });
      appState.currentItem = data.item;
      const idx = appState.items.findIndex((i) => i.id === item.id);
      if (idx >= 0) appState.items[idx] = data.item;
      renderDetail();
      showToast('已更新最新集數');
    } catch (err) {
      showToast(err.message);
    } finally {
      els.detailRefreshBtn.textContent = '更新最新集數';
    }
  });

  els.detailRouteBtn.addEventListener('click', () => {
    const routes = appState.currentItem?.availableRoutes || [];
    openRouteModal(routes, (r) => {
      appState.activeSid = String(r.sid);
      appState.activeRouteName = r.name;
      renderDetail();
      showToast(`已暫時切換至「${r.name}」`);
    });
  });

  els.osdPlayPauseBtn.addEventListener('click', () => {
    togglePlayerPlayPause();
    showOsd(true);
  });
  els.osdPrevBtn.addEventListener('click', () => {
    if (appState.currentEpIdx > 0) startPlayback(appState.currentEpIdx - 1);
  });
  els.osdNextBtn.addEventListener('click', () => {
    const eps = appState.currentItem?.episodes || [];
    if (appState.currentEpIdx + 1 < eps.length) startPlayback(appState.currentEpIdx + 1);
  });
  els.osdRouteBtn.addEventListener('click', () => {
    const routes = appState.resolvedRoutes.length > 0 ? appState.resolvedRoutes : appState.currentItem?.availableRoutes || [];
    openRouteModal(routes, (r) => {
      appState.activeSid = String(r.sid);
      appState.activeRouteName = r.name;
      startPlayback(appState.currentEpIdx, r.sid);
    });
  });
  els.osdWebBtn.addEventListener('click', () => {
    destroyPlayerMedia();
    openWebFallback(appState.currentPlayUrl, appState.resolvedRoutes);
  });
  els.osdBackBtn.addEventListener('click', exitPlayerToDetail);

  els.errSwitchRouteBtn.addEventListener('click', () => els.osdRouteBtn.click());
  els.errWebModeBtn.addEventListener('click', () => {
    els.playerError.classList.add('hidden');
    openWebFallback(appState.currentPlayUrl, appState.resolvedRoutes);
  });
  els.errBackBtn.addEventListener('click', exitPlayerToDetail);

  els.webSwitchHlsBtn.addEventListener('click', () => {
    const hlsRoute = appState.resolvedRoutes.find((r) => r.streamType === 'hls' && r.streamUrl);
    if (hlsRoute) {
      appState.activeSid = String(hlsRoute.sid);
      appState.activeRouteName = hlsRoute.name;
      startPlayback(appState.currentEpIdx, hlsRoute.sid);
    }
  });
  els.webOpenNewBtn.addEventListener('click', () => {
    window.open(appState.currentPlayUrl, '_blank', 'noopener');
  });
  els.webBackBtn.addEventListener('click', exitPlayerToDetail);

  els.nextPlayNowBtn.addEventListener('click', () => {
    clearInterval(appState.nextTimer);
    els.nextCountdown.classList.add('hidden');
    startPlayback(appState.currentEpIdx + 1);
  });
  els.nextCancelBtn.addEventListener('click', () => {
    clearInterval(appState.nextTimer);
    els.nextCountdown.classList.add('hidden');
    showOsd(true);
  });

  els.routeModalCloseBtn.addEventListener('click', closeRouteModal);

  // ---- Global D-pad Key Handler ----
  document.addEventListener('keydown', (e) => {
    const key = e.key;

    if (appState.modalOpen) {
      if (key === 'Escape' || key === 'Backspace' || key === 'GoBack') {
        e.preventDefault();
        closeRouteModal();
        return;
      }
      if (key === 'ArrowUp') { e.preventDefault(); moveFocus('up'); return; }
      if (key === 'ArrowDown') { e.preventDefault(); moveFocus('down'); return; }
      if (key === 'ArrowLeft') { e.preventDefault(); moveFocus('left'); return; }
      if (key === 'ArrowRight') { e.preventDefault(); moveFocus('right'); return; }
      if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        if (appState.focusedEl) appState.focusedEl.click();
      }
      return;
    }

    if (appState.view === 'player') {
      const hasOverlay =
        !els.playerError.classList.contains('hidden') ||
        !els.nextCountdown.classList.contains('hidden') ||
        !els.webFallbackWrap.classList.contains('hidden');

      if (key === 'Escape' || key === 'Backspace' || key === 'GoBack') {
        e.preventDefault();
        if (!els.nextCountdown.classList.contains('hidden')) {
          els.nextCancelBtn.click();
        } else if (appState.osdVisible && els.webFallbackWrap.classList.contains('hidden')) {
          hideOsd();
        } else {
          exitPlayerToDetail();
        }
        return;
      }

      if (hasOverlay || appState.osdVisible) {
        if (key === 'ArrowUp') {
          e.preventDefault();
          moveFocus('up');
          if (appState.osdVisible && !hasOverlay) scheduleOsdHide(3000);
          return;
        }
        if (key === 'ArrowDown') {
          e.preventDefault();
          if (appState.osdVisible && !hasOverlay) hideOsd();
          else moveFocus('down');
          return;
        }
        if (key === 'ArrowLeft') {
          e.preventDefault();
          moveFocus('left');
          if (appState.osdVisible && !hasOverlay) scheduleOsdHide(3000);
          return;
        }
        if (key === 'ArrowRight') {
          e.preventDefault();
          moveFocus('right');
          if (appState.osdVisible && !hasOverlay) scheduleOsdHide(3000);
          return;
        }
        if (key === 'Enter' || key === ' ') {
          e.preventDefault();
          if (appState.focusedEl) appState.focusedEl.click();
        }
        return;
      }

      // Direct playback controls when OSD is hidden
      if (key === 'Enter' || key === ' ' || key === 'MediaPlayPause') {
        e.preventDefault();
        togglePlayerPlayPause();
        showOsd(false);
        return;
      }
      if (key === 'ArrowLeft') { e.preventDefault(); seekBy(-15); return; }
      if (key === 'ArrowRight') { e.preventDefault(); seekBy(15); return; }
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        e.preventDefault();
        showOsd(true);
        return;
      }
      return;
    }

    // Home & Detail views
    if (key === 'ArrowUp') { e.preventDefault(); moveFocus('up'); return; }
    if (key === 'ArrowDown') { e.preventDefault(); moveFocus('down'); return; }
    if (key === 'ArrowLeft') { e.preventDefault(); moveFocus('left'); return; }
    if (key === 'ArrowRight') { e.preventDefault(); moveFocus('right'); return; }
    if (key === 'Enter' || key === ' ') {
      e.preventDefault();
      if (appState.focusedEl) appState.focusedEl.click();
      return;
    }
    if (key === 'Escape' || key === 'Backspace' || key === 'GoBack') {
      if (appState.view === 'detail') {
        e.preventDefault();
        els.detailBackBtn.click();
      }
    }
  });

  // Mouse/touch sync with focus highlight
  document.addEventListener('mouseover', (e) => {
    const f = e.target.closest('.focusable');
    if (f && isVisible(f)) setFocus(f);
  });

  // Mouse click / move on player to toggle or auto-hide OSD
  els.videoEl.addEventListener('click', () => {
    if (appState.view !== 'player') return;
    if (appState.osdVisible) hideOsd();
    else showOsd(false);
  });

  els.ytClickShield.addEventListener('click', () => {
    if (appState.view !== 'player') return;
    if (isPlayerPaused()) {
      togglePlayerPlayPause();
    }
    if (appState.osdVisible) hideOsd();
    else showOsd(false);
  });

  let lastMouseMoveTs = 0;
  els.viewPlayer.addEventListener('mousemove', () => {
    if (appState.view !== 'player') return;
    const now = Date.now();
    if (now - lastMouseMoveTs < 250) return;
    lastMouseMoveTs = now;
    const hasOverlay =
      !els.playerError.classList.contains('hidden') ||
      !els.nextCountdown.classList.contains('hidden') ||
      !els.webFallbackWrap.classList.contains('hidden');
    if (hasOverlay || appState.modalOpen) return;
    if (!appState.osdVisible) {
      showOsd(false);
    } else {
      scheduleOsdHide(3000);
    }
  });

  // ---- Phase 2 Android TV Native Callbacks ----
  window.onAndroidTVEvent = (evt) => {
    if (!evt || typeof evt !== 'object') return;
    if (Number(evt.positionSec) > 0) {
      saveProgressValues(Math.floor(evt.positionSec), Math.floor(evt.durationSec || 0));
    }
    const eps = appState.currentItem?.episodes || [];
    switch (evt.type) {
      case 'back':
      case 'web_closed':
        destroyPlayerMedia();
        switchView('detail');
        renderDetail();
        setFocus(els.detailPlayBtn);
        break;
      case 'prev':
        if (appState.currentEpIdx > 0) {
          startPlayback(appState.currentEpIdx - 1);
        } else {
          destroyPlayerMedia();
          switchView('detail');
          renderDetail();
          setFocus(els.detailPlayBtn);
        }
        break;
      case 'next':
        if (appState.currentEpIdx + 1 < eps.length) {
          startPlayback(appState.currentEpIdx + 1);
        } else {
          showToast('已播放至最後一集');
          destroyPlayerMedia();
          switchView('detail');
          renderDetail();
          setFocus(els.detailPlayBtn);
        }
        break;
      case 'switch_route': {
        const routes =
          appState.resolvedRoutes.length > 0
            ? appState.resolvedRoutes
            : appState.currentItem?.availableRoutes || [];
        switchView('detail');
        renderDetail();
        openRouteModal(routes, (r) => {
          appState.activeSid = String(r.sid);
          appState.activeRouteName = r.name;
          startPlayback(appState.currentEpIdx, r.sid);
        });
        break;
      }
      case 'web_mode':
        openWebFallback(appState.currentPlayUrl, appState.resolvedRoutes);
        break;
      case 'error':
        showPlayerError(
          '原生播放器載入失敗',
          evt.errorMessage || '目前這個雲線路可能暫時無法連線，可切換其他雲或改用網頁模式。'
        );
        break;
      default:
        break;
    }
  };

  window.onAndroidTVBack = () => {
    if (appState.modalOpen) {
      closeRouteModal();
      return 'handled';
    }
    if (appState.view === 'player') {
      if (!els.nextCountdown.classList.contains('hidden')) {
        els.nextCancelBtn.click();
        return 'handled';
      }
      if (appState.osdVisible && els.webFallbackWrap.classList.contains('hidden')) {
        hideOsd();
        return 'handled';
      }
      exitPlayerToDetail();
      return 'handled';
    }
    if (appState.view === 'detail') {
      els.detailBackBtn.click();
      return 'handled';
    }
    return 'at_home';
  };

  loadWatchlist().catch((err) => showToast(err.message));
})();
