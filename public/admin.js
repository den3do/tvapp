(() => {
  'use strict';

  const state = {
    locked: false,
    items: [],
    parsedDraft: null,
    selectedSid: null,
    browseLoaded: false,
  };

  const els = {
    storagePill: document.getElementById('storagePill'),
    lockToggleBtn: document.getElementById('lockToggleBtn'),
    lockIcon: document.getElementById('lockIcon'),
    lockText: document.getElementById('lockText'),
    tvConnectUrl: document.getElementById('tvConnectUrl'),
    copyTvUrlBtn: document.getElementById('copyTvUrlBtn'),
    parseForm: document.getElementById('parseForm'),
    gimyUrlInput: document.getElementById('gimyUrlInput'),
    parseBtn: document.getElementById('parseBtn'),
    youtubeParseForm: document.getElementById('youtubeParseForm'),
    youtubeUrlInput: document.getElementById('youtubeUrlInput'),
    youtubeParseBtn: document.getElementById('youtubeParseBtn'),
    browseGrid: document.getElementById('browseGrid'),
    customForm: document.getElementById('customForm'),
    customTitle: document.getElementById('customTitle'),
    customUrl: document.getElementById('customUrl'),
    customPoster: document.getElementById('customPoster'),
    parsePreview: document.getElementById('parsePreview'),
    previewPoster: document.getElementById('previewPoster'),
    previewTitle: document.getElementById('previewTitle'),
    previewDesc: document.getElementById('previewDesc'),
    previewUrl: document.getElementById('previewUrl'),
    previewRoutes: document.getElementById('previewRoutes'),
    confirmAddBtn: document.getElementById('confirmAddBtn'),
    cancelPreviewBtn: document.getElementById('cancelPreviewBtn'),
    itemCount: document.getElementById('itemCount'),
    watchlistContainer: document.getElementById('watchlistContainer'),
    routeModal: document.getElementById('routeModal'),
    modalTitle: document.getElementById('modalTitle'),
    modalRoutes: document.getElementById('modalRoutes'),
    closeModalBtn: document.getElementById('closeModalBtn'),
    toast: document.getElementById('toast'),
  };

  let toastTimer = null;
  function showToast(msg, isError = false) {
    els.toast.textContent = msg;
    els.toast.classList.toggle('error', isError);
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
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
    if (!res.ok) {
      throw new Error(data.error || `請求失敗 (${res.status})`);
    }
    return data;
  }

  async function loadInfo() {
    try {
      const info = await api('/api/info');
      if (info.storageMode === 'github-gist') {
        els.storagePill.textContent = '☁️ GitHub Gist 雲端儲存';
      } else if (info.storageMode === 'vercel-tmp') {
        els.storagePill.textContent = '⚠️ 雲端暫存模式（請設 Gist 永久保存）';
      } else {
        els.storagePill.textContent = '💾 本機 JSON 儲存';
      }
      const primaryBase =
        location.protocol === 'https:'
          ? location.origin
          : info.mdnsUrl || (Array.isArray(info.lanUrls) && info.lanUrls[0]) || location.origin;
      els.tvConnectUrl.textContent = `${primaryBase}/tv`;
    } catch {
      els.storagePill.textContent = '儲存狀態未知';
      els.tvConnectUrl.textContent = `${location.origin}/tv`;
    }
  }

  async function loadWatchlist() {
    const data = await api('/api/watchlist');
    state.locked = Boolean(data.locked);
    state.items = Array.isArray(data.items) ? data.items : [];
    renderLockState();
    renderWatchlist();
  }

  function renderLockState() {
    els.lockToggleBtn.classList.toggle('is-locked', state.locked);
    els.lockIcon.textContent = state.locked ? '🔒' : '🔓';
    els.lockText.textContent = state.locked ? '清單已鎖定 (點此解鎖)' : '清單可編輯 (點此鎖定)';
    els.confirmAddBtn.disabled = state.locked;
  }

  function renderWatchlist() {
    els.itemCount.textContent = String(state.items.length);
    els.watchlistContainer.innerHTML = '';

    if (state.items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-msg';
      empty.textContent = '目前還沒有加入任何劇集，請在上方貼上 Gimy 網址或瀏覽熱門劇集加入！';
      els.watchlistContainer.appendChild(empty);
      return;
    }

    state.items.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = `watch-item${item.enabled === false ? ' is-hidden-tv' : ''}`;

      const img = document.createElement('img');
      img.className = 'watch-poster';
      img.referrerPolicy = 'no-referrer';
      img.src = item.poster || 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 3"/>';
      img.alt = item.title;

      const info = document.createElement('div');
      info.className = 'watch-info';

      const title = document.createElement('div');
      title.className = 'watch-title';
      title.textContent = item.title;

      const badges = document.createElement('div');
      badges.className = 'watch-badges';

      const isYoutubeItem = item.sourceType === 'youtube' || item.lockedRouteType === 'youtube';

      const cloudPill = document.createElement('span');
      cloudPill.className = isYoutubeItem ? 'pill yt' : 'pill cloud';
      cloudPill.textContent = isYoutubeItem
        ? `▶ ${item.lockedRouteName || 'YouTube'}`
        : `🔒 ${item.lockedRouteName || '預設線路'}`;
      badges.appendChild(cloudPill);

      const typePill = document.createElement('span');
      typePill.className = 'pill';
      typePill.textContent = isYoutubeItem
        ? '▶ YouTube 播放器'
        : item.lockedRouteType === 'hls'
        ? '⚡ 乾淨播放器'
        : '🌐 網頁模式';
      badges.appendChild(typePill);

      const epPill = document.createElement('span');
      epPill.className = 'pill';
      epPill.textContent = isYoutubeItem
        ? `共 ${item.episodes?.length || 0} 部`
        : `共 ${item.episodes?.length || 0} 集`;
      badges.appendChild(epPill);

      if (item.sourceType === 'gimyai') {
        const total = (item.episodes || []).length;
        const resolvedCount = (item.episodes || []).filter((e) => Boolean(e.streamUrl)).length;
        const syncPill = document.createElement('span');
        syncPill.className = 'pill';
        syncPill.textContent =
          resolvedCount > 0 && resolvedCount === total
            ? `☁️ 已預抓 ${resolvedCount}/${total} 集（關電腦可播）`
            : `⏳ 已預抓 ${resolvedCount}/${total} 集（點更新集數補抓）`;
        badges.appendChild(syncPill);
      }

      if (item.progress && item.progress.updatedAt) {
        const progPill = document.createElement('span');
        progPill.className = 'pill';
        const mins = Math.floor((item.progress.currentTime || 0) / 60);
        progPill.textContent = `上次看到 ${item.progress.label || '第' + item.progress.nid + '集'} (${mins}分)`;
        badges.appendChild(progPill);
      }

      if (item.enabled === false) {
        const hidPill = document.createElement('span');
        hidPill.className = 'pill';
        hidPill.textContent = '電視端已隱藏';
        badges.appendChild(hidPill);
      }

      info.appendChild(title);
      info.appendChild(badges);

      const actions = document.createElement('div');
      actions.className = 'watch-actions';

      if (
        (item.sourceType === 'gimyai' || item.sourceType === 'youtube') &&
        Array.isArray(item.availableRoutes) &&
        item.availableRoutes.length > 1
      ) {
        const switchBtn = makeBtn(
          item.sourceType === 'youtube' ? '切換模式' : '切換雲',
          'btn btn-sm',
          () => openRouteModal(item)
        );
        switchBtn.disabled = state.locked;
        actions.appendChild(switchBtn);
      }

      if (item.sourceType === 'gimyai' || (item.sourceType === 'youtube' && item.youtubeKind !== 'video')) {
        const refLabel = item.sourceType === 'youtube' ? '更新列表' : '更新集數';
        const refBtn = makeBtn(refLabel, 'btn btn-sm', async () => {
          refBtn.disabled = true;
          refBtn.textContent = '更新中...';
          try {
            await api(`/api/watchlist/${encodeURIComponent(item.id)}/refresh`, { method: 'POST' });
            showToast(
              item.sourceType === 'youtube'
                ? `已更新「${item.title}」最新影片`
                : `已更新「${item.title}」最新集數`
            );
            await loadWatchlist();
          } catch (err) {
            showToast(err.message, true);
          } finally {
            refBtn.disabled = false;
            refBtn.textContent = refLabel;
          }
        });
        actions.appendChild(refBtn);
      }

      const visBtn = makeBtn(
        item.enabled === false ? '顯示於電視' : '電視隱藏',
        'btn btn-sm',
        async () => {
          try {
            await api(`/api/watchlist/${encodeURIComponent(item.id)}`, {
              method: 'PATCH',
              body: JSON.stringify({ enabled: item.enabled === false }),
            });
            await loadWatchlist();
          } catch (err) {
            showToast(err.message, true);
          }
        }
      );
      visBtn.disabled = state.locked;
      actions.appendChild(visBtn);

      const upBtn = makeBtn('↑', 'btn btn-sm', () => moveItem(item.id, 'up'));
      upBtn.disabled = state.locked || idx === 0;
      const downBtn = makeBtn('↓', 'btn btn-sm', () => moveItem(item.id, 'down'));
      downBtn.disabled = state.locked || idx === state.items.length - 1;
      actions.appendChild(upBtn);
      actions.appendChild(downBtn);

      const delBtn = makeBtn('刪除', 'btn btn-sm btn-danger', async () => {
        if (!confirm(`確定要從電視片單移除「${item.title}」嗎？`)) return;
        try {
          await api(`/api/watchlist/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
          showToast(`已移除「${item.title}」`);
          await loadWatchlist();
        } catch (err) {
          showToast(err.message, true);
        }
      });
      delBtn.disabled = state.locked;
      actions.appendChild(delBtn);

      card.appendChild(img);
      card.appendChild(info);
      card.appendChild(actions);
      els.watchlistContainer.appendChild(card);
    });
  }

  function makeBtn(label, className, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  async function moveItem(id, direction) {
    try {
      await api(`/api/watchlist/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ move: direction }),
      });
      await loadWatchlist();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function parseAndPreview(url) {
    els.parseBtn.disabled = true;
    els.parseBtn.textContent = '解析中...';
    try {
      const parsed = await api(`/api/gimyai/parse?url=${encodeURIComponent(url)}`);
      parsed.sourceType = 'gimyai';
      state.parsedDraft = parsed;
      const defaultRoute =
        parsed.routes.find((r) => String(r.sid) === String(parsed.preselectedSid)) ||
        parsed.routes.find((r) => r.streamType === 'hls') ||
        parsed.routes[0];
      state.selectedSid = defaultRoute ? String(defaultRoute.sid) : null;
      renderPreview();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      els.parseBtn.disabled = false;
      els.parseBtn.textContent = '解析線路';
    }
  }

  async function parseYoutubeAndPreview(url) {
    els.youtubeParseBtn.disabled = true;
    els.youtubeParseBtn.textContent = '解析中...';
    try {
      const parsed = await api(`/api/youtube/parse?url=${encodeURIComponent(url)}`);
      parsed.sourceType = 'youtube';
      state.parsedDraft = parsed;
      const defaultRoute =
        parsed.routes.find((r) => String(r.sid) === String(parsed.preselectedSid)) ||
        parsed.routes[0];
      state.selectedSid = defaultRoute ? String(defaultRoute.sid) : null;
      renderPreview();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      els.youtubeParseBtn.disabled = false;
      els.youtubeParseBtn.textContent = '解析 YouTube';
    }
  }

  function renderPreview() {
    const d = state.parsedDraft;
    if (!d) {
      els.parsePreview.classList.add('hidden');
      return;
    }
    const isYt = d.sourceType === 'youtube';
    els.previewPoster.src = d.poster || '';
    els.previewTitle.textContent = d.title;
    els.previewDesc.textContent = d.description || '';
    els.previewUrl.textContent = d.detailUrl;

    const labelEl = els.parsePreview.querySelector('.route-select-label');
    if (labelEl) {
      labelEl.textContent = isYt
        ? '選擇要加入電視的播放模式：'
        : '選擇要鎖定給電視播放的「雲」線路：';
    }

    els.previewRoutes.innerHTML = '';
    d.routes.forEach((route) => {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `route-pill${String(route.sid) === String(state.selectedSid) ? ' is-selected' : ''}`;

      const nameSpan = document.createElement('span');
      const unit = route.streamType === 'youtube' ? '部' : '集';
      nameSpan.textContent = `${route.name} (${route.episodes.length}${unit})`;
      pill.appendChild(nameSpan);

      const tag = document.createElement('span');
      if (route.streamType === 'youtube') {
        tag.className = 'tag-yt';
        tag.textContent = '▶ YouTube 播放';
      } else {
        tag.className = route.streamType === 'hls' ? 'tag-hls' : 'tag-web';
        tag.textContent = route.streamType === 'hls' ? '⚡ 直接播放' : '🌐 網頁模式';
      }
      pill.appendChild(tag);

      pill.addEventListener('click', () => {
        state.selectedSid = String(route.sid);
        renderPreview();
      });
      els.previewRoutes.appendChild(pill);
    });

    els.parsePreview.classList.remove('hidden');
    els.parsePreview.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function loadBrowse(cat) {
    els.browseGrid.innerHTML = '<div class="empty-msg">載入 Gimy 劇迷分類中...</div>';
    try {
      const data = await api(`/api/gimyai/browse?cat=${encodeURIComponent(cat)}`);
      els.browseGrid.innerHTML = '';
      if (!data.items || data.items.length === 0) {
        els.browseGrid.innerHTML = '<div class="empty-msg">此分類暫無資料</div>';
        return;
      }
      data.items.forEach((item) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'browse-card';
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.src = item.poster;
        img.alt = item.title;

        const t = document.createElement('div');
        t.className = 'title';
        t.textContent = item.title;

        card.appendChild(img);
        card.appendChild(t);
        card.addEventListener('click', () => {
          els.gimyUrlInput.value = item.detailUrl;
          parseAndPreview(item.detailUrl);
        });
        els.browseGrid.appendChild(card);
      });
    } catch (err) {
      els.browseGrid.innerHTML = `<div class="empty-msg">${err.message}</div>`;
    }
  }

  function openRouteModal(item) {
    els.modalTitle.textContent = `切換「${item.title}」的鎖定雲`;
    els.modalRoutes.innerHTML = '';
    (item.availableRoutes || []).forEach((route) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `route-pill${String(route.sid) === String(item.lockedRouteSid) ? ' is-selected' : ''}`;
      btn.innerHTML = '';

      const label = document.createElement('span');
      const unit = route.streamType === 'youtube' ? '部' : '集';
      label.textContent = `${route.name} (${route.count || 0}${unit})`;
      btn.appendChild(label);

      const tag = document.createElement('span');
      if (route.streamType === 'youtube') {
        tag.className = 'tag-yt';
        tag.textContent = '▶ YouTube 播放';
      } else {
        tag.className = route.streamType === 'hls' ? 'tag-hls' : 'tag-web';
        tag.textContent = route.streamType === 'hls' ? '⚡ 直接播放' : '🌐 網頁模式';
      }
      btn.appendChild(tag);

      btn.addEventListener('click', async () => {
        try {
          await api(`/api/watchlist/${encodeURIComponent(item.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ lockedRouteSid: route.sid }),
          });
          els.routeModal.classList.add('hidden');
          showToast(`已切換為「${route.name}」`);
          await loadWatchlist();
        } catch (err) {
          showToast(err.message, true);
        }
      });
      els.modalRoutes.appendChild(btn);
    });
    els.routeModal.classList.remove('hidden');
  }

  // Event listeners
  document.querySelectorAll('.tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('is-active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('is-active'));
      tabBtn.classList.add('is-active');
      const target = tabBtn.dataset.tab;
      document.getElementById(`tab-${target}`).classList.add('is-active');
      if (target === 'browse' && !state.browseLoaded) {
        state.browseLoaded = true;
        loadBrowse('home');
      }
    });
  });

  document.querySelectorAll('.cat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.cat-btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      loadBrowse(btn.dataset.cat);
    });
  });

  els.parseForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = els.gimyUrlInput.value.trim();
    if (!url) return;
    if (/youtube\.com|youtu\.be/i.test(url)) {
      parseYoutubeAndPreview(url);
      return;
    }
    parseAndPreview(url);
  });

  els.youtubeParseForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = els.youtubeUrlInput.value.trim();
    if (url) parseYoutubeAndPreview(url);
  });

  els.confirmAddBtn.addEventListener('click', async () => {
    if (!state.parsedDraft) return;
    const isYt = state.parsedDraft.sourceType === 'youtube';
    els.confirmAddBtn.disabled = true;
    els.confirmAddBtn.textContent = isYt ? '加入電視片單中...' : '預抓串流並同步中...';
    try {
      await api('/api/watchlist', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: isYt ? 'youtube' : 'gimyai',
          parsed: state.parsedDraft,
          sid: state.selectedSid,
        }),
      });
      showToast(
        isYt
          ? `已加入 YouTube「${state.parsedDraft.title}」！`
          : `已加入「${state.parsedDraft.title}」並同步串流！`
      );
      state.parsedDraft = null;
      els.parsePreview.classList.add('hidden');
      els.gimyUrlInput.value = '';
      els.youtubeUrlInput.value = '';
      await loadWatchlist();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      els.confirmAddBtn.textContent = '加入電視鎖定清單';
      els.confirmAddBtn.disabled = state.locked;
    }
  });

  els.cancelPreviewBtn.addEventListener('click', () => {
    state.parsedDraft = null;
    els.parsePreview.classList.add('hidden');
  });

  els.customForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/watchlist', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'custom',
          title: els.customTitle.value.trim(),
          playUrl: els.customUrl.value.trim(),
          poster: els.customPoster.value.trim(),
        }),
      });
      showToast('已加入自訂項目！');
      els.customForm.reset();
      await loadWatchlist();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.lockToggleBtn.addEventListener('click', async () => {
    try {
      await api('/api/watchlist/lock', {
        method: 'POST',
        body: JSON.stringify({ locked: !state.locked }),
      });
      showToast(!state.locked ? '已鎖定清單，防止誤刪或更動' : '已解除鎖定，可編輯清單');
      await loadWatchlist();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.copyTvUrlBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(els.tvConnectUrl.textContent);
      showToast('已複製電視端網址');
    } catch {
      showToast('複製失敗，請手動選取網址', true);
    }
  });

  els.closeModalBtn.addEventListener('click', () => els.routeModal.classList.add('hidden'));
  els.routeModal.addEventListener('click', (e) => {
    if (e.target === els.routeModal) els.routeModal.classList.add('hidden');
  });

  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      } finally {
        location.replace('/login');
      }
    });
  }

  loadInfo();
  loadWatchlist().catch((err) => showToast(err.message, true));
})();
