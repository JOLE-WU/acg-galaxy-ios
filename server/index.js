/* ============ 次元动漫 解析后端 ============ */
const express = require('express');
const axios = require('axios');
const path = require('path');
const fs = require('fs');
const engine = require('./engine');

const app = express();
const PORT = process.env.PORT || 3001;

// 加载源配置
const sourcesData = JSON.parse(fs.readFileSync(path.join(__dirname, 'sources.json'), 'utf8'));
const allSources = sourcesData.exportedMediaSourceDataList.mediaSources || [];
const onlineSources = allSources.filter(s => s.factoryId === 'web-selector');
const btSources = allSources.filter(s => s.factoryId === 'rss');

// 为每个源分配稳定 id
const sourceMap = {};
onlineSources.forEach((s, i) => { sourceMap['s' + i] = s; });

// 前端静态文件（与后端同端口提供，供发布平台单端口部署）
app.use(express.static(path.join(__dirname, '..', 'www'), {
  index: 'index.html',
  dotfiles: 'ignore'
}));

app.use(express.json());
// CORS
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

// 简单内存缓存
const cache = new Map();
function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  return Promise.resolve(fn()).then(v => { cache.set(key, { v, t: Date.now() }); return v; });
}

// 源健康度：记录各源播放验证成功率，用于排序时优先展示"能播"的源
const sourceHealth = {}; // { s4: {ok: 2, fail: 5}, ... }
// 初始种子（来自全网实测：部分源直链加密/失效，播不了；能播的源优先展示）
const SEED_OK = ['s22', 's20'];
const SEED_FAIL = ['s4', 's15', 's30', 's35', 's38', 's41', 's37'];
SEED_OK.forEach(id => { sourceHealth[id] = { ok: 4, fail: 0 }; });
SEED_FAIL.forEach(id => { sourceHealth[id] = { ok: 0, fail: 3 }; });
function healthScore(id) {
  const h = sourceHealth[id];
  if (!h || (h.ok + h.fail) < 2) return 0.5; // 样本不足，中性
  return h.ok / (h.ok + h.fail);
}
function reportHealth(id, ok) {
  if (!sourceHealth[id]) sourceHealth[id] = { ok: 0, fail: 0 };
  sourceHealth[id][ok ? 'ok' : 'fail']++;
}

/** AniList GraphQL 同源代理（规避浏览器跨域/地区限制） */
app.post('/api/gql', async (req, res) => {
  try {
    const resp = await axios.post('https://graphql.anilist.co', req.body, {
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      timeout: 25000
    });
    res.status(resp.status).json(resp.data);
  } catch (e) {
    const status = e.response?.status || 502;
    res.status(status).json({ errors: [{ message: String(e.message || e).slice(0, 160) }] });
  }
});

/** 源列表 */
app.get('/api/sources', (req, res) => {
  res.json({
    sources: onlineSources.map((s, i) => ({
      id: 's' + i,
      name: s.arguments.name,
      description: s.arguments.description || '',
      icon: s.arguments.iconUrl || ''
    })),
    total: onlineSources.length,
    btCount: btSources.length
  });
});

/** 搜索（单源，保留兼容） */
app.get('/api/search', async (req, res) => {
  const { id, q } = req.query;
  const src = sourceMap[id];
  if (!src) return res.status(400).json({ error: '无效源' });
  if (!q) return res.json({ list: [] });
  try {
    const list = await cached(`search:${id}:${q}`, 5 * 60 * 1000, () => engine.search(src, q));
    res.json({ list });
  } catch (e) {
    res.json({ list: [], error: String(e.message || e).slice(0, 120) });
  }
});

/** 常见中日异体字/简繁映射（提升跨语言匹配） */
const CHAR_MAP = {
  '呪':'咒','術':'术','廻':'回','斬':'斩','鬼':'鬼','滅':'灭','刃':'刃','進':'进','撃':'击','巨人':'巨人',
  '間':'间','諜':'谍','間諜':'间谍','家':'家','縫':'缝','闇':'暗','殺':'杀','戮':'戮','戦':'战','争':'争',
  '賭':'赌','博':'博','場':'场','鋼':'钢','錬':'炼','金':'金','藍':'蓝','色':'色','監':'监','獄':'狱',
  '青春':'青春','豬':'猪','heads':'heads','SPY':'spy','ア':'a','ィ':'i','ゥ':'u','ェ':'e','ォ':'o'
};
function normalizeTitle(t) {
  let s = String(t || '')
    .replace(/第?\s*\d+\s*[集话话期篇]/g, '')
    .replace(/[（(【\[].*?[)）】\]]/g, '')
    .replace(/[\s·:：,，.。!！?？\-—_~～'"]/g, '')
    .toLowerCase();
  // 逐字替换异体字
  s = s.replace(/[呪術廻斬滅進撃間諜縫闇殺戦賭場鋼錬藍監獄豬]/g, c => CHAR_MAP[c] || c);
  return s;
}
function similarity(a, b) {
  a = normalizeTitle(a); b = normalizeTitle(b);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.includes(b) || b.includes(a)) return 80;
  // 公共子串比例
  let common = 0;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  for (let i = 0; i < shorter.length; i++) {
    if (longer.includes(shorter[i])) common++;
  }
  return Math.round((common / shorter.length) * 60);
}

/** 聚合搜索：并发搜所有源，合并去重，按相似度排序（一次请求列出全网结果） */
app.get('/api/searchAll', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ list: [], sources: 0 });
  const tryCache = req.query.fresh !== '1';
  const cacheKey = `searchAll:${q}`;
  if (tryCache) {
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.t < 10 * 60 * 1000) return res.json(hit.v);
  }

  const ids = Object.keys(sourceMap);
  const results = [];
  let succeeded = 0;
  const PER_TIMEOUT = 10000;    // 单源超时（全并发，总耗时≈此值）

  const searchOne = async (id) => {
    const src = sourceMap[id];
    try {
      const list = await Promise.race([
        engine.search(src, q),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), PER_TIMEOUT))
      ]);
      return { id, name: src.arguments.name, list: Array.isArray(list) ? list : [] };
    } catch (e) {
      return { id, name: src.arguments.name, list: [] };
    }
  };

  // 一次性全并发（63 源同时搜），总耗时≈单源超时，不再串行累加
  const settled = await Promise.all(ids.map(searchOne));
  for (const r of settled) {
    if (r.list.length) succeeded++;
    for (const item of r.list) {
      if (!item.title || !item.url) continue;
      // 相似度为主(0-100)，健康度为辅(±12分)，让"能播的源"排前面
      const base = similarity(item.title, q);
      const final = base + (healthScore(r.id) - 0.5) * 24;
      results.push({ ...item, sourceId: r.id, sourceName: r.name, score: base, rank: final });
    }
  }

  // 按综合分排序（相似度 + 源健康度）
  results.sort((a, b) => b.rank - a.rank);

  // 去重：同一归一化标题最多保留 4 个不同源；同一 URL 只留一个
  const titleCount = {};
  const seenUrl = new Set();
  const deduped = [];
  for (const r of results) {
    if (seenUrl.has(r.url)) continue;
    const key = normalizeTitle(r.title);
    if (!key) continue;
    titleCount[key] = (titleCount[key] || 0) + 1;
    if (titleCount[key] > 4) continue;
    seenUrl.add(r.url);
    deduped.push(r);
  }

  const v = { list: deduped.slice(0, 80), sources: succeeded, totalSources: ids.length };
  if (tryCache) cache.set(cacheKey, { v, t: Date.now() });
  res.json(v);
});

/** 详情：线路 + 剧集 */
app.get('/api/detail', async (req, res) => {
  const { id, url } = req.query;
  const src = sourceMap[id];
  if (!src || !url) return res.status(400).json({ error: '参数缺失' });
  try {
    const channels = await cached(`detail:${id}:${url}`, 10 * 60 * 1000, () => engine.detail(src, url));
    res.json({ channels });
  } catch (e) {
    res.json({ channels: [], error: String(e.message || e).slice(0, 120) });
  }
});

/** 播放：提取直链并逐个验证，返回真正可播的那个 */
app.get('/api/play', async (req, res) => {
  const { id, url } = req.query;
  const src = sourceMap[id];
  if (!src || !url) return res.status(400).json({ error: '参数缺失' });
  try {
    const result = await cached(`play:${id}:${url}`, 60 * 1000, () => engine.play(src, url));
    if (!result) return res.json({ error: '未找到可用播放链接' });

    const candidates = result.candidates || [result.url];
    // 并发验证前 4 个候选（m3u8 已排前）
    const checks = await Promise.all(candidates.slice(0, 4).map(async (u) => {
      const v = await engine.verifyUrl(u, result.headers);
      return { u, ...v };
    }));
    // 优先取验证通过且是 m3u8 的，其次验证通过的任意，最后退回第一个候选
    const okList = checks.filter(c => c.ok);
    const best = okList.find(c => /m3u8/i.test(c.u)) || okList[0] || checks[0];
    const finalUrl = best.u;
    reportHealth(id, best.ok === true);
    const proxyUrl = `/api/proxy?u=${encodeURIComponent(finalUrl)}&ref=${encodeURIComponent(result.headers.Referer || '')}`;
    res.json({
      ...result,
      url: finalUrl,
      type: /m3u8/i.test(finalUrl) ? 'hls' : 'mp4',
      proxyUrl,
      verified: best.ok === true,
      tried: candidates.length
    });
  } catch (e) {
    res.json({ error: String(e.message || e).slice(0, 120) });
  }
});

/** 视频代理：转发 m3u8 / ts / mp4，并改写 m3u8 内的分片地址为代理地址 */
app.get('/api/proxy', async (req, res) => {
  const { u, ref } = req.query;
  if (!u) return res.status(400).end();
  try {
    const resp = await axios.get(u, {
      responseType: 'arraybuffer',
      timeout: 20000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
        Referer: ref || new URL(u).origin + '/'
      },
      validateStatus: s => s < 500
    });
    const ct = resp.headers['content-type'] || 'application/octet-stream';
    let data = resp.data;

    // 改写 m3u8 内容：把相对分片地址变成走代理的绝对地址
    if (/m3u8/.test(ct) || /m3u8/i.test(u)) {
      let text = Buffer.from(data).toString('utf8');
      const base = u.substring(0, u.lastIndexOf('/') + 1);
      text = text.split('\n').map(line => {
        const trimmed = line.trim();
        if (trimmed.startsWith('#')) return line; // 保留标签（含 #EXT-X-KEY URI）
        if (!trimmed) return line;
        // 处理 #EXT-X-KEY 中的 URI
        let out = line;
        if (trimmed.startsWith('#')) {
          out = line.replace(/URI="([^"]+)"/g, (mm, uri) => {
            const full = /^https?:/.test(uri) ? uri : base + uri;
            return `URI="/api/proxy?u=${encodeURIComponent(full)}&ref=${encodeURIComponent(ref || '')}"`;
          });
          return out;
        }
        const full = /^https?:/.test(trimmed) ? trimmed : base + trimmed;
        return `/api/proxy?u=${encodeURIComponent(full)}&ref=${encodeURIComponent(ref || '')}`;
      }).join('\n');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.send(text);
    }

    res.setHeader('Content-Type', ct);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(data);
  } catch (e) {
    res.status(502).json({ error: String(e.message || e).slice(0, 120) });
  }
});

/** 健康检查 */
app.get('/', (req, res) => res.json({
  name: '次元动漫解析后端',
  status: 'ok',
  onlineSources: onlineSources.length,
  btSources: btSources.length
}));

app.listen(PORT, () => {
  console.log(`解析后端已启动: http://localhost:${PORT}`);
  console.log(`在线源: ${onlineSources.length} | BT源: ${btSources.length}`);
});
