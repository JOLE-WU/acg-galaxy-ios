/* ============ 次元动漫 主逻辑 ============ */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const state = {
    heroTimeline: null,
    heroIndex: 0,
    heroItems: [],
    currentDetail: null,
    player: { anime: null, episode: 1, hls: null, source: null, tab: 'episodes' },
    explorePage: 1,
    exploreGenre: null,
    exploreSort: 'POPULARITY_DESC',
    exploreHasNext: true,
    searchTimer: null,
    online: { sources: [], sourceId: null, keyword: '', results: [], channels: [], channelIdx: 0, anime: null }
  };

  /* ---------- 工具函数 ---------- */
  function esc(s) {
    if (!s) return '';
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function stripHtml(s) { return s ? s.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&') : ''; }
  function titleOf(m) { return m.title?.english || m.title?.romaji || m.title?.native || '未命名'; }
  function scoreOf(m) { return m.averageScore ? (m.averageScore / 10).toFixed(1) : '—'; }
  function statusText(s) {
    return ({ RELEASING: '连载中', FINISHED: '已完结', NOT_YET_RELEASED: '未播出', CANCELLED: '已取消', HIATUS: '暂停' })[s] || '';
  }
  function formatText(f) {
    return ({ TV: 'TV', MOVIE: '剧场版', OVA: 'OVA', ONA: '网络动画', SPECIAL: '特别篇' })[f] || f || '';
  }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._timer); t._timer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  /* ---------- 卡片 HTML ---------- */
  function animeCardHTML(m, extraClass = '') {
    const isSub = m.status === 'RELEASING';
    return `
      <div class="anime-card ${extraClass}" data-id="${m.id}">
        <div class="card-cover">
          <img src="${esc(m.coverImage?.large || '')}" alt="${esc(titleOf(m))}" loading="lazy" onerror="this.style.opacity=0" />
          <div class="card-score"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l3 6.5 7 .9-5 4.8 1.2 7L12 18l-6.2 3.2L7 14.2 2 9.4l7-.9z"/></svg>${scoreOf(m)}</div>
          ${m.episodes ? `<div class="card-eps"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/></svg>${m.episodes}集</div>` : ''}
          ${isSub ? '<div class="card-sub">更新中</div>' : ''}
        </div>
        <div class="card-title">${esc(titleOf(m))}</div>
        <div class="card-subtitle">${esc(m.title?.native || '')}</div>
      </div>`;
  }

  function bindCards(root) {
    $$('.anime-card', root).forEach(el => {
      el.addEventListener('click', () => openDetail(Number(el.dataset.id)));
    });
  }

  /* ---------- 首页 ---------- */
  async function initHome() {
    // 分类快捷入口
    $('#quickCats').innerHTML = [
      { e: '🔥', t: '热门', g: null },
      { e: '🎬', t: '剧场版', g: null },
      { e: '🌸', t: '日常', g: 'Slice of Life' },
      { e: '⚔️', t: '战斗', g: 'Action' }
    ].map((c, i) => `<button class="quick-cat" data-genre="${esc(c.g || '')}" data-idx="${i}"><span class="q-ico">${c.e}</span>${c.t}</button>`).join('');
    $$('.quick-cat').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.idx === '1') { nav('explore'); }
      else if (b.dataset.genre) openExploreGenre(b.dataset.genre);
      else nav('explore');
    }));

    // 并发加载各板块
    const [hero, airing, top, season] = await Promise.allSettled([
      AniAPI.getHero(), AniAPI.getAiring(), AniAPI.getTop(), AniAPI.getSeason()
    ]);

    if (hero.status === 'fulfilled' && hero.value.length) {
      state.heroItems = hero.value;
      renderHero();
    }
    if (airing.status === 'fulfilled') { $('#airingRow').innerHTML = airing.value.map(m => animeCardHTML(m)).join(''); bindCards($('#airingRow')); }
    if (top.status === 'fulfilled') { $('#topRow').innerHTML = top.value.map(m => animeCardHTML(m)).join(''); bindCards($('#topRow')); }
    if (season.status === 'fulfilled') {
      $('#seasonRow').innerHTML = season.value.map(m => animeCardHTML(m)).join(''); bindCards($('#seasonRow'));
      const now = new Date();
      $('#todayHint').textContent = `${now.getMonth() + 1}月新番`;
    }

    // 继续观看
    renderContinue();
    // 热门搜索标签
    $('#trendTags').innerHTML = AniAPI.trendingKeywords.map(k => `<button class="trend-tag" data-kw="${esc(k)}">${esc(k)}</button>`).join('');
    $$('.trend-tag').forEach(b => b.addEventListener('click', () => { $('#searchInput').value = b.dataset.kw; doSearch(b.dataset.kw); }));
  }

  function renderHero() {
    const items = state.heroItems;
    $('#heroSlides').innerHTML = items.map((m, i) => `<div class="hero-slide ${i === 0 ? 'active' : ''}" data-i="${i}"><img src="${esc(m.bannerImage || m.coverImage?.extraLarge || '')}" alt="" /></div>`).join('');
    $('#heroDots').innerHTML = items.map((_, i) => `<i class="${i === 0 ? 'active' : ''}"></i>`).join('');
    showHero(0);
    clearInterval(state.heroTimeline);
    state.heroTimeline = setInterval(() => showHero((state.heroIndex + 1) % items.length), 5000);
  }

  function showHero(i) {
    const items = state.heroItems;
    if (!items.length) return;
    state.heroIndex = i;
    const m = items[i];
    $$('.hero-slide').forEach((s, idx) => s.classList.toggle('active', idx === i));
    $$('.hero-dots i').forEach((d, idx) => d.classList.toggle('active', idx === i));
    $('#heroTitle').textContent = titleOf(m);
    $('#heroDesc').textContent = stripHtml(m.description) || '精彩剧情，不容错过。';
    $('#heroMeta').innerHTML = `
      <span class="score">★ ${scoreOf(m)}</span><span class="dot"></span>
      <span>${statusText(m.status)}</span><span class="dot"></span>
      <span>${m.episodes ? m.episodes + '集' : formatText(m.format)}</span>
      ${m.seasonYear ? `<span class="dot"></span><span>${m.seasonYear}</span>` : ''}`;
    $('#heroPlay').onclick = () => openOnline(m);
    $('#heroDetail').onclick = () => openDetail(m.id);
  }

  function renderContinue() {
    const history = Store.list('history');
    const sec = $('#continueSection');
    if (!history.length) { sec.style.display = 'none'; return; }
    sec.style.display = 'block';
    $('#continueRow').innerHTML = history.slice(0, 8).map(h => `
      <div class="continue-card" data-id="${h.id}">
        <img src="${esc(h.cover || '')}" alt="" />
        <div class="cc-info">
          <div class="cc-title">${esc(h.title?.english || h.title?.romaji || '')}</div>
          <div class="cc-ep">看到第 ${h.episode} 集${h.total ? ' / ' + h.total : ''}</div>
          <div class="cc-bar"><i style="width:${h.progress || 0}%"></i></div>
        </div>
      </div>`).join('');
    $$('.continue-card').forEach(el => el.addEventListener('click', () => openPlayerById(Number(el.dataset.id))));
  }

  /* ---------- 导航 ---------- */
  function nav(view) {
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
    $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.nav === view));
    $('#main').scrollTop = 0;
    $('#topbar').classList.remove('hidden');
    if (view === 'home') renderContinue();
    if (view === 'library') renderLibrary();
    if (view === 'profile') updateProfileStats();
  }

  /* ---------- 探索 ---------- */
  async function initExplore() {
    const genres = [
      { n: '动作', g: 'Action', e: '⚔️' }, { n: '冒险', g: 'Adventure', e: '🗺️' },
      { n: '奇幻', g: 'Fantasy', e: '✨' }, { n: '科幻', g: 'Sci-Fi', e: '🚀' },
      { n: '日常', g: 'Slice of Life', e: '🌸' }, { n: '恋爱', g: 'Romance', e: '💗' },
      { n: '悬疑', g: 'Mystery', e: '🔍' }, { n: '喜剧', g: 'Comedy', e: '😄' },
      { n: '热血', g: 'Shounen', e: '🔥' }, { n: '战斗', g: 'Action', e: '🥊' },
      { n: '音乐', g: 'Music', e: '🎵' }, { n: '恐怖', g: 'Horror', e: '👻' },
      { n: '运动', g: 'Sports', e: '🏐' }, { n: '历史', g: 'Historical', e: '🏯' },
      { n: '机甲', g: 'Mecha', e: '🤖' }, { n: '治愈', g: 'Drama', e: '🌿' }
    ];
    $('#genreGrid').innerHTML = genres.map(x => `<button class="genre-item" data-genre="${esc(x.g)}"><span class="g-emoji">${x.e}</span>${x.n}</button>`).join('');
    $$('.genre-item').forEach(b => b.addEventListener('click', () => openExploreGenre(b.dataset.genre)));

    $('#exploreSort').addEventListener('change', e => {
      state.exploreSort = e.target.value; loadExplore(true);
    });
    $('#exploreMore').addEventListener('click', () => loadExplore(false));
    await loadExplore(true);
  }

  async function loadExplore(reset) {
    if (reset) { state.explorePage = 1; state.exploreHasNext = true; $('#exploreGrid').innerHTML = ''; }
    if (!state.exploreHasNext) return;
    $('#exploreMore').textContent = '加载中...'; $('#exploreMore').disabled = true;
    try {
      const r = await AniAPI.getExplore(state.explorePage, state.exploreGenre, state.exploreSort);
      $('#exploreGrid').innerHTML += r.list.map(m => animeCardHTML(m)).join('');
      bindCards($('#exploreGrid'));
      state.exploreHasNext = r.hasNext;
      state.explorePage++;
      $('#exploreMore').textContent = r.hasNext ? '加载更多' : '— 已全部加载 —';
      $('#exploreMore').disabled = !r.hasNext;
    } catch (e) { $('#exploreMore').textContent = '加载失败，点击重试'; $('#exploreMore').disabled = false; }
  }

  function openExploreGenre(genre) {
    state.exploreGenre = genre;
    $('#exploreListTitle').textContent = genre ? `${genre} 番剧` : '全部番剧';
    nav('explore');
    loadExplore(true);
  }

  /* ---------- 搜索 ---------- */
  function initSearch() {
    $('#searchBtn').addEventListener('click', () => {
      $('#searchOverlay').classList.add('show');
      setTimeout(() => $('#searchInput').focus(), 100);
      $('#searchResults').innerHTML = '';
      $('#searchTrending').style.display = 'block';
    });
    $('#searchClose').addEventListener('click', () => $('#searchOverlay').classList.remove('show'));
    $('#searchOverlay').addEventListener('click', e => { if (e.target === $('#searchOverlay')) $('#searchOverlay').classList.remove('show'); });
    $('#searchInput').addEventListener('input', e => {
      clearTimeout(state.searchTimer);
      const v = e.target.value.trim();
      if (!v) { $('#searchResults').innerHTML = ''; $('#searchTrending').style.display = 'block'; return; }
      state.searchTimer = setTimeout(() => doSearch(v), 450);
    });
  }

  async function doSearch(kw) {
    $('#searchTrending').style.display = 'none';
    $('#searchResults').innerHTML = '<div style="padding:30px;text-align:center;color:var(--text-faint)">搜索中...</div>';
    try {
      const list = await AniAPI.search(kw);
      if (!list.length) { $('#searchResults').innerHTML = '<div class="empty-state"><div class="e-ico">🔍</div><h3>没有找到相关番剧</h3><p>换个关键词试试吧</p></div>'; return; }
      $('#searchResults').innerHTML = list.map(m => `
        <div class="search-result-item" data-id="${m.id}">
          <img src="${esc(m.coverImage?.large || '')}" alt="" loading="lazy" />
          <div class="sri-info">
            <div class="sri-title">${esc(titleOf(m))}</div>
            <div class="sri-meta">${statusText(m.status)} · ${m.episodes ? m.episodes + '集' : formatText(m.format)} · <span class="sri-score">★ ${scoreOf(m)}</span></div>
            <div class="sri-meta" style="margin-top:3px">${esc(m.title?.native || '')}</div>
          </div>
        </div>`).join('');
      $$('.search-result-item').forEach(el => el.addEventListener('click', () => {
        $('#searchOverlay').classList.remove('show');
        openDetail(Number(el.dataset.id));
      }));
    } catch (e) { $('#searchResults').innerHTML = '<div class="empty-state"><p>搜索失败，请稍后重试</p></div>'; }
  }

  /* ---------- 追番列表 ---------- */
  function renderLibrary() {
    const active = $('.lib-tab.active')?.dataset.lib || 'watching';
    const lists = { watching: Store.list('watching'), planned: Store.list('planned'), history: Store.list('history') };
    $('#libCount1').textContent = lists.watching.length;
    $('#libCount2').textContent = lists.planned.length;
    $('#libCount3').textContent = lists.history.length;
    const arr = lists[active];
    if (!arr.length) {
      const map = { watching: ['📺', '还没有追番', '去发现页添加喜欢的番剧吧'], planned: ['📝', '想看列表是空的', '把想看的番剧加入这里'], history: ['🕐', '暂无观看记录', '开始观看后会自动记录'] };
      const m = map[active];
      $('#libraryContent').innerHTML = `<div class="empty-state"><div class="e-ico">${m[0]}</div><h3>${m[1]}</h3><p>${m[2]}</p></div>`;
      return;
    }
    $('#libraryContent').innerHTML = `<div class="lib-grid">${arr.map(m => animeCardHTML({
      id: m.id, title: m.title, coverImage: { large: m.cover }, averageScore: m.score ? m.score / 10 : null,
      episodes: m.total, status: 'FINISHED'
    })).join('')}</div>`;
    bindCards($('#libraryContent'));
  }

  function updateProfileStats() {
    $('#statWatching').textContent = Store.list('watching').length;
    $('#statPlanned').textContent = Store.list('planned').length;
    $('#statHistory').textContent = Store.list('history').length;
  }

  /* ---------- 详情 ---------- */
  async function openDetail(id) {
    const ov = $('#detailOverlay');
    ov.classList.add('show');
    $('#detailPanel').innerHTML = '<div style="height:300px" class="skeleton"></div>';
    try {
      const m = await AniAPI.getDetail(id);
      state.currentDetail = m;
      renderDetail(m);
    } catch (e) {
      $('#detailPanel').innerHTML = '<div class="empty-state"><p>加载失败，请重试</p></div>';
    }
  }

  function renderDetail(m) {
    const status = Store.getStatus(m.id);
    const streams = (m.externalLinks || []).filter(l => l.type === 'STREAMING');
    const studios = (m.studios?.nodes || []).map(s => s.name).join('、');
    const relations = (m.relations?.edges || []).filter(e => e.node?.coverImage).slice(0, 6);
    $('#detailPanel').innerHTML = `
      <div class="detail-hero">
        <img src="${esc(m.bannerImage || m.coverImage?.extraLarge || '')}" alt="" onerror="this.style.opacity=0" />
        <button class="detail-close" id="detailClose">✕</button>
      </div>
      <div class="detail-body">
        <img class="detail-cover" src="${esc(m.coverImage?.large || '')}" alt="" />
        <div class="detail-info-main">
          <div class="detail-title">${esc(titleOf(m))}</div>
          <div class="detail-native">${esc(m.title?.native || '')}</div>
          <div class="detail-badges">
            <span class="detail-badge score">★ ${scoreOf(m)}</span>
            <span class="detail-badge year">${m.seasonYear || ''}</span>
            <span class="detail-badge">${statusText(m.status)}</span>
            <span class="detail-badge">${formatText(m.format)}</span>
            ${m.episodes ? `<span class="detail-badge">${m.episodes}集</span>` : ''}
          </div>
        </div>
        <div class="detail-actions">
          <button class="btn btn-primary" id="detailPlayOnline"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg> 在线播放</button>
          <button class="btn btn-glass" id="detailPlayTrailer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z" stroke-linejoin="round"/></svg> 预告</button>
          <button class="btn btn-follow ${status !== 'none' ? 'following' : ''}" id="detailFollow">${status === 'watching' ? '✓ 追番中' : status === 'planned' ? '✓ 想看' : '+ 追番'}</button>
        </div>
        <div class="detail-section">
          <h4>剧情简介</h4>
          <p class="detail-desc">${esc(stripHtml(m.description) || '暂无简介')}</p>
        </div>
        ${m.genres?.length ? `<div class="detail-section"><h4>标签</h4><div class="detail-genres">${m.genres.map(g => `<span class="genre-chip">${esc(g)}</span>`).join('')}</div></div>` : ''}
        ${studios ? `<div class="detail-section"><h4>制作公司</h4><p class="detail-desc">${esc(studios)}</p></div>` : ''}
        ${streams.length ? `<div class="detail-section"><h4>观看平台</h4><div class="stream-links">${streams.map(l => `<a class="stream-link" href="${esc(l.url)}" target="_blank" rel="noopener"><span class="sd"></span>${esc(l.site)}</a>`).join('')}</div></div>` : ''}
        ${relations.length ? `<div class="detail-section"><h4>相关作品</h4><div class="card-scroller" style="margin:0 -18px">${relations.map(e => animeCardHTML({ ...e.node, title: e.node.title })).join('')}</div></div>` : ''}
      </div>`;
    $('#detailClose').onclick = () => ovClose('detailOverlay');
    $('#detailPlayTrailer').onclick = () => { ovClose('detailOverlay'); openPlayer(m); };
    $('#detailPlayOnline').onclick = () => { ovClose('detailOverlay'); openOnline(m); };
    $('#detailFollow').onclick = () => {
      // 统一用 watching 切换：未追/想看 → 追番中；追番中 → 取消
      const s = Store.toggleStatus(m.id, m, 'watching');
      const btn = $('#detailFollow');
      btn.className = 'btn btn-follow ' + (s !== 'none' ? 'following' : '');
      btn.textContent = s === 'watching' ? '✓ 追番中' : s === 'planned' ? '✓ 想看' : '+ 追番';
      toast(s === 'none' ? '已取消追番' : s === 'watching' ? '已加入追番' : '已加入想看');
      renderContinue(); updateProfileStats();
    };
    bindCards($('#detailPanel'));
    // 相关作品绑定
    $$('.card-scroller .anime-card', $('#detailPanel')).forEach(el => el.addEventListener('click', () => openDetail(Number(el.dataset.id))));
  }
  function ovClose(id) { $('#' + id).classList.remove('show'); }

  /* ---------- 播放器 ---------- */
  async function openPlayerById(id) {
    try { const m = await AniAPI.getDetail(id); openPlayer(m); }
    catch { toast('加载失败'); }
  }

  function openPlayer(anime) {
    const p = state.player;
    p.anime = anime;
    p.episode = 1;
    p.source = null;
    $('#playerPage').classList.add('show');
    $('#playerTitle').textContent = titleOf(anime);
    // 默认播放官方预告片
    playTrailer(anime);
    renderPlayerTabs();
  }

  function playTrailer(anime) {
    const t = anime.trailer;
    const box = $('#videoBox');
    destroyPlayer();
    if (t && t.site === 'youtube' && t.id) {
      box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(t.id)}?autoplay=1&rel=0" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
      $('#playerStage').appendChild(box);
    } else {
      box.innerHTML = `<div class="video-placeholder"><div class="vp-ico">🎬</div><div>该番剧暂无官方预告片<br>请在「播放源」中切换自定义源观看</div></div>`;
      $('#playerStage').appendChild(box);
    }
  }

  function playUrl(url) {
    const box = $('#videoBox');
    destroyPlayer();
    box.innerHTML = '<video id="video" playsinline webkit-playsinline controls autoplay></video>';
    $('#playerStage').appendChild(box);
    const video = $('#video');
    video.src = '';
    if (typeof Hls !== 'undefined' && Hls.isSupported() && /\.m3u8/i.test(url)) {
      const hls = new Hls({ enableWorker: true });
      hls.loadSource(url); hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
      hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) toast('播放源加载失败'); });
      state.player.hls = hls;
    } else {
      video.src = url;
      video.play().catch(() => {});
    }
  }

  function destroyPlayer() {
    if (state.player.hls) { try { state.player.hls.destroy(); } catch {} state.player.hls = null; }
    const box = $('#videoBox');
    if (box) box.innerHTML = '';
  }

  function closePlayer() {
    destroyPlayer();
    $('#playerPage').classList.remove('show');
    const a = state.player.anime;
    if (a) renderContinue();
  }

  function renderPlayerTabs() {
    $$('.player-tab').forEach(t => t.classList.toggle('active', t.dataset.ptab === state.player.tab));
    const c = $('#playerTabContent');
    const a = state.player.anime;
    if (state.player.tab === 'episodes') {
      const eps = a.episodes || 12;
      const arr = Array.from({ length: Math.min(eps, 200) }, (_, i) => i + 1);
      c.innerHTML = `<div class="ep-grid">${arr.map(n => `<button class="ep-btn ${n === state.player.episode ? 'active' : ''}" data-ep="${n}">${n}</button>`).join('')}</div>
        <p style="font-size:11px;color:var(--text-faint);margin-top:14px;text-align:center">选择集数后可在「播放源」中选择线路观看</p>`;
      $$('.ep-btn', c).forEach(b => b.addEventListener('click', () => {
        state.player.episode = Number(b.dataset.ep);
        $$('.ep-btn', c).forEach(x => x.classList.toggle('active', x === b));
        Store.saveHistory(a.id, a, state.player.episode);
        toast(`已切换到第 ${state.player.episode} 集`);
      }));
    } else if (state.player.tab === 'sources') {
      const custom = Store.getSources();
      let html = `<div class="src-item active" data-type="trailer"><div class="src-ico">🎬</div><div class="src-info"><b>官方预告片</b><small>来自 AniList · YouTube 官方频道</small></div><span class="src-tag">推荐</span></div>`;
      if (custom.length) {
        html += custom.map(s => `<div class="src-item" data-type="custom" data-url="${esc(s.url)}" data-name="${esc(s.name)}"><div class="src-ico">🔗</div><div class="src-info"><b>${esc(s.name)}</b><small>${esc(s.url.slice(0, 42))}...</small></div></div>`).join('');
      }
      html += `<button class="btn btn-primary" id="playerGoOnline" style="width:100%;margin-top:6px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.2-3.2" stroke-linecap="round"/></svg> 在线搜片播放</button>`;
      html += `<div style="margin-top:16px;padding:14px;border-radius:13px;background:var(--surface);border:1px solid var(--border);font-size:12px;line-height:1.7;color:var(--text-dim)">
        💡 <b style="color:var(--text)">关于播放源</b><br>在线搜片需连接解析后端。也可在「我的 → 播放源管理」添加自己的 m3u8 / mp4 地址。请遵守当地法律法规。
      </div>`;
      c.innerHTML = html;
      $('#playerGoOnline').onclick = () => {
        $('#playerPage').classList.remove('show');
        destroyPlayer();
        openOnline(a);
      };
      $$('.src-item', c).forEach(el => el.addEventListener('click', () => {
        $$('.src-item', c).forEach(x => x.classList.remove('active'));
        el.classList.add('active');
        if (el.dataset.type === 'trailer') { playTrailer(a); toast('已切换到官方预告片'); }
        else { playUrl(el.dataset.url); toast(`正在播放：${el.dataset.name}`); }
      }));
    } else {
      c.innerHTML = `<div class="detail-desc" style="font-size:13px;line-height:1.8">${esc(stripHtml(a.description) || '暂无简介')}</div>
        <div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap">
          <span class="detail-badge score">★ ${scoreOf(a)}</span>
          <span class="detail-badge">${statusText(a.status)}</span>
          <span class="detail-badge">${formatText(a.format)}</span>
          ${a.episodes ? `<span class="detail-badge">${a.episodes}集</span>` : ''}
        </div>`;
    }
  }

  /* ---------- 在线搜片（Animeko 源） ---------- */
  let onlineSourcesLoaded = false;

  async function openOnline(anime) {
    $('#onlineOverlay').classList.add('show');
    state.online.anime = anime;
    // 优先用中文名搜索（资源站多为中文标题）
    const t = anime?.title || {};
    const rawKw = anime?.synonyms?.find(s => /[\u4e00-\u9fa5]/.test(s))
      || (t.native && /[\u4e00-\u9fa5]/.test(t.native) ? t.native : null)
      || t.english || t.romaji || '';
    $('#onlineKeyword').value = rawKw;
    $('#onlineTitle').textContent = '在线播放 · ' + (rawKw ? rawKw.slice(0, 14) : '搜片');
    showOnlineStep('search');
    if (rawKw) doOnlineSearch();
    else $('#onlineResults').innerHTML = '<div class="online-empty">输入番剧名称，全网搜索可播放资源</div>';
  }

  function renderSourceChips() {
    const s = state.online.sources;
    if (!s.length) { $('#sourceSelectRow').innerHTML = ''; return; }
    if (!state.online.sourceId) state.online.sourceId = s[0].id;
    $('#sourceSelectRow').innerHTML = s.map(x => `<button class="source-chip ${x.id === state.online.sourceId ? 'active' : ''}" data-id="${x.id}">${esc(x.name)}</button>`).join('');
    $$('.source-chip', $('#sourceSelectRow')).forEach(b => b.addEventListener('click', () => {
      state.online.sourceId = b.dataset.id;
      $$('.source-chip', $('#sourceSelectRow')).forEach(x => x.classList.toggle('active', x === b));
      if (state.online.keyword) doOnlineSearch();
    }));
  }

  async function doOnlineSearch() {
    const kw = $('#onlineKeyword').value.trim() || state.online.keyword;
    if (!kw) { toast('请输入番剧名称'); return; }
    state.online.keyword = kw;
    showOnlineStep('search');
    $('#sourceHint').textContent = '🔍 正在全网搜索 60+ 资源站，约需 8 秒...';
    $('#onlineResults').innerHTML = '<div class="online-loading"><div class="spin"></div>正在聚合全网资源站，请稍候…</div>';
    try {
      const r = await AniAPI.searchAll(kw);
      state.online.results = r.list || [];
      $('#sourceHint').textContent = `✅ 找到 ${state.online.results.length} 个结果 · 来自 ${r.sources || 0} 个资源站`;
      if (!state.online.results.length) {
        $('#onlineResults').innerHTML = `<div class="online-empty">全网未找到「${esc(kw)}」<br>试试更简短的关键词（如去掉"第X季"）</div>`;
        return;
      }
      renderOnlineResults();
    } catch (e) {
      $('#sourceHint').textContent = '⚠️ 解析后端未连接';
      $('#onlineResults').innerHTML = '<div class="online-empty">搜索失败：' + esc(String(e.message || e).slice(0, 40)) + '</div>';
    }
  }

  function renderOnlineResults() {
    const list = state.online.results || [];
    if (!list.length) {
      $('#onlineResults').innerHTML = '<div class="online-empty">没有搜索结果</div>';
      return;
    }
    $('#onlineResults').innerHTML = list.map((m, i) => {
      const exact = m.score >= 95 ? '<span class="ori-badge exact">精准</span>' : m.score >= 75 ? '<span class="ori-badge">相关</span>' : '';
      return `
      <div class="online-result-item" data-i="${i}">
        <div class="ori-ico">🎬</div>
        <div class="ori-info">
          <b>${esc(m.title)} ${exact}</b>
          <small>${esc(m.sourceName || '资源站')} · 点击选集</small>
        </div>
        <svg class="ori-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16"><path d="M9 6l6 6-6 6" stroke-linecap="round"/></svg>
      </div>`;
    }).join('');
    $$('.online-result-item', $('#onlineResults')).forEach(el => el.addEventListener('click', () => {
      const item = state.online.results[Number(el.dataset.i)];
      state.online.sourceId = item.sourceId;
      state.online.currentUrl = item.url;
      loadOnlineDetail(item.url);
    }));
  }

  async function loadOnlineDetail(url) {
    $('#onlineResults').innerHTML = '<div class="online-loading">⏳ 加载剧集...</div>';
    try {
      const r = await AniAPI.getStreamDetail(state.online.sourceId, url);
      state.online.channels = r.channels || [];
      if (!state.online.channels.length) {
        $('#onlineResults').innerHTML = '<div class="online-empty">未找到剧集列表，请换个播放源</div>';
        return;
      }
      state.online.channelIdx = 0;
      renderChannelTabs();
      renderOnlineEpisodes();
      showOnlineStep('detail');
    } catch (e) {
      $('#onlineResults').innerHTML = '<div class="online-empty">加载失败：' + esc(String(e.message || e).slice(0, 40)) + '</div>';
    }
  }

  function renderChannelTabs() {
    const ch = state.online.channels;
    $('#channelTabs').innerHTML = ch.map((c, i) => `<button class="channel-tab ${i === state.online.channelIdx ? 'active' : ''}" data-i="${i}">${esc(c.name)} (${c.episodes.length})</button>`).join('');
    $$('.channel-tab', $('#channelTabs')).forEach(b => b.addEventListener('click', () => {
      state.online.channelIdx = Number(b.dataset.i);
      $$('.channel-tab', $('#channelTabs')).forEach(x => x.classList.toggle('active', x === b));
      renderOnlineEpisodes();
    }));
  }

  function renderOnlineEpisodes() {
    const ch = state.online.channels[state.online.channelIdx];
    if (!ch) return;
    $('#onlineEpisodes').innerHTML = ch.episodes.map((e, i) => `<button class="online-ep" data-i="${i}">${esc(e.title || (i + 1))}</button>`).join('');
    $$('.online-ep', $('#onlineEpisodes')).forEach(b => b.addEventListener('click', () => playOnlineEpisode(ch.episodes[Number(b.dataset.i)], b)));
  }

  async function playOnlineEpisode(ep, btn) {
    btn.classList.add('loading');
    btn.textContent = '解析中…';
    toast('正在解析并验证播放地址...');
    const origText = btn.textContent;
    try {
      const r = await AniAPI.getPlayUrl(state.online.sourceId, ep.url);
      if (!r.proxyUrl) throw new Error(r.error || '解析失败');
      btn.classList.remove('loading');
      // 关闭在线面板，打开播放器播放代理地址
      $('#onlineOverlay').classList.remove('show');
      const anime = state.online.anime || { title: { english: state.online.keyword }, id: 0 };
      openPlayerWithUrl(anime, r.proxyUrl, ep.title);
      if (!r.verified) toast('已找到播放源，若无法播放请返回切换其它线路');
    } catch (e) {
      btn.classList.remove('loading');
      btn.textContent = origText === '解析中…' ? '重试' : origText;
      toast('解析失败：' + String(e.message || e).slice(0, 30));
    }
  }

  function showOnlineStep(which) {
    $('#onlineStepSearch').style.display = which === 'search' ? 'block' : 'none';
    $('#onlineStepDetail').style.display = which === 'detail' ? 'block' : 'none';
    // 返回搜索时恢复已聚合的结果列表（loadOnlineDetail 会覆盖结果区）
    if (which === 'search' && (state.online.results || []).length) renderOnlineResults();
    $('#onlineBody').scrollTop = 0;
  }

  function initOnline() {
    $('#onlineBack').addEventListener('click', () => {
      if ($('#onlineStepDetail').style.display !== 'none') showOnlineStep('search');
      else $('#onlineOverlay').classList.remove('show');
    });
    $('#onlineClose').addEventListener('click', () => $('#onlineOverlay').classList.remove('show'));
    $('#onlineSearchBtn').addEventListener('click', doOnlineSearch);
    $('#onlineKeyword').addEventListener('keydown', e => { if (e.key === 'Enter') doOnlineSearch(); });
    $('#epBack').addEventListener('click', () => showOnlineStep('search'));
    $('#onlineOverlay').addEventListener('click', e => {
      if (e.target === $('#onlineOverlay')) $('#onlineOverlay').classList.remove('show');
    });
  }

  /** 用直链打开播放器（在线源播放） */
  function openPlayerWithUrl(anime, url, epTitle) {
    const p = state.player;
    p.anime = anime;
    p.episode = 1;
    $('#playerPage').classList.add('show');
    $('#playerTitle').textContent = (titleOf(anime) || state.online.keyword || '在线播放') + (epTitle ? ' · ' + epTitle : '');
    playUrl(url);
    // 记录观看历史
    Store.saveHistory(anime.id || Date.now(), anime, 1);
    state.player.tab = 'episodes';
    renderPlayerTabs();
  }

  /* ---------- 播放源管理 ---------- */
  function initSourceManager() {
    function render() {
      const s = Store.getSources();
      $('#sourceList').innerHTML = s.length ? s.map(x => `<div class="source-item"><div class="si-info"><b>${esc(x.name)}</b><small>${esc(x.url)}</small></div><button class="si-del" data-id="${x.id}">✕</button></div>`).join('') : '<p style="font-size:12px;color:var(--text-faint)">暂无自定义播放源</p>';
      $$('.si-del').forEach(b => b.addEventListener('click', () => { Store.removeSource(Number(b.dataset.id)); render(); toast('已删除'); }));
    }
    $('#sourceManagerBtn').addEventListener('click', () => { render(); $('#sourceOverlay').classList.add('show'); });
    $('#addSourceBtn').addEventListener('click', () => {
      const name = $('#sourceNameInput').value.trim();
      const url = $('#sourceUrlInput').value.trim();
      if (!name || !url) { toast('请填写名称和地址'); return; }
      if (!/^(https?:\/\/)/.test(url)) { toast('地址需以 http(s):// 开头'); return; }
      Store.addSource(name, url);
      $('#sourceNameInput').value = ''; $('#sourceUrlInput').value = '';
      render(); toast('播放源已添加');
    });
  }

  /* ---------- 主题 ---------- */
  function initTheme() {
    if (Store.getTheme() === 'light') document.body.classList.add('light');
    $('#themeBtn').addEventListener('click', () => {
      document.body.classList.toggle('light');
      Store.setTheme(document.body.classList.contains('light') ? 'light' : 'dark');
      toast(document.body.classList.contains('light') ? '已切换浅色模式' : '已切换深色模式');
    });
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    $$('[data-nav]').forEach(el => el.addEventListener('click', () => nav(el.dataset.nav)));
    $('#playerBack').addEventListener('click', closePlayer);
    $$('.player-tab').forEach(t => t.addEventListener('click', () => { state.player.tab = t.dataset.ptab; renderPlayerTabs(); }));
    $$('[data-close]').forEach(b => b.addEventListener('click', () => $('#' + b.dataset.close).classList.remove('show')));
    $$('.overlay').forEach(ov => ov.addEventListener('click', e => {
      if (e.target === ov && ov.id !== 'detailOverlay') ov.classList.remove('show');
      if (e.target === ov && ov.id === 'detailOverlay') ov.classList.remove('show');
    }));
    $$('.lib-tab').forEach(t => t.addEventListener('click', () => {
      $$('.lib-tab').forEach(x => x.classList.toggle('active', x === t)); renderLibrary();
    }));
    $('#aboutBtn').addEventListener('click', () => $('#aboutOverlay').classList.add('show'));

    // 滚动隐藏顶栏
    let lastTop = 0;
    $('#main').addEventListener('scroll', e => {
      const t = e.target.scrollTop;
      if (t > 120 && t > lastTop) $('#topbar').classList.add('hidden');
      else $('#topbar').classList.remove('hidden');
      lastTop = t;
    });
  }

  /* ---------- 启动 ---------- */
  async function boot() {
    bindEvents();
    initTheme();
    initSearch();
    initOnline();
    initSourceManager();
    await initHome();
    await initExplore();
    renderLibrary();
    updateProfileStats();
    setTimeout(() => $('#splash').classList.add('hide'), 500);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  window.addEventListener('DOMContentLoaded', boot);

  // 暴露给调试
  window.__ACG = { state, nav, openDetail, openPlayer, openOnline };
})();
