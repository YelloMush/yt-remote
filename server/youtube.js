// Reads video lists out of YouTube's normal web pages (no API key).
const YT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cookie': 'SOCS=CAI; CONSENT=YES+1',
};

function extractVideoId(text) {
  const m = text.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : null;
}

async function fetchInitialData(url) {
  const res = await fetch(url, { headers: YT_HEADERS });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const html = await res.text();
  const m = html.match(/var ytInitialData\s*=\s*(\{.*?\});\s*<\/script>/s);
  if (!m) throw new Error('ytInitialData not found');
  return JSON.parse(m[1]);
}

function textOf(t) {
  if (!t) return '';
  if (typeof t === 'string') return t;
  if (t.simpleText) return t.simpleText;
  if (t.runs) return t.runs.map((r) => r.text).join('');
  if (t.content) return t.content;
  return '';
}

function collectVideos(data, limit) {
  const out = [];
  const seen = new Set();
  const add = (v) => {
    if (!v.videoId || seen.has(v.videoId) || out.length >= limit) return;
    seen.add(v.videoId);
    v.thumb = `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`;
    out.push(v);
  };
  (function walk(node) {
    if (!node || typeof node !== 'object' || out.length >= limit) return;
    if (Array.isArray(node)) { for (const n of node) walk(n); return; }
    const r = node.videoRenderer || node.compactVideoRenderer;
    if (r && r.videoId) {
      add({
        videoId: r.videoId,
        title: textOf(r.title),
        channel: textOf(r.ownerText || r.longBylineText || r.shortBylineText),
        length: textOf(r.lengthText) || 'LIVE',
        views: textOf(r.shortViewCountText || r.viewCountText),
      });
      return;
    }
    const l = node.lockupViewModel;
    if (l && l.contentId && (l.contentType || '').includes('VIDEO')) {
      const meta = l.metadata && l.metadata.lockupMetadataViewModel;
      const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
      const parts = rows.flatMap((row) => (row.metadataParts || []).map((p) => textOf(p.text)));
      let length = '';
      (function findBadge(n) {
        if (!n || typeof n !== 'object' || length) return;
        if (n.thumbnailBadgeViewModel) { length = n.thumbnailBadgeViewModel.text || ''; return; }
        for (const k in n) findBadge(n[k]);
      })(l.contentImage);
      add({ videoId: l.contentId, title: textOf(meta?.title), channel: parts[0] || '', length, views: parts[1] || '' });
      return;
    }
    for (const k in node) walk(node[k]);
  })(data);
  return out;
}

async function ytSearch(q) {
  // sp=EgIQAQ%3D%3D -> filter: videos only
  const data = await fetchInitialData('https://www.youtube.com/results?sp=EgIQAQ%253D%253D&search_query=' + encodeURIComponent(q));
  return collectVideos(data.contents || data, 20);
}

function relatedVideos(data, videoId) {
  const secondary = data?.contents?.twoColumnWatchNextResults?.secondaryResults || data;
  return collectVideos(secondary, 21).filter((v) => v.videoId !== videoId).slice(0, 20);
}

const ytRelated = async (videoId) =>
  relatedVideos(await fetchInitialData('https://www.youtube.com/watch?v=' + videoId), videoId);

module.exports = { extractVideoId, collectVideos, relatedVideos, ytSearch, ytRelated };
