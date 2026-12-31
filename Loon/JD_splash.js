// 京东开屏清配置（自写）：只处理 start/startup 响应，兼容明文 JSON 与 Base64 编码 JSON。
// 思路借鉴公开插件「清配置源头」：开屏配置里没图，缓存素材也不会被展示。
// 素材域名拦截仍在 JD_splash.lpx；kelee 京东插件管其他页面，本脚本不碰。
(function () {
  var url = ($request && $request.url) || "";
  if (!/[?&]functionId=(start|startup)(&|$)/i.test(url)) { $done({}); return; }
  var body = $response && $response.body;
  if (!body || body.length > 2 * 1024 * 1024) { $done({}); return; }

  var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function b64decode(s) {
    s = s.replace(/[^A-Za-z0-9+/=]/g, "");
    var bytes = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      if (s[i] === "=") break;
      var v = B64.indexOf(s[i]); if (v < 0) continue;
      buf = (buf << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; bytes.push((buf >> bits) & 255); }
    }
    return bytes;
  }
  function b64encode(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i += 3) {
      var a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
      out += B64[a >> 2];
      out += B64[((a & 3) << 4) | ((b || 0) >> 4)];
      out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c || 0) >> 6)];
      out += c === undefined ? "=" : B64[c & 63];
    }
    return out;
  }
  function utf8decode(bytes) {
    var s = "", i = 0;
    while (i < bytes.length) {
      var a = bytes[i];
      if (a < 128) { s += String.fromCharCode(a); i++; }
      else if ((a & 224) === 192) { s += String.fromCharCode(((a & 31) << 6) | (bytes[i + 1] & 63)); i += 2; }
      else if ((a & 240) === 224) { s += String.fromCharCode(((a & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63)); i += 3; }
      else {
        var cp = ((a & 7) << 18) | ((bytes[i + 1] & 63) << 12) | ((bytes[i + 2] & 63) << 6) | (bytes[i + 3] & 63);
        cp -= 65536; s += String.fromCharCode(55296 + (cp >> 10), 56320 + (cp & 1023)); i += 4;
      }
    }
    return s;
  }
  function utf8encode(s) {
    var bytes = [];
    for (var i = 0; i < s.length; i++) {
      var cp = s.charCodeAt(i);
      if (cp >= 55296 && cp <= 56319 && i + 1 < s.length) {
        var lo = s.charCodeAt(i + 1);
        if (lo >= 56320 && lo <= 57343) { cp = 65536 + ((cp - 55296) << 10) + (lo - 56320); i++; }
      }
      if (cp < 128) bytes.push(cp);
      else if (cp < 2048) bytes.push(192 | (cp >> 6), 128 | (cp & 63));
      else if (cp < 65536) bytes.push(224 | (cp >> 12), 128 | ((cp >> 6) & 63), 128 | (cp & 63));
      else bytes.push(240 | (cp >> 18), 128 | ((cp >> 12) & 63), 128 | ((cp >> 6) & 63), 128 | (cp & 63));
    }
    return bytes;
  }

  var obj = null, encoded = false;
  try { obj = JSON.parse(body); } catch (e) { obj = null; }
  if (!obj || typeof obj !== "object") {
    try {
      var text = utf8decode(b64decode(body.trim()));
      obj = JSON.parse(text);
      encoded = true;
    } catch (e) { $done({}); return; }
  }
  if (!obj || typeof obj !== "object") { $done({}); return; }

  var changed = false;
  function clean(node, depth) {
    if (!node || typeof node !== "object" || depth > 6) return;
    if (Array.isArray(node)) { node.forEach(function (x) { clean(x, depth + 1); }); return; }
    Object.keys(node).forEach(function (k) {
      var lk = k.toLowerCase();
      if (lk === "images" && Array.isArray(node[k]) && node[k].length) { node[k] = []; changed = true; }
      else if (lk === "showtimesdaily" && node[k]) { node[k] = 0; changed = true; }
      else if (/splash|startimage|openscreen|bootad/.test(lk)) { delete node[k]; changed = true; }
      else clean(node[k], depth + 1);
    });
  }
  clean(obj, 0);
  if (!changed) { $done({}); return; }
  var out = JSON.stringify(obj);
  $done({ body: encoded ? b64encode(utf8encode(out)) : out });
})();
