// YouTube subtitle self-translate (XML timedtext) via Microsoft Edge translate
const url = $request.url;
if (/[?&]tlang=/.test(url) || /[?&]lang=zh/.test(url)) { $done({}); }
else {
  let body = $response.body || '';
  const re = /<p [^>]*>([\s\S]*?)<\/p>/g;
  const texts = []; let m;
  while ((m = re.exec(body)) !== null) {
    const t = m[1].replace(/<[^>]+>/g,'').replace(/\n/g,' ').trim();
    if (t) texts.push(t);
  }
  if (!texts.length) { $done({}); }
  else {
    const batch = texts.slice(0, 60);
    $httpClient.post({
      url: 'https://edge.microsoft.com/translate/translatetext?from=en&to=zh-Hans',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify(batch)
    }, (err, resp, data2) => {
      if (err || !data2) { $done({}); return; }
      try {
        const tr = JSON.parse(data2);
        let i = 0;
        body = body.replace(/<p ([^>]*)>([\s\S]*?)<\/p>/g, (full, attrs, inner) => {
          const t = inner.replace(/<[^>]+>/g,'').replace(/\n/g,' ').trim();
          if (!t) return full;
          const item = tr[i++];
          const txt = item && item.translations && item.translations[0] && item.translations[0].text;
          return txt ? '<p ' + attrs + '>' + txt + '</p>' : full;
        });
        $done({body: body});
      } catch(e) { $done({}); }
    });
  }
}
