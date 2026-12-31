// Spotify 自写插件脚本：歌词翻译（双语 alternatives）+ 无歌词外部注入
// 翻译：微软 Edge 免费接口（免 Key，已验证）；外部歌词：网易云（含翻译）→ LRCLIB
// 协议结构（公开格式）：ColorLyricsResponse{1:lyrics,2:colors}
//   LyricsResponse{1:syncType,2:lines[],3:provider,5:providerDisplayName,9:alternatives[],10:language}
//   LyricsLine{1:startTimeMs,2:words}  Alternative{1:language,2:lines[]}

const trackId = ($request.url.match(/color-lyrics\/v2\/track\/(\w+)/) || [])[1] || '';
const status = ($response && ($response.status || $response.statusCode)) || 200;

// ---------- protobuf 基础 ----------
function readVarint(b, i) {
  let r = 0, s = 0;
  while (i < b.length) { const x = b[i++]; r += (x & 0x7f) * Math.pow(2, s); if (!(x & 0x80)) break; s += 7; }
  return [r, i];
}
function writeVarint(n) {
  const out = [];
  if (n < 0) { // int32 负数按 64 位补码 10 字节
    let v = BigInt(n) & ((1n << 64n) - 1n);
    for (let i = 0; i < 10; i++) { out.push(Number(v & 0x7fn) | (i < 9 ? 0x80 : 0)); v >>= 7n; }
    return out;
  }
  while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  out.push(n); return out;
}
function parseFields(b) {
  const fields = []; let i = 0;
  while (i < b.length) {
    const start = i; let tag; [tag, i] = readVarint(b, i);
    const no = Math.floor(tag / 8), wt = tag % 8;
    if (wt === 0) { let v; [v, i] = readVarint(b, i); fields.push({ no, wt, v, raw: b.slice(start, i) }); }
    else if (wt === 2) { let len; [len, i] = readVarint(b, i); const data = b.slice(i, i + len); i += len; fields.push({ no, wt, data, raw: b.slice(start, i) }); }
    else if (wt === 5) { fields.push({ no, wt, raw: b.slice(start, i + 4) }); i += 4; }
    else if (wt === 1) { fields.push({ no, wt, raw: b.slice(start, i + 8) }); i += 8; }
    else throw new Error('bad wire type ' + wt);
  }
  return fields;
}
const enc = s => { const u = unescape(encodeURIComponent(s)); const a = []; for (let i = 0; i < u.length; i++) a.push(u.charCodeAt(i)); return a; };
const dec = b => { let u = ''; for (let i = 0; i < b.length; i++) u += String.fromCharCode(b[i]); try { return decodeURIComponent(escape(u)); } catch (e) { return u; } };
function fieldBytes(no, data) { return [...writeVarint(no * 8 + 2), ...writeVarint(data.length), ...data]; }
function fieldVarint(no, v) { return [...writeVarint(no * 8), ...writeVarint(v)]; }
function fieldString(no, s) { return fieldBytes(no, enc(s)); }

// ---------- 翻译（Edge，失败重试一次） ----------
function translate(texts, cb) {
  const chunks = []; let cur = [], len = 0;
  texts.forEach(t => { if (cur.length >= 40 || (len + t.length > 4000 && cur.length)) { chunks.push(cur); cur = []; len = 0; } cur.push(t); len += t.length; });
  if (cur.length) chunks.push(cur);
  const results = new Array(chunks.length).fill(null);
  let next = 0, running = 0, doneFlag = false;
  const finish = () => {
    if (doneFlag) return; doneFlag = true;
    const flat = [];
    let ok = true;
    chunks.forEach((c, ci) => {
      if (!results[ci]) ok = false;
      c.forEach((orig, i) => {
        const item = results[ci] && results[ci][i];
        flat.push((item && item.translations && item.translations[0] && item.translations[0].text) || orig);
      });
    });
    cb(flat, ok);
  };
  const launch = () => {
    while (running < 4 && next < chunks.length) {
      const ci = next++; running++;
      const attempt = retry => $httpClient.post({
        url: 'https://edge.microsoft.com/translate/translatetext?to=zh-Hans',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(chunks[ci])
      }, (err, resp, data) => {
        let ok = false;
        if (!err && data) { try { results[ci] = JSON.parse(data); ok = Array.isArray(results[ci]); } catch (e) {} }
        if (!ok && retry) return attempt(false);
        running--; if (next >= chunks.length && running === 0) finish(); else launch();
      });
      attempt(true);
    }
  };
  if (!chunks.length) return cb([], true);
  launch();
}

// ---------- 构造双语响应 ----------
function buildResponse(lines, translated, providerName) {
  // lines: [{t:ms, w:words}]
  let lyrics = [];
  lyrics.push(...fieldVarint(1, lines.some(l => l.t > 0) ? 1 : 0));
  lines.forEach((l, i) => {
    let line = [...fieldVarint(1, l.t)];
    const tr = translated && translated[i];
    const w = (tr && tr !== l.w) ? (l.w + '\n' + tr) : l.w;
    if (w) line.push(...fieldString(2, w));
    lyrics.push(...fieldBytes(2, line));
  });
  lyrics.push(...fieldString(3, 'external'));
  lyrics.push(...fieldString(5, providerName || '外部歌词'));
  if (translated && translated.some((t, i) => t && t !== lines[i].w)) {
    let alt = [...fieldString(1, 'zh-Hans')];
    translated.forEach(t => alt.push(...fieldString(2, t || '')));
    lyrics.push(...fieldBytes(9, alt));
  }
  lyrics.push(...fieldString(10, 'en'));
  const colors = [...fieldVarint(1, -16777216), ...fieldVarint(2, -1), ...fieldVarint(3, -1)];
  return new Uint8Array([...fieldBytes(1, lyrics), ...fieldBytes(2, colors)]);
}

function parseLrc(lrc) {
  const out = [];
  (lrc || '').split('\n').forEach(line => {
    const m = line.match(/\[(\d+):(\d+)(?:[.:](\d+))?\](.*)/);
    if (!m) return;
    const ms = (+m[1]) * 60000 + (+m[2]) * 1000 + (m[3] ? +((m[3] + '00').slice(0, 3)) : 0);
    out.push({ t: ms, w: m[4].trim() });
  });
  return out.sort((a, b) => a.t - b.t);
}

// ---------- 外部歌词 ----------
function fetchExternal(name, artist, durationMs, cb) {
  const q = encodeURIComponent(name + ' ' + artist);
  // 网易云：搜索 + 歌词（常带 tlyric 翻译）
  $httpClient.get({
    url: 'https://music.163.com/api/search/get?s=' + q + '&type=1&limit=5',
    headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com' }
  }, (err, resp, data) => {
    let song = null;
    try {
      const songs = JSON.parse(data).result.songs || [];
      song = songs.find(s => Math.abs((s.duration || 0) - durationMs) < 8000) || songs[0];
    } catch (e) {}
    if (!song) return fetchLrclib(name, artist, durationMs, cb);
    $httpClient.get({
      url: 'https://music.163.com/api/song/lyric?id=' + song.id + '&lv=1&kv=1&tv=-1',
      headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com' }
    }, (e2, r2, d2) => {
      try {
        const j = JSON.parse(d2);
        const lines = parseLrc(j.lrc && j.lrc.lyric);
        if (!lines.length) return fetchLrclib(name, artist, durationMs, cb);
        const tlines = parseLrc(j.tlyric && j.tlyric.lyric);
        if (tlines.length) {
          const map = {}; tlines.forEach(l => map[l.t] = l.w);
          return cb(lines, lines.map(l => map[l.t] || ''), '网易云音乐');
        }
        return translate(lines.map(l => l.w), tr => cb(lines, tr, '网易云音乐'));
      } catch (e) { fetchLrclib(name, artist, durationMs, cb); }
    });
  });
}
function fetchLrclib(name, artist, durationMs, cb) {
  $httpClient.get({
    url: 'https://lrclib.net/api/search?track_name=' + encodeURIComponent(name) + '&artist_name=' + encodeURIComponent(artist),
    headers: { 'User-Agent': 'SpotifyOwn Loon plugin' }
  }, (err, resp, data) => {
    try {
      const arr = JSON.parse(data) || [];
      const hit = arr.filter(x => x.syncedLyrics).sort((a, b) =>
        Math.abs(a.duration * 1000 - durationMs) - Math.abs(b.duration * 1000 - durationMs))[0]
        || arr.find(x => x.plainLyrics);
      if (!hit) return cb(null);
      const lines = hit.syncedLyrics ? parseLrc(hit.syncedLyrics)
        : hit.plainLyrics.split('\n').map(w => ({ t: 0, w: w.trim() }));
      if (!lines.length) return cb(null);
      translate(lines.map(l => l.w), tr => cb(lines, tr, 'LRCLIB'));
    } catch (e) { cb(null); }
  });
}

// ---------- 主流程 ----------
function handleNoLyrics() {
  const headers = {};
  Object.keys($request.headers || {}).forEach(k => {
    if (!/^(host|content-length|accept-encoding)$/i.test(k)) headers[k] = $request.headers[k];
  });
  headers.Accept = 'application/json';
  $httpClient.get({ url: 'https://api.spotify.com/v1/tracks?ids=' + trackId, headers }, (err, resp, data) => {
    let name = '', artist = '', dur = 0;
    try {
      const t = JSON.parse(data).tracks[0];
      name = t.name; artist = (t.artists || []).map(a => a.name).join(' '); dur = t.duration_ms || 0;
    } catch (e) {}
    if (!name) return $done({});
    fetchExternal(name, artist, dur, (lines, translated, provider) => {
      if (!lines) return $done({});
      $done({
        response: {
          status: 200,
          headers: { 'Content-Type': 'application/vnd.google.protobuf' },
          body: buildResponse(lines, translated, provider)
        }
      });
    });
  });
}

try {
  const body = $response.body;
  const bytes = body instanceof Uint8Array ? body : new Uint8Array(body || []);
  if (status !== 200 || !bytes.length) { handleNoLyrics(); }
  else {
    const top = parseFields(bytes);
    const lyricsField = top.find(f => f.no === 1 && f.wt === 2);
    if (!lyricsField) { handleNoLyrics(); }
    else {
      const lf = parseFields(lyricsField.data);
      const lineFields = lf.filter(f => f.no === 2 && f.wt === 2);
      const words = lineFields.map(f => {
        const w = parseFields(f.data).find(x => x.no === 2 && x.wt === 2);
        return w ? dec(w.data) : '';
      });
      const hasAlt = lf.some(f => f.no === 9);
      const cjk = words.join('').match(/[\u4e00-\u9fff]/g) || [];
      if (!words.some(w => w.trim()) || hasAlt || cjk.length > words.join('').length / 3) { $done({}); }
      else {
        const cacheKey = 'spotify-own-' + trackId;
        const cached = typeof $persistentStore !== 'undefined' && $persistentStore.read(cacheKey);
        const inject = (translated, ok) => {
          // 翻译失败时原文会被当中文注入并缓存，这首歌以后永远没中文；失败就原样放行、不缓存
          if (!ok || !translated.some((t, i) => t && t !== words[i])) return $done({});
          let alt = [...fieldString(1, 'zh-Hans')];
          translated.forEach(t => alt.push(...fieldString(2, t || '')));
          const newLyrics = [];
          let li = 0;
          lf.forEach(f => {
            if (f.no === 9) return;
            if (f.no === 2 && f.wt === 2) {
              const parts = parseFields(f.data);
              const wField = parts.find(x => x.no === 2 && x.wt === 2);
              const orig = wField ? dec(wField.data) : '';
              const tr = translated[li++];
              if (tr && tr !== orig && orig.indexOf(tr) < 0) {
                const nl = [];
                parts.forEach(x => nl.push(...(x === wField ? fieldString(2, orig + '\n' + tr) : x.raw)));
                if (!wField) nl.push(...fieldString(2, tr));
                newLyrics.push(...fieldBytes(2, nl));
                return;
              }
            }
            newLyrics.push(...f.raw);
          });
          newLyrics.push(...fieldBytes(9, alt));
          const out = [];
          top.forEach(f => out.push(...(f === lyricsField ? fieldBytes(1, newLyrics) : f.raw)));
          $done({ body: new Uint8Array(out) });
        };
        let cachedTr = null;
        if (cached) { try { const c = JSON.parse(cached); if (c.some((t, i) => t && t !== words[i])) cachedTr = c; } catch (e) {} }
        if (cachedTr) inject(cachedTr, true);
        else translate(words, (tr, ok) => {
          if (ok) { try { $persistentStore.write(JSON.stringify(tr), cacheKey); } catch (e) {} }
          inject(tr, ok);
        });
      }
    }
  }
} catch (e) {
  console.log('SpotifyOwn error: ' + e.message);
  $done({});
}
