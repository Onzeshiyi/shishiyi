// Spotify 自写插件脚本：歌词翻译（双语 alternatives）+ 无歌词外部注入
// 翻译：微软 Edge 免费接口（免 Key，已验证）；外部歌词：网易云（含翻译）/酷狗/LRCLIB 竞速 → QQ音乐最后兜底；全失败放宽时长差至 5 秒重查一轮
// 协议结构（公开格式）：ColorLyricsResponse{1:lyrics,2:colors}
//   LyricsResponse{1:syncType,2:lines[],3:provider,5:providerDisplayName,9:alternatives[],10:language,17:previewLines[]}
//   previewLines 字段号 17：2026-12-31 抓包 381 自带歌词响应实证，前 5 行同 LyricsLine 结构，
//   客户端据此渲染下方歌词预览卡；不写只有标题上方单行、没有卡片。
//   LyricsLine{1:startTimeMs,2:words}  Alternative{1:language,2:lines[]}

const trackId = ($request.url.match(/color-lyrics\/v2\/track\/(\w+)/) || [])[1] || '';
const status = (typeof $response !== 'undefined' && $response && ($response.status || $response.statusCode)) || 200;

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
// 制作信息行判定（preview 跳过，正文保留）：shi 2026-12-31 截图预览全是制作信息，
// 旧过滤只认「词/曲/编曲…:」开头，漏了制作人/词曲/OP/SP/版权/英文 credits 等格式。
function isCreditLine(w, idx) {
  const s = (w || '').trim().replace(/[【】\[\]()（）]/g, '').trim();
  if (!s) return true;
  if (/^(©|℗|\(c\)|\(p\))/i.test(s)) return true;
  if (/版权|未经许可|不得翻唱|歌词来自|本歌词|来源[:：]|出品|发行|制作公司|唱片公司/.test(s)) return true;
  if (/^(OP|SP|CP)\b/i.test(s)) return true;
  const kw = '作词|作曲|词曲|词|曲|编曲|制作人|制作|监制|统筹|策划|推广|演唱|歌手|原唱|翻唱|混音|录音|母带|吉他|贝斯|鼓|键盘|和声|配唱|弦乐|管乐|音乐总监|出品人|发行人|艺人|词作者|曲作者';
  if (new RegExp('^(' + kw + ')\\s*[:：/／]').test(s)) return true;
  if (new RegExp('^(' + kw + ')\\s+\\S').test(s) && s.length <= 30) return true;
  if (/^(制作人|制作|编曲|作词|作曲|词曲|监制|混音|母带|统筹|策划)/.test(s) && s.length <= 16) return true;
  // 「标签：人名」形态且标签含制作类关键词（标签限长，避免误伤正文冒号句）
  const m = s.match(/^([^:：]{1,12})[:：]\s*\S/);
  if (m && new RegExp(kw).test(m[1])) return true;
  if (/^(lyrics?|music|words?|written|composed|arranged|produced|producer|composer|arranger|vocal|singers?|artist|mixing|mastering|recorded|copyright)\b[^:：]{0,20}[:：]/i.test(s)) return true;
  if (/\b(lyrics|music|written|composed|arranged|produced)\s+by\b/i.test(s)) return true;
  // 开头「歌名 - 歌手」署名行（各种横线），只在前几行判定防误伤正文
  if ((idx === undefined || idx < 15) && /\s[-–—]\s/.test(s) && s.length <= 40) return true;
  return false;
}
// colors{1:background,2:text,3:highlight}：原生实证 text=黑、highlight=白，
// 当前句靠 highlight 与普通行拉开。旧改色把 text 也设成白（暗背景保对比），
// text==highlight 全白，当前句高亮看不见（抓包411 原生200改后对比实证）。
// 普通行用与背景同色系的暗淡色，当前句用纯亮/纯暗，形成高亮滚动。
function lyricTextColors(r, g, b) {
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const mix = (c, target, k) => Math.round(c + (target - c) * k);
  if (lum < 140) {
    const fr = mix(r, 255, 0.45), fg2 = mix(g, 255, 0.45), fb = mix(b, 255, 0.45);
    return [(0xff000000 | (fr << 16) | (fg2 << 8) | fb) | 0, -1];
  }
  const fr = mix(r, 0, 0.45), fg2 = mix(g, 0, 0.45), fb = mix(b, 0, 0.45);
  return [(0xff000000 | (fr << 16) | (fg2 << 8) | fb) | 0, -16777216];
}
function buildResponse(lines, translated, providerName, coverColor, officialColor) {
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
  // 证据 2026-12-31：《說書人》previewLines 已发出(字段17x5)但无卡片；与原生响应差异：
  // provider=external/无字段4、preview 前几行是署名行。客户端疑按已知 provider 决定渲染预览卡，
  // 故对齐原生形态 MusixMatch+字段4，署名保留在 lines、preview 从正文起。
  lyrics.push(...fieldString(3, 'MusixMatch'));
  let h=0; for(let i=0;i<trackId.length;i++) h=(h*31+trackId.charCodeAt(i))%9000000; lyrics.push(...fieldString(4, String(1000000+h)));
  lyrics.push(...fieldString(5, 'Musixmatch'));
  // 翻译默认打开：中文已逐行拼在原文下（正文+preview），不再写 alternatives。
  // alternatives/translationLanguages 会让客户端出翻译按钮+语言弹窗，
  // 且菜单无简体中文、默认关闭（shi 2026-12-31 Kiss Me 截图），去掉即无弹窗。
  const allText = lines.map(l => l.w).join('');
  const cjkCount = (allText.match(/[\u4e00-\u9fff]/g) || []).length;
  lyrics.push(...fieldString(10, cjkCount > allText.length / 3 ? 'zh-Hans' : 'en'));
  // 自带响应另有 8=1、14=1（抓包实证），一并写上与原生形态对齐
  lyrics.push(...fieldVarint(8, 1));
  lyrics.push(...fieldVarint(14, 1));
  // preview 跳过全部制作信息行，写全部正文行：原生 previewLines 只有前 5 行
  // （抓包413 三首原生实证），卡片滚完 5 行就静态不动（shi 無賴 1:20 截图）。
  // 写全量带时间戳，卡片才能随播放进度滚动到当前句。
  const previewIdx = [];
  lines.forEach((l, i) => { if (l.w && l.w.trim() && !isCreditLine(l.w, i)) previewIdx.push(i); });
  if (!previewIdx.length) lines.forEach((l, i) => { if (l.w && l.w.trim()) previewIdx.push(i); });
  previewIdx.forEach(i => {
    const l = lines[i];
    const tr = translated && translated[i];
    const w = (tr && tr !== l.w) ? (l.w + '\n' + tr) : l.w;
    lyrics.push(...fieldBytes(17, [...fieldVarint(1, l.t), ...fieldString(2, w)]));
  });
  // 背景色按专辑封面主色（shi 2026-12-31：卡片蓝灰与播放页酒红不搭）。
  // coverColor=[r,g,b] 封面饱和主色。旧版提饱和 1.35 倍把红色推满 255、
  // 绿蓝压到 0，卡片成纯亮红，与播放页暗酒红差太远（西海情歌截图实证）。
  // 改 HSL 限幅：饱和度上限 0.45 降饱和、明度压到 0.28–0.38 暗调，
  // 贴近播放页主题背景又保留色相；缓存里存的是原始主色，改变换即对旧歌生效。
  // 无封面色时用中性深灰，不再用旧蓝灰（0xff60769c，与酒红等主题明显不搭）
  let bg = (0xff3a3a3a) | 0, [fg, hi] = lyricTextColors(0x3a, 0x3a, 0x3a);
  if (officialColor && officialColor.length === 3) {
    // 官方 VisualIdentityTrait 配色（ext-meta kind179）backgroundBase：
    // 与播放页背景同源同色系，严格按歌曲背景色直接用，不做任何变换。
    const [r, g, b] = officialColor.map(v => Math.max(0, Math.min(255, Math.round(v))));
    bg = (0xff000000 | (r << 16) | (g << 8) | b) | 0;
    [fg, hi] = lyricTextColors(r, g, b);
  } else if (coverColor && coverColor.length === 3) {
    let [r, g, b] = coverColor.map(v => Math.max(0, Math.min(255, v)) / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    let l = (mx + mn) / 2;
    let s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    s = Math.min(s, 0.45);
    l = Math.max(0.28, Math.min(0.38, l));
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
    const m = l - c / 2;
    let rgb;
    if (h < 60) rgb = [c, x, 0];
    else if (h < 120) rgb = [x, c, 0];
    else if (h < 180) rgb = [0, c, x];
    else if (h < 240) rgb = [0, x, c];
    else if (h < 300) rgb = [x, 0, c];
    else rgb = [c, 0, x];
    r = Math.round((rgb[0] + m) * 255);
    g = Math.round((rgb[1] + m) * 255);
    b = Math.round((rgb[2] + m) * 255);
    bg = (0xff000000 | (r << 16) | (g << 8) | b) | 0;
    [fg, hi] = lyricTextColors(r, g, b);
  }
  const colors = [...fieldVarint(1, bg), ...fieldVarint(2, fg), ...fieldVarint(3, hi)];
  return new Uint8Array([...fieldBytes(1, lyrics), ...fieldBytes(2, colors)]);
}


// 原生歌词 colors 改写：服务端下发的卡片背景常是亮粉/亮橙，与播放页暗背景
// 完全不搭（shi 2026-12-31 18:53 截图：外面的世界亮粉、黄昏亮橙）。
// 严格用官方 VisualIdentityTrait backgroundBase（与播放页背景同源）替换
// colors.background，文字色按背景亮度重算保对比；官方色未缓存时把原生
// 背景 HSL 限幅压暗降饱和兜底，绝不原样放行亮色。
function mutedRgb(r, g, b) {
  let [rr, gg, bb] = [r, g, b].map(v => Math.max(0, Math.min(255, v)) / 255);
  const mx = Math.max(rr, gg, bb), mn = Math.min(rr, gg, bb), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === rr) h = ((gg - bb) / d) % 6;
    else if (mx === gg) h = (bb - rr) / d + 2;
    else h = (rr - gg) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  let l = (mx + mn) / 2;
  let sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  sat = Math.min(sat, 0.45);
  l = Math.max(0.28, Math.min(0.38, l));
  const c = (1 - Math.abs(2 * l - 1)) * sat;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let rgb;
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return rgb.map(v => Math.round((v + m) * 255));
}
function rewriteNativeColors(top) {
  try {
    const official = readVisualColor(trackId);
    const colorsField = top.find(f => f.no === 2 && f.wt === 2);
    let rgb = null;
    if (official && official.length === 3) {
      rgb = official.map(v => Math.max(0, Math.min(255, Math.round(v))));
    } else if (colorsField) {
      const bgF = parseFields(colorsField.data).find(x => x.no === 1 && x.wt === 0);
      if (!bgF) return null;
      const v = bgF.v >>> 0;
      rgb = mutedRgb((v >> 16) & 255, (v >> 8) & 255, v & 255);
    } else return null;
    const [r, g, b] = rgb;
    const bg = (0xff000000 | (r << 16) | (g << 8) | b) | 0;
    const [fg, hi] = lyricTextColors(r, g, b);
    const colors = [...fieldVarint(1, bg), ...fieldVarint(2, fg), ...fieldVarint(3, hi)];
    if (colorsField) {
      try { parseFields(colorsField.data).forEach(x => { if (x.no > 3) colors.push(...x.raw); }); } catch (e) {}
    }
    const out = [];
    let wrote = false;
    top.forEach(f => {
      if (f === colorsField) { out.push(...fieldBytes(2, colors)); wrote = true; }
      else out.push(...f.raw);
    });
    if (!wrote) out.push(...fieldBytes(2, colors));
    return out;
  } catch (e) { return null; }
}

// 原生 previewLines 只有前 5 行（抓包413 实证），卡片静态不随进度滚。
// 扩成全部正文行（跳制作信息），卡片按时间戳滚动到当前句。
function expandPreviewLyrics(top) {
  try {
    const lyricsField = top.find(f => f.no === 1 && f.wt === 2);
    if (!lyricsField) return null;
    const lf = parseFields(lyricsField.data);
    const lineFields = lf.filter(f => f.no === 2 && f.wt === 2);
    if (lineFields.length <= 5) return null;
    const preview = lineFields.filter((f, i) => {
      const w = parseFields(f.data).find(x => x.no === 2 && x.wt === 2);
      const words = w ? dec(w.data) : '';
      return words.trim() && !isCreditLine(words, i);
    });
    if (preview.length <= 5) return null;
    const newLyrics = [];
    lf.forEach(f => { if (f.no !== 17) newLyrics.push(...f.raw); });
    preview.forEach(f => newLyrics.push(...fieldBytes(17, Array.from(f.data))));
    const out = [];
    top.forEach(f => out.push(...(f === lyricsField ? fieldBytes(1, newLyrics) : f.raw)));
    return out;
  } catch (e) { return null; }
}
function nativeLyricsOut(top) {
  let cur = top, rc = rewriteNativeColors(cur);
  if (rc) cur = parseFields(new Uint8Array(rc));
  return expandPreviewLyrics(cur) || rc;
}

function parseLrc(lrc) {
  const out = [];
  // LRC [offset:毫秒]：正值表示歌词整体提前，校准时减去
  const om = (lrc || '').match(/\[offset:\s*([+-]?\d+)\]/i);
  const offset = om ? +om[1] : 0;
  (lrc || '').split('\n').forEach(line => {
    const m = line.match(/\[(\d+):(\d+)(?:[.:](\d+))?\](.*)/);
    if (!m) return;
    const ms = (+m[1]) * 60000 + (+m[2]) * 1000 + (m[3] ? +((m[3] + '00').slice(0, 3)) : 0);
    out.push({ t: Math.max(0, ms - offset), w: m[4].trim() });
  });
  return out.sort((a, b) => a.t - b.t);
}

// ---------- 外部歌词（网易云/酷狗/LRCLIB 竞速 → QQ 最后兜底） ----------
const norm = s => (s || '').toLowerCase().replace(/[\s\-_·・.,，。'"“”‘’()（）\[\]【】]/g, '');
function matchScore(title, artist, durMs, cTitle, cArtist, cDurMs, relaxed) {
  let score = 0;
  const t = norm(title), ct = norm(cTitle), a = norm(artist), ca = norm(cArtist);
  if (ct === t) score += 50; else if (ct && (ct.indexOf(t) >= 0 || t.indexOf(ct) >= 0)) score += 30;
  if (ca && a && (ca.indexOf(a) >= 0 || a.indexOf(ca) >= 0)) score += 30;
  if (durMs && cDurMs) { const d = Math.abs(durMs - cDurMs); score += d < 3000 ? 20 : (relaxed && d <= 5000) ? 20 : d < 8000 ? 10 : d > 30000 ? -30 : 0; }
  return score;
}
function pickBest(list, title, artist, durMs, get, relaxed) {
  // 证据 2026-12-31：《你的样子》孙露(245s) 网易云只搜到翻唱版(248s)，
  // 旧阈值歌名对上就采用，翻唱版前奏不同导致歌词快 6-7 秒。
  // 严格匹配：歌名精确+歌手对上，或歌名精确+时长差<3秒，才采用；否则落下一家
  //（LRCLIB 有原唱精确版 245.0s，时间戳 50.86s 与截图 0:49 对齐）。
  // relaxed=true 只在严格一轮全失败（注入失败）后启用：时长差放宽到 <=5 秒，
  // 歌名精确但歌手写法对不上（繁简/别名）时也能采用；>5 秒仍不采用防错版。
  let best = null, bestScore = 69;
  list.forEach(item => { const g = get(item); const sc = matchScore(title, artist, durMs, g.title, g.artist, g.durMs, relaxed); if (sc > bestScore) { bestScore = sc; best = item; } });
  return best;
}
function b64decodeUtf8(b64) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = []; let buf = 0, bits = 0;
  (b64 || '').replace(/[^A-Za-z0-9+/=]/g, '').split('').forEach(c => {
    if (c === '=') return;
    buf = (buf << 6) | chars.indexOf(c); bits += 6;
    if (bits >= 8) { bits -= 8; bytes.push((buf >> bits) & 0xff); }
  });
  return dec(bytes);
}
function maybeLrc(text) {
  if (!text) return [];
  const lines = parseLrc(text);
  return lines.length ? lines : parseLrc(b64decodeUtf8(text));
}
function isSyncedLines(lines) { return !!lines && lines.filter(l => l.t > 0).length >= 5; }
function finishExternal(lines, transLines, provider, cb) {
  // 证据 2026-12-31：QQ 歌词响应仅 1157B 就被当成功、链路不再兜底，注入后无歌词卡。
  // 要求足够行数与文本量，短/空/纯署名歌词继续落下一家（酷狗/LRCLIB）。
  const useful = (lines || []).filter(l => l.w && l.w.trim());
  if (useful.length < 8 || useful.map(l => l.w).join('').length < 80) return false;
  // 无时间戳纯文本歌词会让客户端判未同步：整页向下滚动、卡片不显示当前句
  //（丁香花 21:13 截图）。拒绝纯文本，继续落下一家找同步版。
  if (!isSyncedLines(useful)) return false;
  lines = useful;
  if (transLines && transLines.length) {
    const map = {}; transLines.forEach(l => map[l.t] = l.w);
    if (lines.some(l => map[l.t])) { cb(lines, lines.map(l => map[l.t] || ''), provider); return true; }
  }
  const cjk = lines.map(l => l.w).join('').match(/[\u4e00-\u9fff]/g) || [];
  if (cjk.length > lines.map(l => l.w).join('').length / 3) { cb(lines, null, provider); return true; }
  translate(lines.map(l => l.w), tr => cb(lines, tr, provider));
  return true;
}

function fetchExternal(name, artist, durationMs, cb) {
  // 网易云/酷狗/LRCLIB 并行竞速，首个严格命中胜出；QQ 降为最后兜底，
  // 只在三家全失败后才查，不再拖慢正常注入。
  // 证据 2026-12-31 抓包396：QQ 搜索恒 5.1s 超时，其余三家无严格命中时
  // 注入被拖到 5.8-6.0s，卡片等一会/切歌返回才出。保留 2.8s 截止：
  // 到点未命中先放行（transient，不写负缓存），后台继续查 QQ/放宽轮，
  // 迟到命中仍回调写缓存，下次首播即出。
  // 严格一轮（含 QQ 兜底）全失败 = 注入失败，再放宽时长差至 5 秒重查一轮
  //（三家竞速 → QQ 最后兜底），仍失败才报无歌词。
  let settled = false;
  const deliver = (lines, tr, prov) => {
    if (settled) { if (lines) cb(lines, tr, prov, true); return; }
    settled = true; cb(lines, tr, prov);
  };
  setTimeout(() => { if (!settled) { settled = true; cb(null, null, null, true); } }, 2800);
  const raceThree = (relaxed, next) => {
    let pending = 3, hit = false;
    const wrap = (lines, tr, prov) => {
      if (hit) return;
      if (lines) { hit = true; deliver(lines, tr, prov); }
      else if (--pending === 0) next();
    };
    fetchNetease(name, artist, durationMs, wrap, relaxed);
    fetchKugou(name, artist, durationMs, wrap, relaxed);
    fetchLrclib(name, artist, durationMs, wrap, relaxed);
  };
  const qqLast = (relaxed, next) => {
    fetchQQ(name, artist, durationMs, (lines, tr, prov) => {
      if (lines) deliver(lines, tr, prov); else next();
    }, relaxed);
  };
  raceThree(false, () => qqLast(false, () =>
    raceThree(true, () => qqLast(true, () => deliver(null)))));
}
function fetchNetease(name, artist, durationMs, cb, relaxed) {
  const next = () => cb(null);
  const q = encodeURIComponent(name + ' ' + artist);
  $httpClient.get({
    url: 'https://music.163.com/api/search/get?s=' + q + '&type=1&limit=5',
    headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com' }
  }, (err, resp, data) => {
    let song = null;
    try {
      const songs = JSON.parse(data).result.songs || [];
      song = pickBest(songs, name, artist, durationMs, s => ({
        title: s.name, artist: (s.artists || []).map(a => a.name).join(' '), durMs: s.duration || 0
      }), relaxed);
    } catch (e) {}
    if (!song) return next();
    $httpClient.get({
      url: 'https://music.163.com/api/song/lyric?id=' + song.id + '&lv=1&kv=1&tv=-1',
      headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com' }
    }, (e2, r2, d2) => {
      try {
        const j = JSON.parse(d2);
        const lines = parseLrc(j.lrc && j.lrc.lyric);
        if (!finishExternal(lines, parseLrc(j.tlyric && j.tlyric.lyric), '网易云音乐', cb)) next();
      } catch (e) { next(); }
    });
  });
}
function fetchQQ(name, artist, durationMs, cb, relaxed) {
  // QQ 熔断：c.y.qq.com 恒超时（查缺补漏实证失败 64 次、每次等满 2 秒，
  // 严格+放宽两轮共拖 4 秒）。超时/网络错误后 6 小时内直接跳过 QQ，
  // 不再让每首三家未命中的歌都陪等；6 小时后自动重试，恢复了照常用。
  // 搜到但无匹配不算故障，不熔断。
  const downKey = 'spotify-own-qq-down';
  try {
    const down = +(typeof $persistentStore !== 'undefined' && $persistentStore.read(downKey) || 0);
    if (down && Date.now() - down < 21600000) return cb(null);
  } catch (e) {}
  const markDown = () => { try { $persistentStore.write(String(Date.now()), downKey); } catch (e) {} };
  const next = () => cb(null);
  const q = encodeURIComponent(name + ' ' + artist);
  const headers = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://y.qq.com/portal/player.html' };
  $httpClient.get({
    url: 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&platform=yqq&new_json=1&p=1&n=5&w=' + q,
    timeout: 2000, headers
  }, (err, resp, data) => {
    if (err) { markDown(); return next(); }
    let song = null;
    try {
      const list = JSON.parse(data).data.song.list || [];
      song = pickBest(list, name, artist, durationMs, s => ({
        title: s.name || s.title, artist: (s.singer || []).map(a => a.name).join(' '), durMs: (s.interval || 0) * 1000
      }), relaxed);
    } catch (e) {}
    if (!song || !song.mid) return next();
    $httpClient.get({
      url: 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=' + song.mid + '&format=json&nobase64=1',
      timeout: 2000, headers
    }, (e2, r2, d2) => {
      if (e2) { markDown(); return next(); }
      try {
        const j = JSON.parse(d2);
        if (!finishExternal(maybeLrc(j.lyric), maybeLrc(j.trans), 'QQ音乐', cb)) next();
      } catch (e) { next(); }
    });
  });
}
function fetchKugou(name, artist, durationMs, cb, relaxed) {
  const next = () => cb(null);
  const q = encodeURIComponent(name + ' ' + artist);
  const headers = { 'User-Agent': 'Mozilla/5.0' };
  $httpClient.get({
    url: 'https://songsearch.kugou.com/song_search_v2?keyword=' + q + '&page=1&pagesize=5&platform=WebFilter',
    headers
  }, (err, resp, data) => {
    let song = null;
    try {
      const list = JSON.parse(data).data.lists || [];
      song = pickBest(list, name, artist, durationMs, s => ({
        title: (s.SongName || '').replace(/<[^>]+>/g, ''), artist: (s.SingerName || '').replace(/<[^>]+>/g, ''), durMs: (s.Duration || 0) * 1000
      }), relaxed);
    } catch (e) {}
    if (!song || !song.FileHash) return next();
    $httpClient.get({
      url: 'https://krcs.kugou.com/search?ver=1&man=no&client=pc&keyword=' + q +
        '&duration=' + (durationMs || (song.Duration || 0) * 1000) + '&hash=' + song.FileHash +
        '&album_audio_id=' + (song.AlbumID || song.album_audio_id || ''),
      headers
    }, (e2, r2, d2) => {
      let cand = null;
      try {
        const cands = JSON.parse(d2).candidates || [];
        cand = cands.sort((a, b) => Math.abs((a.duration || 0) - durationMs) - Math.abs((b.duration || 0) - durationMs))[0];
      } catch (e) {}
      if (!cand || !cand.id || !cand.accesskey) return next();
      $httpClient.get({
        url: 'https://lyrics.kugou.com/download?ver=1&client=pc&id=' + cand.id + '&accesskey=' + cand.accesskey + '&fmt=lrc&charset=utf8',
        headers
      }, (e3, r3, d3) => {
        try {
          const j = JSON.parse(d3);
          if (!finishExternal(maybeLrc(j.content), null, '酷狗音乐', cb)) next();
        } catch (e) { next(); }
      });
    });
  });
}
function fetchLrclib(name, artist, durationMs, cb, relaxed) {
  // 证据 2026-12-31：《說書人》小瀋陽(255384ms) 四家搜索全 200 但无一取词：
  // 网易/QQ/酷狗繁体查询无精确版被严格匹配挡掉；LRCLIB 歌名+歌手(繁)返回空，
  // 只搜歌名有 說書人/小沈陽 255s、256s 同步版。空结果时只搜歌名重试，
  // 再按歌名精确+时长差<3秒(或歌手对上)严格选，防错版。
  const attempt = (withArtist, done) => {
    $httpClient.get({
      url: 'https://lrclib.net/api/search?track_name=' + encodeURIComponent(name) +
        (withArtist ? '&artist_name=' + encodeURIComponent(artist) : ''),
      headers: { 'User-Agent': 'SpotifyOwn Loon plugin' }
    }, (err, resp, data) => {
      try {
        const arr = (JSON.parse(data) || []).filter(x => x.syncedLyrics || x.plainLyrics)
          .sort((a, b) => (b.syncedLyrics ? 1 : 0) - (a.syncedLyrics ? 1 : 0));
        const hit = pickBest(arr, name, artist, durationMs, x => ({
          title: x.trackName || x.name, artist: x.artistName, durMs: (x.duration || 0) * 1000
        }), relaxed);
        if (!hit) return done(false);
        const lines = hit.syncedLyrics ? parseLrc(hit.syncedLyrics)
          : hit.plainLyrics.split('\n').map(w => ({ t: 0, w: w.trim() }));
        done(finishExternal(lines, null, 'LRCLIB', cb));
      } catch (e) { done(false); }
    });
  };
  attempt(true, ok => { if (!ok) attempt(false, ok2 => { if (!ok2) cb(null); }); });
}

// ---------- has_lyrics 强制开启（无歌词歌也显示歌词卡片）----------
// Track protobuf: 1:gid(16B) 2:name 3:album 4:artist 7:duration 18:has_lyrics
function isTrackLike(fields) {
  const gid = fields.find(f => f.no === 1 && f.wt === 2);
  const name = fields.find(f => f.no === 2 && f.wt === 2);
  const dur = fields.find(f => f.no === 7 && f.wt === 0);
  const albumOrArtist = fields.find(f => (f.no === 3 || f.no === 4) && f.wt === 2);
  // playlist/collection 里的 Track 可能省略 duration；gid 16B+name 已足够强，
  // 再要求 duration 或 album/artist 任一，避免误伤其它消息。
  return gid && gid.data.length === 16 && name && name.data.length > 0 &&
    ((dur && dur.v > 1000) || albumOrArtist);
}
// connect-state 等来源把 has_lyrics 放在 metadata map<string,string> 里：
// entry{1:key,2:value}，value="false"/"0"。递归时一并翻 true。
function flipMetadataEntry(fields) {
  const k = fields.find(f => f.no === 1 && f.wt === 2);
  const v = fields.find(f => f.no === 2 && f.wt === 2);
  if (!k || !v || fields.length > 3) return null;
  const key = dec(k.data), val = dec(v.data);
  if (!/^(has_lyrics|hasLyrics|lyrics_available|lyricsAvailable)$/.test(key)) return null;
  if (val !== 'false' && val !== '0') return null;
  const out = [];
  fields.forEach(f => out.push(...(f === v ? fieldString(2, 'true') : f.raw)));
  return out;
}
// JSON 形态（searchview/pathfinder 等）：含转义 JSON 与 0 值变体一并翻
function flipJsonLyrics(txt) {
  return txt
    .replace(/"(has_lyrics|hasLyrics|lyrics_available|lyricsAvailable)"(\s*:\s*)false/g, '"$1"$2true')
    .replace(/"(has_lyrics|hasLyrics|lyrics_available|lyricsAvailable)"(\s*:\s*)"false"/g, '"$1"$2"true"')
    .replace(/"(has_lyrics|hasLyrics|lyrics_available|lyricsAvailable)"(\s*:\s*)0(?=[,}\]])/g, '"$1"$21')
    .replace(/\\"(has_lyrics|hasLyrics|lyrics_available|lyricsAvailable)\\"(\s*:\s*)false/g, '\\"$1\\"$2true')
    .replace(/\\"(has_lyrics|hasLyrics|lyrics_available|lyricsAvailable)\\"(\s*:\s*)\\"false\\"/g, '\\"$1\\"$2\\"true\\"');
}
// Track 本体自带歌名/歌手/时长，缓存为元数据，注入时不必查 embed 页。
// 证据 2026-12-31 21:20《自由飞翔》：预取并发打 embed 触发 429，
// color-lyrics 注入再查 embed 仍 429、拿不到歌名，四源根本没启动、只出占位。
function cacheTrackMeta(fields) {
  try {
    const gid = fields.find(f => f.no === 1 && f.wt === 2);
    const nameF = fields.find(f => f.no === 2 && f.wt === 2);
    if (!gid || gid.data.length !== 16 || !nameF) return;
    const name = dec(nameF.data);
    if (!name) return;
    const artists = fields.filter(f => f.no === 4 && f.wt === 2).map(f => {
      try { const n = parseFields(f.data).find(x => x.no === 2 && x.wt === 2); return n ? dec(n.data) : ''; } catch (e) { return ''; }
    }).filter(Boolean);
    const durF = fields.find(f => f.no === 7 && f.wt === 0);
    if (!artists.length && !(durF && durF.v > 1000)) return;
    // gid 16B 大端整数 → base62 track id
    const alpha = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let digits = [0];
    gid.data.forEach(b => { let carry = b; for (let i = 0; i < digits.length; i++) { const v = digits[i] * 256 + carry; digits[i] = v % 62; carry = Math.floor(v / 62); } while (carry) { digits.push(carry % 62); carry = Math.floor(carry / 62); } });
    let id = digits.reverse().map(d => alpha[d]).join('');
    while (id.length < 22) id = '0' + id;
    const key = 'spotify-own-meta-' + id;
    const old = $persistentStore.read(key);
    if (old) { try { const m = JSON.parse(old); if (m && m.name && m.artist) return; } catch (e) {} }
    $persistentStore.write(JSON.stringify({ name, artist: artists.join(' '), dur: durF ? durF.v : 0, cover: '' }), key);
  } catch (e) {}
}
function forceHasLyrics(bytes, depth) {
  if (depth > 8 || bytes.length > 2000000) return null;
  let fields;
  try { fields = parseFields(bytes); } catch (e) { return null; }
  if (!fields.length) return null;
  const meta = flipMetadataEntry(fields);
  if (meta) return meta;
  if (isTrackLike(fields)) {
    cacheTrackMeta(fields);
    const out = [];
    let done18 = false;
    fields.forEach(f => {
      if (f.no === 18 && f.wt === 0) { if (!done18) { out.push(...fieldVarint(18, 1)); done18 = true; } }
      else out.push(...f.raw);
    });
    if (!done18) out.push(...fieldVarint(18, 1));
    return out;
  }
  let changed = false;
  const out = [];
  fields.forEach(f => {
    if (f.wt === 2 && f.data.length > 2) {
      const sub = forceHasLyrics(f.data, depth + 1);
      if (sub) { changed = true; out.push(...fieldBytes(f.no, sub)); return; }
    }
    out.push(...f.raw);
  });
  return changed ? out : null;
}

// ---------- extended-metadata 请求改写 ----------
// iOS 不主动请求 TRACK_V4(10) 元数据，has_lyrics 来自本地缓存、永不刷新。
// 给每个 track 实体追加 TRACK_V4 查询并去掉 etag，逼服务端回全量 Track，
// 响应侧再把 has_lyrics 翻成 1 写回客户端缓存。
function rewriteExtMetaRequest(bytes) {
  let top;
  try { top = parseFields(bytes); } catch (e) { return null; }
  let changed = false;
  const out = [];
  top.forEach(f => {
    if (f.no !== 2 || f.wt !== 2) { out.push(...f.raw); return; }
    let ent;
    try { ent = parseFields(f.data); } catch (e) { out.push(...f.raw); return; }
    const uriF = ent.find(x => x.no === 1 && x.wt === 2);
    const uri = uriF ? dec(uriF.data) : '';
    const kinds = [];
    const entOut = [];
    ent.forEach(x => {
      if (x.no === 2 && x.wt === 2) {
        let q;
        try { q = parseFields(x.data); } catch (e) { entOut.push(...x.raw); return; }
        const kindF = q.find(y => y.no === 1 && y.wt === 0);
        if (kindF) kinds.push(kindF.v);
        const qOut = [];
        q.forEach(y => { if (y.no === 2) { changed = true; return; } qOut.push(...y.raw); });
        entOut.push(...fieldBytes(2, qOut));
      } else entOut.push(...x.raw);
    });
    if (uri.indexOf('spotify:track:') === 0 && kinds.indexOf(10) < 0) {
      entOut.push(...fieldBytes(2, fieldVarint(1, 10)));
      changed = true;
    }
    // kind179 VisualIdentityTrait：官方配色（播放页背景同源），追加查询拿 backgroundBase。
    // 只在该曲官方色未缓存时才追加：每实体都查会让 ext-meta 变重变慢，
    // 2026-12-31 19:06 实证两条 ext-meta 9.9 秒超时、元数据整批丢失，
    // has_lyrics 没翻成、无歌词负缓存更难刷新。已缓存的不再重复请求。
    const tid179 = (uri.match(/^spotify:track:(\w+)$/) || [])[1];
    if (tid179 && kinds.indexOf(179) < 0 && !readVisualColor(tid179)) {
      entOut.push(...fieldBytes(2, fieldVarint(1, 179)));
      changed = true;
    }
    out.push(...fieldBytes(2, entOut));
  });
  return changed ? out : null;
}

// ext-meta kind179 VisualIdentityTrait 官方配色提取并缓存。
// 结构（抓包 399 实证）：group kind179 → entity{2:uri,3:Any{2:value}} →
// value.1{1:images,2:extractedColorSet} → colorSet{1:minContrast,2:highContrast,
// 3:higherContrast} 每档{1:backgroundBase,2:backgroundTintedBase,3:textBase,
// 4:textBrightAccent,5:textSubdued}，每色{1:r,2:g,3:b,4:alpha}。
// 取 highContrast.backgroundBase：与播放页背景同源同色系的官方暗调色。
function cacheVisualColors(bytes) {
  try {
    parseFields(bytes).forEach(g => {
      if (g.no !== 2 || g.wt !== 2) return;
      const grp = parseFields(g.data);
      const kindF = grp.find(x => x.no === 2 && x.wt === 0);
      if (!kindF || kindF.v !== 179) return;
      grp.filter(x => x.no === 3 && x.wt === 2).forEach(e => {
        try {
          const ent = parseFields(e.data);
          const uriF = ent.find(x => x.no === 2 && x.wt === 2);
          const uri = uriF ? dec(uriF.data) : '';
          const id = (uri.match(/^spotify:track:(\w+)$/) || [])[1];
          const anyF = ent.find(x => x.no === 3 && x.wt === 2);
          if (!id || !anyF) return;
          const any = parseFields(anyF.data);
          const valF = any.find(x => x.no === 2 && x.wt === 2);
          if (!valF) return;
          const trait = parseFields(valF.data).find(x => x.no === 1 && x.wt === 2);
          if (!trait) return;
          const setF = parseFields(trait.data).find(x => x.no === 2 && x.wt === 2);
          if (!setF) return;
          const scheme = parseFields(setF.data).find(x => x.no === 2 && x.wt === 2);
          if (!scheme) return;
          const bgF = parseFields(scheme.data).find(x => x.no === 1 && x.wt === 2);
          if (!bgF) return;
          const rgba = parseFields(bgF.data);
          const ch = n => { const f = rgba.find(x => x.no === n && x.wt === 0); return f ? f.v : null; };
          const rgb = [ch(1), ch(2), ch(3)];
          if (rgb.some(v => v === null || v > 255)) return;
          $persistentStore.write(JSON.stringify(rgb), 'spotify-own-vcolor-' + id);
        } catch (err) {}
      });
    });
  } catch (e) {}
}
function readVisualColor(id) {
  try {
    const c = $persistentStore.read('spotify-own-vcolor-' + id);
    const rgb = c && JSON.parse(c);
    return (rgb && rgb.length === 3) ? rgb : null;
  } catch (e) { return null; }
}

// ext-meta 响应：kind10 组里把 has_lyrics 翻 1，并改 etag。
// 证据：请求脚本命中、响应下载量变大，但客户端仍不请求 color-lyrics。
// 服务端 etag 是原内容哈希，翻字段后 etag 不变，客户端按 etag 判缓存未变会丢弃新数据；
// 改 etag 逼客户端当新数据写入缓存。
function rewriteExtMetaResponse(bytes) {
  let top;
  try { top = parseFields(bytes); } catch (e) { return null; }
  let changed = false;
  const out = [];
  top.forEach(g => {
    if (g.no !== 2 || g.wt !== 2) { out.push(...g.raw); return; }
    let grp;
    try { grp = parseFields(g.data); } catch (e) { out.push(...g.raw); return; }
    const kindF = grp.find(x => x.no === 2 && x.wt === 0);
    if (!kindF || kindF.v !== 10) {
      // 非 TRACK_V4 组也可能带 Track/metadata，一并翻 has_lyrics，不放过任何来源
      const fixedGrp = forceHasLyrics(g.data, 0);
      if (fixedGrp) { out.push(...fieldBytes(2, fixedGrp)); changed = true; }
      else out.push(...g.raw);
      return;
    }
    const grpOut = [];
    grp.forEach(x => {
      if (x.no !== 3 || x.wt !== 2) { grpOut.push(...x.raw); return; }
      let ent;
      try { ent = parseFields(x.data); } catch (e) { grpOut.push(...x.raw); return; }
      const entOut = [];
      ent.forEach(y => {
        if (y.no === 1 && y.wt === 2) {
          // entity header: 1:status 2:etag 3:timestamp 4:ttl
          let hdr;
          try { hdr = parseFields(y.data); } catch (e) { entOut.push(...y.raw); return; }
          const hdrOut = [];
          hdr.forEach(h => {
            if (h.no === 2 && h.wt === 2) {
              // 抓包 385 实证：固定 -lyr1 第二次与缓存 etag 相同，客户端丢弃、仍不请求 color-lyrics。
              // 每次用唯一 etag，逼客户端当新数据写入。
              const etag = dec(h.data).replace(/-lyr\d+$/, '');
              hdrOut.push(...fieldString(2, etag + '-lyr' + Date.now())); changed = true; return;
            }
            hdrOut.push(...h.raw);
          });
          entOut.push(...fieldBytes(1, hdrOut));
        } else if ((y.no === 2 || y.no === 3) && y.wt === 2) {
          // 抓包 385 实证：entity 数据在 field 2（Track 本体），不是 field 3
          const fixed = forceHasLyrics(y.data, 0);
          if (fixed) { entOut.push(...fieldBytes(y.no, fixed)); changed = true; }
          else entOut.push(...y.raw);
        } else entOut.push(...y.raw);
      });
      grpOut.push(...fieldBytes(3, entOut));
    });
    out.push(...fieldBytes(2, grpOut));
  });
  return changed ? out : null;
}

// ---------- 预取（提前到搜索/ext-meta 阶段）----------
// 证据 2026-12-31 13:06：scroll 阶段预取+color-lyrics 轮询 6s 仍无卡片，
// 卡片区在播放页构建时已定型。预取必须在用户点播前完成：ext-meta 请求
// （搜索/列表阶段就会发，带 spotify:track URI）和 searchview 响应里
// 先把外部歌词查好写缓存，再放行响应；点播时 color-lyrics 直接命中缓存
// 瞬间注入。查不到写负缓存（1 小时），避免每次 ext-meta 都阻塞。
function extCacheKey(id) { return 'spotify-own-ext-' + id; }
function extCacheFresh(id) {
  try {
    const c = $persistentStore.read(extCacheKey(id));
    if (!c) return false;
    const j = JSON.parse(c);
    if (j.l && j.l.length >= 8 && j.l.filter(x => x[0] > 0).length >= 5) {
      // 补色暂停（shi 19:18）：无颜色缓存也算新鲜，不再为补色反复预取。
      // 旧逻辑无颜色不新鲜，预取每轮都跑一遍（查缺补漏实证封面抓取 65 次全失败）。
      return true;
    }
    return !!(j.none && Date.now() - j.none < 3600000);
  } catch (e) { return false; }
}
function readExtCache(id) {
  try {
    const c = typeof $persistentStore !== 'undefined' && $persistentStore.read(extCacheKey(id));
    return c ? JSON.parse(c) : null;
  } catch (e) { return null; }
}

// 封面主色：取 64px 小图，纯 JS 解 JPEG 的 DC 系数求平均色（不引解码库）。
// baseline JPEG：解析 DQT/DHT/SOF/SOS，熵解码只取每块 DC，AC 系数跳过。
function jpegAvgColor(bytes) {
  try {
    const d = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (d[0] !== 0xff || d[1] !== 0xd8) return null;
    const quant = {}, huff = {};
    let comps = [], restart = 0, i = 2, scan = -1;
    while (i < d.length - 1) {
      if (d[i] !== 0xff) { i++; continue; }
      const m = d[i + 1];
      if (m === 0xd9) break;
      if (m >= 0xd0 && m <= 0xd7) { i += 2; continue; }
      const len = (d[i + 2] << 8) | d[i + 3];
      const seg = d.subarray(i + 4, i + 2 + len);
      if (m === 0xdb) { // DQT
        let j = 0;
        while (j < seg.length) { const id = seg[j] & 15; quant[id] = seg[j + 1]; j += 65; }
      } else if (m === 0xc4) { // DHT
        let j = 0;
        while (j < seg.length) {
          const cls = seg[j] >> 4, id = seg[j] & 15, counts = Array.from(seg.subarray(j + 1, j + 17));
          const total = counts.reduce((a, b) => a + b, 0);
          const syms = Array.from(seg.subarray(j + 17, j + 17 + total));
          const map = {}; let code = 0, idx = 0;
          counts.forEach((cnt, li) => { for (let k = 0; k < cnt; k++) { map[(li + 1) + ':' + code] = syms[idx++]; code++; } code <<= 1; });
          huff[cls + ':' + id] = map;
          j += 17 + total;
        }
      } else if (m === 0xc0 || m === 0xc1) { // SOF
        const n = seg[5]; comps = [];
        for (let k = 0; k < n; k++) comps.push({ id: seg[6 + k * 3], h: seg[7 + k * 3] >> 4, v: seg[7 + k * 3] & 15, tq: seg[8 + k * 3] });
      } else if (m === 0xdd) { restart = (seg[0] << 8) | seg[1]; }
      else if (m === 0xda) { // SOS
        const n = seg[0];
        for (let k = 0; k < n; k++) {
          const c = comps.find(x => x.id === seg[1 + k * 2]);
          if (c) { c.td = seg[2 + k * 2] >> 4; c.ta = seg[2 + k * 2] & 15; }
        }
        scan = i + 2 + len; break;
      }
      i += 2 + len;
    }
    if (scan < 0 || comps.length < 3) return null;
    // 熵数据去 0xff00 转义、遇 RST 跳过
    const ent = [];
    for (let j = scan; j < d.length - 1; j++) {
      if (d[j] === 0xff) {
        if (d[j + 1] === 0x00) { ent.push(0xff); j++; }
        else if (d[j + 1] >= 0xd0 && d[j + 1] <= 0xd7) { j++; }
        else break;
      } else ent.push(d[j]);
    }
    let bitPos = 0;
    const getBit = () => { const byte = ent[bitPos >> 3] || 0; const bit = (byte >> (7 - (bitPos & 7))) & 1; bitPos++; return bit; };
    const getBits = n => { let v = 0; for (let k = 0; k < n; k++) v = (v << 1) | getBit(); return v; };
    const decode = map => { let code = 0; for (let l = 1; l <= 16; l++) { code = (code << 1) | getBit(); const s = map[l + ':' + code]; if (s !== undefined) return s; } return 0; };
    const extend = (v, n) => n === 0 ? 0 : (v < (1 << (n - 1)) ? v - (1 << n) + 1 : v);
    const dcPred = comps.map(() => 0), sums = comps.map(() => 0), cnts = comps.map(() => 0);
    const samples = []; // 每 MCU 一个 RGB 样本，用于取饱和主色
    // 64px 图 MCU 数有限，解到熵数据耗尽为止
    let guard = 0;
    while (bitPos < ent.length * 8 - 16 && guard++ < 100000) {
      const mcu = comps.map(() => []);
      comps.forEach((c, ci) => {
        for (let by = 0; by < c.v; by++) for (let bx = 0; bx < c.h; bx++) {
          const t = decode(huff['0:' + c.td]);
          dcPred[ci] += extend(getBits(t), t);
          const val = dcPred[ci] * (quant[c.tq] || 1) / 8 + 128;
          sums[ci] += val; cnts[ci]++; mcu[ci].push(val);
          let k = 1;
          while (k < 64) {
            const rs = decode(huff['1:' + c.ta]);
            const run = rs >> 4, size = rs & 15;
            if (size === 0) { if (run !== 15) break; k += 16; }
            else { k += run; getBits(size); k++; }
          }
        }
      });
      if (mcu[0].length && mcu[1].length && mcu[2].length) {
        const avgOf = a => a.reduce((x, y) => x + y, 0) / a.length;
        const Y = avgOf(mcu[0]), Cb = avgOf(mcu[1]) - 128, Cr = avgOf(mcu[2]) - 128;
        const clamp0 = v => Math.max(0, Math.min(255, v));
        samples.push([clamp0(Y + 1.402 * Cr), clamp0(Y - 0.34414 * Cb - 0.71414 * Cr), clamp0(Y + 1.772 * Cb)]);
      }
    }
    if (!cnts[0]) return null;
    const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
    // 全图平均会被人物/白底稀释成灰（酒红封面平均出蓝灰，shi 截图实证）。
    // 改取饱和主色：按量化色桶聚类，权重=饱和度，取最重桶的平均；
    // 无明显饱和色时回退全图平均。
    const bins = {};
    samples.forEach(([r, g, b]) => {
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (sat < 28 || lum < 22 || lum > 195) return;
      const key = (r >> 5) + ',' + (g >> 5) + ',' + (b >> 5);
      const bin = bins[key] || (bins[key] = { w: 0, n: 0, r: 0, g: 0, b: 0 });
      bin.w += sat; bin.n++; bin.r += r; bin.g += g; bin.b += b;
    });
    let best = null;
    Object.keys(bins).forEach(k => { if (!best || bins[k].w > best.w) best = bins[k]; });
    if (best && best.n >= Math.max(2, samples.length * 0.03)) {
      return [clamp(best.r / best.n), clamp(best.g / best.n), clamp(best.b / best.n)];
    }
    const Y = sums[0] / cnts[0], Cb = sums[1] / cnts[1] - 128, Cr = sums[2] / cnts[2] - 128;
    return [clamp(Y + 1.402 * Cr), clamp(Y - 0.34414 * Cb - 0.71414 * Cr), clamp(Y + 1.772 * Cb)];
  } catch (e) { return null; }
}
// 补色暂停期间彻底停封面抓取：shi 19:18 已暂停补色，但预取/注入仍在后台
// 抓 i.scdn.co 小图，查缺补漏实证 65 次全失败，纯浪费请求还占连接。
// 背景色恢复时把开关改回 true 即可，提取逻辑保留不动。
const COVER_COLOR_ENABLED = false;
function fetchCoverColor(coverUrl, cb) {
  if (!COVER_COLOR_ENABLED || !coverUrl) return cb(null);
  // 4851 尺寸码为 64px 小图（实测 1.9KB），b273 反而回 640 大图
  const url = coverUrl.replace(/ab67616d0000[0-9a-f]{4}/i, 'ab67616d00004851');
  $httpClient.get({ url, timeout: 2500, 'binary-mode': true }, (err, resp, data) => {
    let color = null;
    try { color = err ? null : jpegAvgColor(data); } catch (e) {}
    cb(color);
  });
}
function fetchTrackMeta(id, cb) {
  // 抓包407：embed 恒 0.5-3.9s 且同一首被预取/color-lyrics 重复查，
  // 注入被拖到 5.6-8.1s、播放页建完才回、切歌返回才显示。元数据缓存复用。
  const metaKey = 'spotify-own-meta-' + id;
  try {
    const mc = typeof $persistentStore !== 'undefined' && $persistentStore.read(metaKey);
    if (mc) { const m = JSON.parse(mc); if (m && m.name) return cb(m.name, m.artist || '', m.dur || 0, m.cover || ''); }
  } catch (e) {}
  const attempt = left => $httpClient.get({
    url: 'https://open.spotify.com/embed/track/' + id,
    headers: { 'User-Agent': 'Mozilla/5.0' }
  }, (err, resp, data) => {
    let name = '', artist = '', dur = 0, cover = '';
    try {
      const html = data || '';
      const tm = html.match(/"title":"((?:[^"\\]|\\.)*)","artists":\[([^\]]*)\]/);
      if (tm) {
        name = JSON.parse('"' + tm[1] + '"');
        artist = (tm[2].match(/"name":"((?:[^"\\]|\\.)*)"/g) || [])
          .map(s => JSON.parse('"' + s.match(/"name":"((?:[^"\\]|\\.)*)"/)[1] + '"')).join(' ');
      }
      const dm = html.match(/"duration":(\d+)/);
      if (dm) dur = +dm[1];
      const cm = html.match(/image-cdn[^"\\]*\/image\/(ab67616d[0-9a-f]+)/i) || html.match(/i\.scdn\.co\/image\/(ab67616d[0-9a-f]+)/i);
      if (cm) cover = 'https://i.scdn.co/image/' + cm[1];
    } catch (e) {}
    if (name) { try { $persistentStore.write(JSON.stringify({ name, artist, dur, cover }), metaKey); } catch (e) {} }
    else if (left > 0) return setTimeout(() => attempt(left - 1), 1200); // 429 限流隔 1.2s 重试一次
    cb(name, artist, dur, cover);
  });
  attempt(1);
}
function prefetchTrack(id, cb) {
  if (extCacheFresh(id)) return cb();
  // 抓包396 实证：同一首 embed 被并发预取 7 次（多路 ext-meta 各触发一份），
  // 互相拖慢。用 persistentStore 时间锁去重，10 秒内只跑一份。
  const lockKey = 'spotify-own-lock-' + id;
  try {
    const lock = +($persistentStore.read(lockKey) || 0);
    if (Date.now() - lock < 10000) return cb();
    $persistentStore.write(String(Date.now()), lockKey);
  } catch (e) {}
  // 补色暂停：已缓存歌词直接放行，不查 embed/封面色阻塞 ext-meta
  const cached = readExtCache(id);
  if (cached && cached.l && cached.l.length >= 8 && cached.l.filter(x => x[0] > 0).length >= 5) return cb();
  fetchTrackMeta(id, (name, artist, dur, cover) => {
    // embed 失败多为 429 限流（21:20 自由飞翔实证），是暂时故障：
    // 不写 1 小时 none 负缓存，否则预取一小时不再重试、注入只能出占位。
    if (!name) return cb();
    let color = null, lyricResult = null, fired = false;
    const finish = () => {
      // 补色暂停：歌词就绪即写缓存放行，不等封面色（抓包407 注入慢主因之一）
      if (fired || !lyricResult) return;
      fired = true;
      const [lines, translated, provider, transient] = lyricResult;
      try {
        if (lines) $persistentStore.write(JSON.stringify({ l: lines.map(x => [x.t, x.w]), tr: translated || null, p: provider, c: color, ct: color ? undefined : Date.now() }), extCacheKey(id));
        else if (!transient) $persistentStore.write(JSON.stringify({ none: Date.now() }), extCacheKey(id));
      } catch (e) {}
      cb();
    };
    fetchCoverColor(cover, c => {
      color = c;
      if (fired && c) { // 迟到颜色只合并进已写缓存，不阻塞歌词
        try { const j = readExtCache(id); if (j && j.l) { j.c = c; delete j.ct; $persistentStore.write(JSON.stringify(j), extCacheKey(id)); } } catch (e) {}
      }
    });
    fetchExternal(name, artist, dur, (lines, translated, provider, transient) => {
      if (fired && lines) { // 截止后迟到命中：补写缓存，下次首播即出
        try { $persistentStore.write(JSON.stringify({ l: lines.map(x => [x.t, x.w]), tr: translated || null, p: provider, c: color, ct: color ? undefined : Date.now() }), extCacheKey(id)); } catch (e) {}
        return;
      }
      lyricResult = [lines, translated, provider, transient];
      finish();
    });
  });
}
// 并行预取至多 6 首未缓存曲目，全部完成或 3s 超时后放行
function prefetchTracks(ids, cb) {
  const todo = [];
  (ids || []).forEach(id => { if (id && todo.indexOf(id) < 0 && !extCacheFresh(id)) todo.push(id); });
  const batch = todo.slice(0, 6);
  if (!batch.length) return cb();
  let left = batch.length, fired = false;
  const go = () => { if (!fired) { fired = true; cb(); } };
  setTimeout(go, 3000);
  // 错峰启动：6 首同时打 embed 会触发 429（21:19-21:20 embed/lrclib 批量 429 实证）
  batch.forEach((id, i) => setTimeout(() => prefetchTrack(id, () => { if (--left === 0) go(); }), i * 350));
}
function trackIdsFromText(txt) {
  const ids = [];
  const re = /spotify:track:([A-Za-z0-9]{22})/g;
  let m;
  while ((m = re.exec(txt || '')) && ids.length < 10) if (ids.indexOf(m[1]) < 0) ids.push(m[1]);
  return ids;
}

// ---------- Premium 配置改写（nebula / remote-config / bootstrap）----------
// 证据 2026-12-31 抓包 395：17:16 弹「每小时 6 次切歌/明天再选」免费限制。
// nebula attributes 原样下发 catalogue=free、type=free、name=Spotify Free、
// ads=1、on-demand=0、pick-and-shuffle=1、streaming-rules=shuffle-mode，
// responseBodyModified=false——原配置改写插件脚本没命中 gae2-spclient 主机，
// 配置没被改。自写接管：属性条目 {1:key, 2:{2:bool|3:int|4:string}} 逐条翻。
// 边界：这只改客户端看到的账号属性；服务端配额（切歌次数/选歌限制的服务端
// 校验、Very High 码率、离线下载授权）改不了，服务端仍按 free 记账时仍会限。
const PREMIUM_ATTRS = {
  'ads': false,
  'catalogue': 'premium',
  'type': 'premium',
  'name': 'Spotify Premium',
  'on-demand': true,
  'pick-and-shuffle': false,
  'shuffle': false,
  'streaming-rules': '',
  'social-session-free-tier': false,
  'high-bitrate': true,
  'offline': true,
  'lyrics-offline': true,
  'player-license': 'premium'
};
function premiumAttrValue(v) {
  if (typeof v === 'boolean') return fieldVarint(2, v ? 1 : 0);
  if (typeof v === 'number') return fieldVarint(3, v);
  return fieldString(4, v);
}
// 属性条目形态校验：恰 2 个字段，key 可打印，value 恰 1 个字段且为 2/3/4 型
function flipPremiumEntry(fields) {
  if (fields.length !== 2) return null;
  const k = fields.find(f => f.no === 1 && f.wt === 2);
  const v = fields.find(f => f.no === 2 && f.wt === 2);
  if (!k || !v) return null;
  const key = dec(k.data);
  if (!/^[\x20-\x7e]+$/.test(key)) return null;
  let valFields;
  try { valFields = parseFields(v.data); } catch (e) { return null; }
  if (valFields.length !== 1 || [2, 3, 4].indexOf(valFields[0].no) < 0) return null;
  if (key === 'financial-product' && valFields[0].no === 4) {
    const cur = dec(valFields[0].data);
    if (cur.indexOf('free') < 0) return null;
    return [...k.raw, ...fieldBytes(2, fieldString(4, cur.replace(/free/g, 'premium')))];
  }
  if (!(key in PREMIUM_ATTRS)) return null;
  return [...k.raw, ...fieldBytes(2, premiumAttrValue(PREMIUM_ATTRS[key]))];
}
function rewritePremiumAttributes(bytes, depth) {
  if (depth > 6 || bytes.length > 4000000) return null;
  let fields;
  try { fields = parseFields(bytes); } catch (e) { return null; }
  if (!fields.length) return null;
  const entry = flipPremiumEntry(fields);
  if (entry) return entry;
  let changed = false;
  const out = [];
  fields.forEach(f => {
    if (f.wt === 2 && f.data.length > 2) {
      const sub = rewritePremiumAttributes(f.data, depth + 1);
      if (sub) { changed = true; out.push(...fieldBytes(f.no, sub)); return; }
    }
    out.push(...f.raw);
  });
  return changed ? out : null;
}
// remote-config：组 {1:{1:scope,2:prop}, 2:{...}, 3:{1:value}}，false 编码为 field3 空消息。
// 只关切歌/选歌配额（capping）与广告追踪开关，不动其它实验开关。
const CAPPING_PROPS = {
  'enable_common_capping': false,
  'enable_pick_and_shuffle_dynamic_cap': false,
  'enable_standalone_seek_capping': false,
  'music_adt_enabled': false,
  'podcast_adt_enabled': false,
  'enable_pick_and_shuffle_common_capping': 'Disabled',
  'enable_pns_common_capping': 'Disabled'
};
function rewriteRemoteConfig(bytes) {
  let top;
  try { top = parseFields(bytes); } catch (e) { return null; }
  let changed = false;
  const out = [];
  top.forEach(f => {
    if (f.wt !== 2) { out.push(...f.raw); return; }
    let inner;
    try { inner = parseFields(f.data); } catch (e) { out.push(...f.raw); return; }
    const innerOut = [];
    inner.forEach(g => {
      if (g.no !== 3 || g.wt !== 2) { innerOut.push(...g.raw); return; }
      let grp;
      try { grp = parseFields(g.data); } catch (e) { innerOut.push(...g.raw); return; }
      const idF = grp.find(x => x.no === 1 && x.wt === 2);
      let prop = '';
      if (idF) {
        try {
          const idFields = parseFields(idF.data);
          const p = idFields.find(x => x.no === 2 && x.wt === 2);
          if (p) prop = dec(p.data);
        } catch (e) {}
      }
      if (!(prop in CAPPING_PROPS)) { innerOut.push(...g.raw); return; }
      const want = CAPPING_PROPS[prop];
      const grpOut = [];
      let wrote = false;
      grp.forEach(x => {
        if (x.no >= 3 && x.no <= 5 && x.wt === 2) {
          // 值字段号按类型分：3=bool（false 编码为空消息）、4=int、5=string，保号替换
          grpOut.push(...fieldBytes(x.no, want === false ? [] : fieldString(1, want)));
          wrote = true; changed = true;
        } else grpOut.push(...x.raw);
      });
      if (!wrote && want !== false) { grpOut.push(...fieldBytes(5, fieldString(1, want))); changed = true; }
      innerOut.push(...fieldBytes(3, grpOut));
    });
    out.push(...fieldBytes(f.no, innerOut));
  });
  return changed ? out : null;
}

// ---------- 主流程 ----------
// 注入失败绝不放行原始 404：客户端会把这首记成无歌词负缓存，之后重播、
// 重新搜索都不再请求 color-lyrics，修复了也无从生效（你的样子 18:55 补色
// bug 崩注入放行 404 后歌词卡消失实证）。失败时注入 200 占位歌词 +
// no-store，下次点播重新请求，查到真歌词即替换。
function respondPlaceholder(name) {
  const title = name || '歌词';
  const lines = [
    { t: 0, w: title },
    { t: 5000, w: '歌词暂时未找到' },
    { t: 10000, w: '下次播放自动重试' }
  ];
  const body = buildResponse(lines, null, 'MusixMatch', null, readVisualColor(trackId));
  const headers = Object.assign({}, (typeof $response !== 'undefined' && $response && $response.headers) || {}, {
    'Content-Type': 'application/vnd.google.protobuf',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Content-Length': String(body.length)
  });
  delete headers['content-length']; delete headers['Content-Encoding']; delete headers['content-encoding'];
  $done({ status: 200, headers, body, response: { status: 200, headers, body } });
}
function handleNoLyrics(fallback) {
  const extKey = 'spotify-own-ext-' + trackId;
  try {
    const c = typeof $persistentStore !== 'undefined' && $persistentStore.read(extKey);
    if (c) {
      const j = JSON.parse(c); if (j.l) { j.lines=j.l.map(x=>({t:x[0],w:x[1]})); j.translated=j.tr||null; j.provider=j.p; }
      if (j.lines && j.lines.length >= 8 && isSyncedLines(j.lines)) {
        const respondCached = color => {
          const body0 = buildResponse(j.lines, j.translated || null, j.provider, color || null, readVisualColor(trackId));
          const headers0 = Object.assign({}, $response.headers || {}, {
            'Content-Type': 'application/vnd.google.protobuf',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Content-Length': String(body0.length)
          });
          delete headers0['content-length']; delete headers0['Content-Encoding']; delete headers0['content-encoding'];
          $done({ status: 200, headers: headers0, body: body0, response: { status: 200, headers: headers0, body: body0 } });
        };
        // 补色暂停（shi 19:18）：缓存歌词立即注入，不再当场查 embed/封面色
        // 拖慢到播放页建完之后（抓包407 切歌才显示）。无颜色走官方色/默认色。
        return respondCached(j.c && j.c.length === 3 ? j.c : null);
      }
    }
  } catch (e) {}
  // 不再轮询等 scroll 预取（13:06 实证仍无卡片）：缓存应已在搜索/ext-meta
  // 阶段预取好；没命中就直接查，至少保证单行歌词。
  // 证据：api.spotify.com/v1/tracks 用 spclient 请求头恒 404，四家歌词源根本没启动。
  // 改用公开 embed 页拿歌名/歌手/时长（免鉴权，实测含 title/artists/duration）。
  fetchTrackMeta(trackId, (name, artist, dur, cover) => {
    if (!name) return fallback ? fallback() : respondPlaceholder('');
    let color = null, lyricResult = null, fired = false;
    const finish = () => {
      if (fired || !lyricResult) return;
      fired = true;
      const [lines, translated, provider] = lyricResult;
      if (!lines) return fallback ? fallback() : respondPlaceholder(name);
      // Loon http-response 改状态/头/体是顶层 {status,headers,body}；
      // {response:{...}} 是 http-request 的假响应格式，用在这里 404 不会变成 200（2026-12-31 实证）。
      try { $persistentStore.write(JSON.stringify({ l: lines.map(x=>[x.t,x.w]), tr: translated || null, p: provider, c: color, ct: color ? undefined : Date.now() }), extKey); } catch (e) {}
      const body = buildResponse(lines, translated, provider, color, readVisualColor(trackId));
      const headers = Object.assign({}, $response.headers || {}, {
        'Content-Type': 'application/vnd.google.protobuf',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Content-Length': String(body.length)
      });
      delete headers['content-length']; delete headers['Content-Encoding']; delete headers['content-encoding'];
      // 顶层与嵌套双写：不同 Loon 版本对改状态码的接受格式不一致（2026-12-31 DeepSeek/Qwen 并行分析）
      $done({ status: 200, headers, body, response: { status: 200, headers, body } });
    };
    fetchCoverColor(cover, c => {
      color = c;
      if (fired && c) { try { const j = JSON.parse($persistentStore.read(extKey) || 'null'); if (j && j.l) { j.c = c; delete j.ct; $persistentStore.write(JSON.stringify(j), extKey); } } catch (e) {} }
    });
    fetchExternal(name, artist, dur, (lines, translated, provider, transient) => {
      if (fired && lines) {
        try { $persistentStore.write(JSON.stringify({ l: lines.map(x=>[x.t,x.w]), tr: translated || null, p: provider, c: color, ct: color ? undefined : Date.now() }), extKey); } catch (e) {}
        return;
      }
      lyricResult = [lines, translated, provider, transient];
      finish();
    });
  });
}

try {
  if (typeof $response === 'undefined' || !$response) {
    // http-request：extended-metadata 请求改写 + 预取歌词写缓存。
    // 搜索/列表阶段就会发 ext-meta，此时预取并阻塞请求放行，
    // 用户点播时缓存已就绪；响应侧翻 has_lyrics 不变。
    const rb = $request.body;
    const rbytes = rb instanceof Uint8Array ? rb : new Uint8Array(rb || []);
    const fixedReq = rbytes.length ? rewriteExtMetaRequest(rbytes) : null;
    const finishReq = () => $done(fixedReq ? { body: new Uint8Array(fixedReq) } : {});
    prefetchTracks(trackIdsFromText(dec(rbytes)), finishReq);
  } else if (/scrollsita\/v\d+\/scroll\//.test($request.url)) {
    // 播放页下方卡片列表：广告条目带 aet 追踪链接/npv-scroll 标记，整条删掉，其余卡片保留。
    // 证据 2026-12-31 抓包对比（381 原生 vs 389 注入）：歌词预览卡就是 scroll 的一条
    // entry——原生歌 entry{5:{1:spotify:track:<id>},23:{1:spotify:section:0JQ5DB6s3cssW5Bo6cGq21}}，
    // 无歌词歌服务端只下发 entry{4:{track+artist},23:{section:...Gq1O}}（关于艺人），
    // 没有 field5 条目，客户端就不建歌词卡区；previewLines/has_lyrics 翻得再对也无卡。
    // remote-config 里 ios-feature-lyrics/readalong 相关开关实测全为 1，不是开关问题。
    // 修复：scroll 里没有 field5 条目时，按原生形态在最前面补一条歌词卡 entry，
    // 歌词内容仍由 color-lyrics 注入（previewLines）填充。
    const b1 = $response.body;
    const bytes1 = b1 instanceof Uint8Array ? b1 : new Uint8Array(b1 || []);
    const top1 = parseFields(bytes1);
    const scrollTrackId = ($request.url.match(/scroll\/spotify:track:(\w+)/) || [])[1] || '';
    let changed = false;
    const out1 = [];
    top1.forEach(f => {
      if (f.no === 1 && f.wt === 2) {
        const entries = parseFields(f.data);
        const kept = [];
        let hasLyricsEntry = false;
        entries.forEach(e => {
          const txt = e.wt === 2 ? dec(e.data) : '';
          if (txt.indexOf('aet.spotify.com') >= 0 || txt.indexOf('npv-scroll') >= 0) { changed = true; return; }
          try {
            if (parseFields(e.data).some(x => x.no === 5 && x.wt === 2)) hasLyricsEntry = true;
          } catch (err) {}
          kept.push(...e.raw);
        });
        if (scrollTrackId && !hasLyricsEntry) {
          const lyricsEntry = [
            ...fieldBytes(5, fieldString(1, 'spotify:track:' + scrollTrackId)),
            ...fieldBytes(23, fieldString(1, 'spotify:section:0JQ5DB6s3cssW5Bo6cGq21'))
          ];
          kept.unshift(...fieldBytes(1, lyricsEntry));
          changed = true;
        }
        out1.push(...fieldBytes(1, kept));
      } else out1.push(...f.raw);
    });
    $done(changed ? { body: new Uint8Array(out1) } : {});
  } else if (/nebula\/v\d+\/configuration\/attributes|remote-config-resolver\/v\d+\/configuration|bootstrap\/v1\/bootstrap|user-customization-service\/v1\/customize/.test($request.url)) {
    const bp = $response.body;
    const bytesP = bp instanceof Uint8Array ? bp : new Uint8Array(bp || []);
    let fixedP = null;
    if (/remote-config-resolver/.test($request.url)) fixedP = rewriteRemoteConfig(bytesP);
    if (!fixedP) fixedP = rewritePremiumAttributes(bytesP, 0);
    $done(fixedP ? { body: new Uint8Array(fixedP) } : {});
  } else if (/extended-metadata|\/metadata\/4\/|playlist\/v2\/|connect-state\/v1\/|collection\/v2\/|searchview\/v\d+\/|casita\/v\d+\//.test($request.url)) {
    const b0 = $response.body;
    const bytes0 = b0 instanceof Uint8Array ? b0 : new Uint8Array(b0 || []);
    // 所有来源一并翻 has_lyrics：playlist/collection/connect-state/ext-meta/searchview/casita。
    // 先判形态：JSON 才走文本翻转；protobuf（含 connect-state metadata map 里
    // 的 "has_lyrics" 字符串）走递归翻字段，避免文本往返损坏二进制。
    const txt0 = dec(bytes0);
    const isJson = /^\s*[\[{]/.test(txt0);
    // 点播前来源（搜索/歌单/收藏）翻标记同时预取歌词写缓存；connect-state 高频轮询不阻塞
    const prefetchSrc = /searchview\/v\d+\/|playlist\/v2\/|collection\/v2\//.test($request.url);
    if (isJson) {
      const flipped = flipJsonLyrics(txt0);
      const doneJson = () => $done(flipped !== txt0 ? { body: flipped } : {});
      if (prefetchSrc) prefetchTracks(trackIdsFromText(txt0), doneJson);
      else doneJson();
    } else {
      let fixed = null;
      if (/extended-metadata/.test($request.url)) { cacheVisualColors(bytes0); fixed = rewriteExtMetaResponse(bytes0); }
      if (!fixed) fixed = forceHasLyrics(bytes0, 0);
      const donePb = () => $done(fixed ? { body: new Uint8Array(fixed) } : {});
      if (prefetchSrc) prefetchTracks(trackIdsFromText(txt0), donePb);
      else donePb();
    }
  } else {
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
      const syncField = lf.find(f => f.no === 1 && f.wt === 0);
      const timedCount = lineFields.filter(f => { const t = parseFields(f.data).find(x => x.no === 1 && x.wt === 0); return t && t.v > 0; }).length;
      const nativeUnsynced = words.some(w => w.trim()) && (!syncField || syncField.v !== 1 || timedCount === 0);
      const cjk = words.join('').match(/[\u4e00-\u9fff]/g) || [];
      if (nativeUnsynced) {
        // 原生未同步歌词（syncType!=1/无时间戳）：查外部同步版替换，
        // 查不到才回退原生未同步，不丢歌词。丁香花原生 200 未同步实证。
        handleNoLyrics(() => { const r = nativeLyricsOut(top); $done(r ? { body: new Uint8Array(r) } : {}); });
      }
      else if (!words.some(w => w.trim()) || hasAlt || cjk.length > words.join('').length / 3) {
        // 原生歌（中文/已有双语）也改卡片背景为官方 backgroundBase，不原样放行亮色
        const recolored = nativeLyricsOut(top);
        $done(recolored ? { body: new Uint8Array(recolored) } : {});
      }
      else {
        const cacheKey = 'spotify-own-' + trackId;
        const cached = typeof $persistentStore !== 'undefined' && $persistentStore.read(cacheKey);
        const inject = (translated, ok) => {
          // 翻译失败时原文会被当中文注入并缓存，这首歌以后永远没中文；失败就原样放行、不缓存
          if (!ok || !translated.some((t, i) => t && t !== words[i])) {
            const recolored = nativeLyricsOut(top);
            return $done(recolored ? { body: new Uint8Array(recolored) } : {});
          }
          // 翻译默认打开、无弹窗：中文逐行拼原文下（正文+preview 卡），
          // 不写 alternatives，并去掉服务端 translationLanguages 语言菜单字段
          // （重复的语言代码字符串字段，菜单无简体中文且默认关闭，Kiss Me 实证）。
          const langCount = {};
          lf.forEach(f => {
            if (f.no > 10 && f.no !== 17 && f.wt === 2 && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(dec(f.data)))
              langCount[f.no] = (langCount[f.no] || 0) + 1;
          });
          const trByWord = {};
          words.forEach((w, i) => { if (w && translated[i] && !(w in trByWord)) trByWord[w] = translated[i]; });
          const newLyrics = [];
          const previewLinesOut = [];
          let li = 0;
          lf.forEach(f => {
            if (f.no === 9) return;
            if (f.no === 17) return; // 原生 preview 只有前5行，下面用全量双语行重写让卡片滚动
            if (langCount[f.no] >= 2) return;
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
                if (orig.trim() && !isCreditLine(orig, li - 1)) previewLinesOut.push(nl);
                return;
              }
              if (orig.trim() && !isCreditLine(orig, li - 1)) previewLinesOut.push(Array.from(f.data));
            }
            newLyrics.push(...f.raw);
          });
          previewLinesOut.forEach(nl => newLyrics.push(...fieldBytes(17, nl)));
          // 翻译注入同时改 colors 背景为官方 backgroundBase
          const recolored = rewriteNativeColors(top);
          const baseTop = recolored ? parseFields(new Uint8Array(recolored)) : top;
          const out = [];
          baseTop.forEach(f => out.push(...(f.no === 1 && f.wt === 2 ? fieldBytes(1, newLyrics) : f.raw)));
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
  }
} catch (e) {
  console.log('SpotifyOwn error: ' + e.message);
  // color-lyrics 原始非 200 时异常也不能放行 404 写负缓存
  if (trackId && status !== 200) { try { respondPlaceholder(''); } catch (e2) { $done({}); } }
  else $done({});
}
