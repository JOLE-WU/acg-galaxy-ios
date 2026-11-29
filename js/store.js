/* ============ 本地存储：追番 / 观看记录 / 播放源 ============ */
const Store = (() => {
  const K = { watching: 'acg_watching', planned: 'acg_planned', history: 'acg_history', sources: 'acg_sources', theme: 'acg_theme' };

  function get(key) {
    try { return JSON.parse(localStorage.getItem(K[key]) || (key === 'sources' ? '[]' : '{}')); }
    catch { return key === 'sources' ? [] : {}; }
  }
  function set(key, val) { localStorage.setItem(K[key], JSON.stringify(val)); }

  // 追番状态：watching / planned / none
  function getStatus(id) {
    if (get('watching')[id]) return 'watching';
    if (get('planned')[id]) return 'planned';
    return 'none';
  }
  function toggleStatus(id, anime, status) {
    const key = status === 'watching' ? 'watching' : 'planned';
    const other = status === 'watching' ? 'planned' : 'watching';
    const cur = get(key);
    const oth = get(other);
    if (cur[id]) { delete cur[id]; set(key, cur); return 'none'; }
    delete oth[id]; set(other, oth);
    cur[id] = { id, title: anime.title, cover: anime.coverImage?.large, score: anime.averageScore, ts: Date.now() };
    set(key, cur);
    return status;
  }
  function list(key) {
    const obj = get(key);
    return Object.values(obj).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  }

  // 观看记录：记录观看进度
  function saveHistory(id, anime, episode) {
    const h = get('history');
    h[id] = {
      id, title: anime.title, cover: anime.coverImage?.large,
      episode, total: anime.episodes,
      progress: anime.episodes ? Math.min(100, Math.round(episode / anime.episodes * 100)) : 0,
      ts: Date.now()
    };
    set('history', h);
  }

  // 自定义播放源
  function getSources() { return get('sources'); }
  function addSource(name, url) {
    const s = getSources();
    s.push({ id: Date.now(), name, url });
    set('sources', s);
    return s;
  }
  function removeSource(id) { set('sources', getSources().filter(s => s.id !== id)); }

  // 主题
  function getTheme() { return localStorage.getItem(K.theme) || 'dark'; }
  function setTheme(t) { localStorage.setItem(K.theme, t); }

  return { getStatus, toggleStatus, list, saveHistory, getSources, addSource, removeSource, getTheme, setTheme };
})();
