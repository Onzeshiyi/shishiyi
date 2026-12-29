// YouTube subtitle self-translate (XML timedtext) via Microsoft Edge translate
// v2: translate ALL cues in chunks (v1 only did the first 60), decode/escape XML entities,
//     use the subtitle's own lang as source instead of assuming English.
const url = $request.url;
const langMatch = url.match(/[?&]lang=([a-zA-Z-]+)/);
const srcLang = langMatch ? langMatch[1] : 'en';
if (/[?&]tlang=/.test(url) || /^zh/i.test(srcLang)) { $done({}); }
else {
  let body = $response.body || '';
  const decode = s => s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
  const escape = s => s
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const clean = inner => decode(inner.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

  const texts = [];
  const re = /<p [^>]*>([\s\S]*?)<\/p>/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const t = clean(m[1]);
    if (t) texts.push(t);
  }
  if (!texts.length) { $done({}); }
  else {
    // Chunk by count and size so long videos fully translate within request limits.
    const chunks = [];
    let cur = [], curLen = 0;
    for (const t of texts) {
      if (cur.length >= 40 || (curLen + t.length > 4000 && cur.length)) {
        chunks.push(cur); cur = []; curLen = 0;
      }
      cur.push(t); curLen += t.length;
    }
    if (cur.length) chunks.push(cur);

    const results = new Array(chunks.length).fill(null);
    let next = 0, running = 0, finished = false;
    const finish = () => {
      if (finished) return; finished = true;
      const flat = [];
      chunks.forEach((c, ci) => {
        const tr = results[ci];
        c.forEach((orig, i) => {
          const item = tr && tr[i];
          const txt = item && item.translations && item.translations[0] && item.translations[0].text;
          flat.push(txt || null);
        });
      });
      let i = 0;
      const out = body.replace(/<p ([^>]*)>([\s\S]*?)<\/p>/g, (full, attrs, inner) => {
        if (!clean(inner)) return full;
        const txt = flat[i++];
        return txt ? '<p ' + attrs + '>' + escape(txt) + '</p>' : full;
      });
      $done({ body: out });
    };
    const launch = () => {
      while (running < 4 && next < chunks.length) {
        const ci = next++; running++;
        $httpClient.post({
          url: 'https://edge.microsoft.com/translate/translatetext?from=' +
               encodeURIComponent(srcLang) + '&to=zh-Hans',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(chunks[ci])
        }, (err, resp, data2) => {
          running--;
          if (!err && data2) {
            try { results[ci] = JSON.parse(data2); } catch (e) { /* keep originals for this chunk */ }
          }
          if (next >= chunks.length && running === 0) finish();
          else launch();
        });
      }
    };
    launch();
  }
}
