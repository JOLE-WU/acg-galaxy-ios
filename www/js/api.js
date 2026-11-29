/* ============ AniList API 封装 ============ */
const AniAPI = (() => {
  const ENDPOINT = (window.__ACG_BACKEND || '') + '/api/gql';

  // 通用查询字段
  const CARD_FIELDS = `
    id
    title { romaji english native }
    coverImage { large extraLarge }
    bannerImage
    averageScore
    episodes
    genres
    season
    seasonYear
    status
    format
    description(asHtml: false)
    trailer { id site }
    externalLinks { site url type }
  `;

  async function gql(query, variables = {}) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ query, variables })
    });
    if (!res.ok) throw new Error(`API HTTP ${res.status}`);
    const json = await res.json();
    if (json.errors && json.errors.length) throw new Error(json.errors[0].message);
    return json.data;
  }

  // 首页 Banner：热门 + 评分高
  async function getHero() {
    const q = `query { Page(page: 1, perPage: 8) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ${CARD_FIELDS} } } }`;
    const d = await gql(q);
    return (d.Page.media || []).filter(m => m.bannerImage && m.coverImage).slice(0, 6);
  }

  // 正在热播
  async function getAiring() {
    const q = `query { Page(page: 1, perPage: 14) { media(type: ANIME, status: RELEASING, sort: POPULARITY_DESC, isAdult: false) { ${CARD_FIELDS} } } }`;
    const d = await gql(q);
    return d.Page.media || [];
  }

  // 高分经典
  async function getTop() {
    const q = `query { Page(page: 1, perPage: 14) { media(type: ANIME, sort: SCORE_DESC, format_in: [TV, MOVIE], isAdult: false) { ${CARD_FIELDS} } } }`;
    const d = await gql(q);
    return d.Page.media || [];
  }

  // 当季新番（按当前日期推断季度）
  async function getSeason() {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const season = month <= 3 ? 'WINTER' : month <= 6 ? 'SPRING' : month <= 9 ? 'SUMMER' : 'FALL';
    const q = `query ($year: Int, $season: MediaSeason) {
      Page(page: 1, perPage: 16) {
        media(type: ANIME, season: $season, seasonYear: $year, sort: POPULARITY_DESC, isAdult: false) { ${CARD_FIELDS} }
      }
    }`;
    const d = await gql(q, { year, season });
    let list = d.Page.media || [];
    if (!list.length) {
      // 回退：上一季
      const q2 = `query { Page(page: 1, perPage: 16) { media(type: ANIME, status: RELEASING, sort: POPULARITY_DESC, isAdult: false) { ${CARD_FIELDS} } } }`;
      list = (await gql(q2)).Page.media || [];
    }
    return list;
  }

  // 分类探索（分页）
  async function getExplore(page = 1, genre = null, sort = 'POPULARITY_DESC') {
    let filter = '';
    let decl = '';
    let vars = { page };
    if (genre) { filter = ', genre_in: $genre'; decl = ', $genre: [String]'; vars.genre = [genre]; }
    const q = `query ($page: Int${decl}) {
      Page(page: $page, perPage: 30) {
        media(type: ANIME, isAdult: false, sort: ${sort}${filter}) { ${CARD_FIELDS} }
        pageInfo { hasNextPage }
      }
    }`;
    const d = await gql(q, vars);
    return { list: d.Page.media || [], hasNext: d.Page.pageInfo.hasNextPage };
  }

  // 搜索
  async function search(keyword, page = 1) {
    const q = `query ($keyword: String, $page: Int) {
      Page(page: $page, perPage: 20) {
        media(type: ANIME, search: $keyword, isAdult: false) { ${CARD_FIELDS} }
      }
    }`;
    const d = await gql(q, { keyword, page });
    return d.Page.media || [];
  }

  // 详情（含角色、 Relations）
  async function getDetail(id) {
    const q = `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        ${CARD_FIELDS}
        synonyms
        duration
        popularity
        favourites
        studios(isMain: true) { nodes { name } }
        relations { edges { relationType node { id title { romaji english } coverImage { large } format episodes } } }
      }
    }`;
    const d = await gql(q, { id });
    return d.Media;
  }

  // 热门搜索关键词（固定列表）
  const trendingKeywords = ['葬送的芙莉莲', '咒术回战', '进击的巨人', '间谍过家家', '鬼灭之刃', '我推的孩子', '蓝色监狱', '排球少年'];

  /* ===== 在线播放源后端（Animeko 源解析服务） ===== */
  // 后端地址：部署后改为你的服务器地址；留空则走同源 /api（适合前后端一起部署）
  const BACKEND = window.__ACG_BACKEND || '';
  async function beGet(path) {
    const res = await fetch(BACKEND + path, { method: 'GET' });
    if (!res.ok) throw new Error('后端 HTTP ' + res.status);
    const json = await res.json();
    if (json.error) throw new Error(json.error);
    return json;
  }
  const getSources      = () => beGet('/api/sources');
  const beSearch        = (id, q) => beGet(`/api/search?id=${id}&q=${encodeURIComponent(q)}`);
  // 全网聚合搜索：一次请求搜所有资源站
  const searchAll       = (q) => beGet(`/api/searchAll?q=${encodeURIComponent(q)}`);
  const getStreamDetail = (id, url) => beGet(`/api/detail?id=${id}&url=${encodeURIComponent(url)}`);
  const getPlayUrl      = (id, url) => beGet(`/api/play?id=${id}&url=${encodeURIComponent(url)}`);

  return { getHero, getAiring, getTop, getSeason, getExplore, search, getDetail, trendingKeywords, gql,
           getSources, beSearch, searchAll, getStreamDetail, getPlayUrl, BACKEND };
})();
