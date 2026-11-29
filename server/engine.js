/* ============ Animeko web-selector 解析引擎（Node.js 复刻） ============ */
/**
 * 复刻 Animeko 客户端的 web-selector 数据源解析流程：
 *   搜索页 -> 番剧条目列表 -> 番剧详情(线路/剧集) -> 剧集播放页 -> m3u8/mp4 直链
 * 支持 subjectFormatId: a / indexed / json-path-indexed
 * 支持 channelFormatId: index-grouped / no-channel
 */
const axios = require('axios');
const cheerio = require('cheerio');
const { JSONPath } = require('jsonpath-plus');

// 通用请求头
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function httpGet(url, opts = {}) {
  return axios.get(url, {
    timeout: opts.timeout || 7000,
    responseType: opts.responseType || 'text',
    headers: {
      'User-Agent': opts.userAgent || UA,
      'Referer': opts.referer || new URL(url).origin + '/',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      ...(opts.headers || {})
    },
    maxRedirects: 5,
    validateStatus: s => s < 500
  });
}

/** 处理 {keyword} 占位符；searchUseOnlyFirstWord / searchRemoveSpecial */
function buildSearchUrl(tpl, keyword, sc) {
  let kw = keyword;
  if (sc.searchUseOnlyFirstWord) kw = kw.split(/\s+/)[0];
  if (sc.searchRemoveSpecial) kw = kw.replace(/[^\w\u4e00-\u9fa5]/g, '');
  return tpl.replace(/\{keyword\}/g, encodeURIComponent(kw));
}

/** 相对 URL 转绝对 */
function absUrl(href, base) {
  if (!href) return '';
  if (/^https?:\/\//i.test(href)) return href;
  if (/^\/\//.test(href)) return 'https:' + href;
  try { return new URL(href, base).href; } catch { return href; }
}

/** 从对象中按点路径取属性（兼容 selectLinks="a" 这种取 href） */
function attrOf($el, selector, fallbackAttr) {
  // selector 可能是 "a" 表示取子元素 a 的 href
  if (selector && selector !== '') {
    const child = $el.find(selector).first();
    if (child.length) {
      const href = child.attr('href') || child.attr('data-href') || child.attr('src');
      if (href) return href;
    }
  }
  return $el.attr('href') || $el.attr('data-href') || fallbackAttr || '';
}

/** 名称清洗：优先更短的名字 */
function preferShorter(names, enabled) {
  if (!names || !names.length) return '';
  const clean = names.map(n => (n || '').trim()).filter(Boolean);
  if (!clean.length) return '';
  if (!enabled) return clean[0];
  return clean.reduce((a, b) => b.length < a.length ? b : a);
}

/** ============ 搜索：提取番剧条目列表 ============ */
async function search(source, keyword) {
  const sc = source.arguments.searchConfig;
  const url = buildSearchUrl(sc.searchUrl, keyword, sc);
  const isJsonApi = sc.subjectFormatId === 'json-path-indexed' || /\/api\//.test(url);
  const resp = await httpGet(url, { responseType: isJsonApi ? 'json' : 'text' });
  let body = resp.data;
  const base = sc.rawBaseUrl || new URL(url).origin;

  const results = [];

  // ---- JSONPath 格式 ----
  if (sc.subjectFormatId === 'json-path-indexed' || (typeof body === 'object' && sc.subjectFormatId === 'json-path-indexed')) {
    const sf = sc.selectorSubjectFormatJsonPathIndexed || {};
    let links = [], names = [];
    try { links = JSONPath({ path: sf.selectLinks, json: body, wrap: true }) || []; } catch {}
    try { names = JSONPath({ path: sf.selectNames, json: body, wrap: true }) || []; } catch {}
    const n = Math.max(links.length, names.length);
    for (let i = 0; i < n; i++) {
      let link = links[i] || '';
      // slug 类型需要拼 rawBaseUrl
      if (link && !/^https?:\/\//.test(link)) link = absUrl(link, base + '/');
      results.push({
        title: preferShorter([names[i]], sf.preferShorterName) || String(link).split('/').pop(),
        url: link
      });
    }
    return results.filter(r => r.url && r.title);
  }

  // ---- HTML 格式（a / indexed）----
  const $ = cheerio.load(typeof body === 'string' ? body : '');
  if (sc.subjectFormatId === 'a') {
    const sf = sc.selectorSubjectFormatA || {};
    $(sf.selectLists || 'a').each((_, el) => {
      const href = $(el).attr('href') || $(el).find('a').first().attr('href');
      const name = $(el).text() || $(el).attr('title');
      if (href) results.push({ title: (name || '').trim(), url: absUrl(href, new URL(url).origin) });
    });
  } else if (sc.subjectFormatId === 'indexed') {
    const sf = sc.selectorSubjectFormatIndexed || {};
    const nameEls = $(sf.selectNames || '');
    const linkEls = $(sf.selectLinks || '');
    const n = Math.max(nameEls.length, linkEls.length);
    for (let i = 0; i < n; i++) {
      const name = $(nameEls[i]).text();
      let href = $(linkEls[i]).attr('href') || $(linkEls[i]).attr('data-href');
      results.push({ title: (name || '').trim(), url: absUrl(href, new URL(url).origin) });
    }
  }

  // 去重 + 优先更短名称
  const seen = new Set();
  return results.filter(r => {
    if (!r.url || seen.has(r.url)) return false;
    seen.add(r.url); return true;
  }).slice(0, 40);
}

/** ============ 详情：提取线路与剧集 ============ */
async function detail(source, subjectUrl) {
  const sc = source.arguments.searchConfig;
  const resp = await httpGet(subjectUrl, {});
  const $ = cheerio.load(resp.data);
  const base = new URL(subjectUrl).origin;
  const channels = [];

  if (sc.channelFormatId === 'no-channel') {
    const cf = sc.selectorChannelFormatNoChannel || {};
    const eps = $(cf.selectEpisodes || '');
    const list = [];
    eps.each((_, el) => {
      let href = $(el).attr('href') || $(el).attr('data-href');
      if (!href && cf.selectEpisodeLinks) href = $(el).find(cf.selectEpisodeLinks).first().attr('href');
      const name = ($(el).text() || $(el).attr('title') || '').trim();
      if (href) list.push({ title: name, url: absUrl(href, base) });
    });
    channels.push({ name: '默认', episodes: list });
  } else {
    // index-grouped
    const cf = sc.selectorChannelFormatFlattened || {};
    const channelEls = $(cf.selectChannelNames || '');
    const listEls = $(cf.selectEpisodeLists || '');
    const chCount = Math.max(channelEls.length, 1);

    for (let i = 0; i < chCount; i++) {
      const chNameRaw = channelEls.length ? $(channelEls[i]).text().trim() : '默认';
      let chName = chNameRaw;
      if (cf.matchChannelName) {
        try { const m = chNameRaw.match(new RegExp(cf.matchChannelName)); if (m?.groups?.ch) chName = m.groups.ch.trim(); } catch {}
      }
      const container = listEls[i] || listEls[0];
      const list = [];
      if (container) {
        $(container).find(cf.selectEpisodesFromList || 'a').each((_, el) => {
          let href = $(el).attr('href') || $(el).attr('data-href');
          if (!href && cf.selectEpisodeLinksFromList) href = $(el).find(cf.selectEpisodeLinksFromList).first().attr('href');
          const name = ($(el).text() || $(el).attr('title') || '').trim();
          if (href) list.push({ title: name, url: absUrl(href, base) });
        });
      }
      channels.push({ name: chName || '线路' + (i + 1), episodes: list });
    }
  }

  // 剧集排序（按集数）
  const epRe = /第\s*(\d+)\s*[话集]|EP?\s*(\d+)|(\d+)/i;
  channels.forEach(ch => {
    ch.episodes.sort((a, b) => {
      const ma = a.title.match(epRe), mb = b.title.match(epRe);
      const na = ma ? +(ma[1] || ma[2] || ma[3]) : 999;
      const nb = mb ? +(mb[1] || mb[2] || mb[3]) : 999;
      return na - nb;
    });
  });

  return channels.filter(c => c.episodes.length);
}

/** ============ 提取视频直链 ============ */
function extractVideoUrl(html, mv, pageUrl) {
  const pattern = mv.matchVideoUrl || '';
  const results = [];

  // maccms 等站点常把 URL 转义成 https:\/\/xxx ，先反转义
  const decoded = html
    .replace(/\\\//g, '/')       // \/ -> /
    .replace(/&amp;/g, '&')
    .replace(/\\u002F/gi, '/')
    .replace(/\\"/g, '"');

  // 1) 先从 HTML 中抓出所有候选 URL（宽松匹配）
  const candidates = new Set();
  const urlRe = /https?:\/\/[^\s"'<>\\)，、"']+/g;
  for (const src of [html, decoded]) {
    let m;
    while ((m = urlRe.exec(src)) !== null) {
      let u = m[0].replace(/\\\//g, '/').replace(/&amp;/g, '&');
      // 去掉尾部标点
      u = u.replace(/[,，。;；]+$/, '');
      candidates.add(u);
      if (candidates.size > 200) break;
    }
  }

  // 2) 用源的 matchVideoUrl 关键词规则筛选候选（放宽特征，覆盖更多站点）
  const kw = /m3u8|\.mp4|\.mkv|\.flv|\.webm|akamaized|bilivideo|bvtos|byteimg|mcloud|cloudflarestorage|tos-cn|playurl|vod_play|video\//i;
  const badKw = /\.(png|jpe?g|gif|webp|svg|css|js|woff2?|ttf|ico|html?|php)(\?|$)/i;
  for (const u of candidates) {
    if (badKw.test(u) && !/m3u8|\.mp4/i.test(u)) continue;
    if (/\/logo|\/icon|\/avatar|\/banner|placeholder|noimage/i.test(u)) continue;
    if (kw.test(u)) results.push(u);
  }

  // 3) 若候选没匹配到，尝试用源提供的正则直接匹配（原逻辑兜底）
  if (!results.length && pattern) {
    for (const src of [html, decoded]) {
      try {
        const re = new RegExp(pattern, 'g');
        let m;
        while ((m = re.exec(src)) !== null) {
          let url = (m.groups?.v || m[0]).replace(/&amp;/g, '&').replace(/\\\//g, '/').trim();
          if (/^\/\//.test(url)) url = 'https:' + url;
          if (/^https?:\/\//.test(url) && !results.includes(url)) results.push(url);
        }
      } catch (e) {}
    }
  }

  // 去重，m3u8 优先
  const uniq = [...new Set(results)];
  uniq.sort((a, b) => (/m3u8/i.test(b) ? 1 : 0) - (/m3u8/i.test(a) ? 1 : 0));
  return uniq;
}

async function play(source, episodeUrl) {
  const sc = source.arguments.searchConfig;
  const mv = sc.matchVideo || {};
  let currentUrl = episodeUrl;
  const visited = new Set();
  const allCandidates = [];

  // 最多递归 4 层（处理嵌套播放页）
  for (let depth = 0; depth < 4; depth++) {
    if (visited.has(currentUrl)) break;
    visited.add(currentUrl);

    const resp = await httpGet(currentUrl, {
      referer: new URL(currentUrl).origin + '/',
      ...(mv.addHeadersToVideo ? { userAgent: mv.addHeadersToVideo.userAgent } : {})
    });
    const html = typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data);

    const urls = extractVideoUrl(html, mv, currentUrl);
    for (const u of urls) if (!allCandidates.includes(u)) allCandidates.push(u);

    // 未找到直链，尝试嵌套 URL（iframe / 播放页跳转）
    if (mv.enableNestedUrl && mv.matchNestedUrl) {
      let nested = '';
      try {
        const re = new RegExp(mv.matchNestedUrl, 'g');
        let m;
        while ((m = re.exec(html)) !== null) {
          const cand = m.groups?.url || m.groups?.v || m[0];
          if (cand && !visited.has(cand)) { nested = cand; break; }
        }
      } catch {}
      if (nested) {
        currentUrl = absUrl(nested.replace(/&amp;/g, '&'), currentUrl);
        continue;
      }
      // 再尝试 iframe src
      const $ = cheerio.load(html);
      const iframe = $('iframe').first().attr('src');
      if (iframe && !visited.has(iframe)) {
        currentUrl = absUrl(iframe, currentUrl);
        continue;
      }
    }
    break;
  }

  if (!allCandidates.length) return null;
  // m3u8 优先，返回全部候选供逐个验证
  allCandidates.sort((a, b) => (/m3u8/i.test(b) ? 1 : 0) - (/m3u8/i.test(a) ? 1 : 0));
  return {
    candidates: allCandidates.slice(0, 6),
    url: allCandidates[0],
    type: /m3u8/i.test(allCandidates[0]) ? 'hls' : 'mp4',
    headers: {
      Referer: mv.addHeadersToVideo?.referer || new URL(episodeUrl).origin + '/',
      'User-Agent': mv.addHeadersToVideo?.userAgent || UA
    },
    cookies: mv.cookies || ''
  };
}

/** 验证直链是否真的可访问（防止拿到失效/伪链接导致播放失败） */
async function verifyUrl(url, headers = {}) {
  try {
    const resp = await axios.get(url, {
      timeout: 8000,
      responseType: 'text',
      maxRedirects: 4,
      headers: {
        'User-Agent': headers['User-Agent'] || UA,
        Referer: headers.Referer || new URL(url).origin + '/',
        Range: 'bytes=0-512'
      },
      validateStatus: s => s >= 200 && s < 500,
      transformResponse: [d => d] // 保留原始文本，避免自动 JSON 解析
    });
    const ct = String(resp.headers['content-type'] || '').toLowerCase();
    const body = typeof resp.data === 'string' ? resp.data.slice(0, 200) : '';
    const ok = resp.status < 400 && (
      /m3u8|mpegurl|video|mp4|octet-stream|text\/plain/i.test(ct) ||
      /#EXTM3U/i.test(body) ||
      /m3u8|\.ts(\?|$)/i.test(url)
    );
    return { ok, status: resp.status, ct };
  } catch (e) {
    return { ok: false, status: e.response?.status || 0, ct: '' };
  }
}

module.exports = { search, detail, play, httpGet, verifyUrl };
