// YouTube subtitle self-translate via Microsoft Edge translate endpoint
const url = $request.url;
if (/[?&]tlang=/.test(url) || /[?&]lang=zh/.test(url)) { $done({}); }
else {
  try {
    const data = JSON.parse($response.body);
    const events = data.events || [];
    const texts = [], idx = [];
    events.forEach((e,i)=>{
      if(e.segs){
        const t = e.segs.map(s=>s.utf8||'').join('').trim();
        if(t){ texts.push(t); idx.push(i); }
      }
    });
    if(!texts.length){ $done({}); }
    else {
      const batch = texts.slice(0,80);
      $httpClient.post({
        url: 'https://edge.microsoft.com/translate/translatetext?from=en&to=zh-Hans',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify(batch)
      }, (err, resp, data2)=>{
        if(err || !data2){ $done({}); return; }
        try{
          const tr = JSON.parse(data2);
          tr.forEach((item,k)=>{
            const txt = item.translations && item.translations[0] && item.translations[0].text;
            if(txt && idx[k] !== undefined) events[idx[k]].segs = [{utf8: txt}];
          });
          $done({body: JSON.stringify(data)});
        }catch(e){ $done({}); }
      });
    }
  } catch(e){ $done({}); }
}
