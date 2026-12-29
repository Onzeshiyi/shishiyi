// YouTube subtitle self-translate: intercept timedtext response, translate via Google GTX free endpoint
// Only for original-language tracks; skips already-Chinese
const url = $request.url;
if (/[?&]tlang=/.test(url)) { $done({}); }
else if (/[?&]lang=zh/.test(url)) { $done({}); }
else {
  let body = $response.body;
  try {
    const data = JSON.parse(body);
    const events = data.events || [];
    const texts = [];
    const idx = [];
    events.forEach((e,i)=>{
      if(e.segs){
        const t = e.segs.map(s=>s.utf8||'').join('').trim();
        if(t){ texts.push(t); idx.push(i); }
      }
    });
    if(!texts.length){ $done({}); }
    else {
      // batch translate with separator
      const joined = texts.join('\n');
      const api = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=' + encodeURIComponent(joined.slice(0,4500));
      $httpClient.get(api, (err, resp, data2)=>{
        if(err || !data2){ $done({}); return; }
        try{
          const tr = JSON.parse(data2);
          const out = tr[0].map(x=>x[0]).join('');
          const lines = out.split('\n');
          idx.forEach((ei,k)=>{
            if(lines[k]) events[ei].segs = [{utf8: lines[k]}];
          });
          $done({body: JSON.stringify(data)});
        }catch(e){ $done({}); }
      });
    }
  } catch(e){ $done({}); }
}
