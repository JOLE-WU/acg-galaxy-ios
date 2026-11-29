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

/** 搜索 */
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

/** 播放：提取直链 */
app.get('/api/play', async (req, res) => {
  const { id, url } = req.query;
  const src = sourceMap[id];
  if (!src || !url) return res.status(400).json({ error: '参数缺失' });
  try {
    const result = await engine.play(src, url);
    if (!result) return res.json({ error: '未找到可用播放链接' });
    // 把直链包装成走本地代理，规避 CORS 和 Referer 限制
    const proxyUrl = `/api/proxy?u=${encodeURIComponent(result.url)}&ref=${encodeURIComponent(result.headers.Referer || '')}`;
    res.json({ ...result, proxyUrl });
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
