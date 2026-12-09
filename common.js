/* โค้ดกลางที่ใช้ร่วมกันทั้ง index.html และ admin.html */
(function () {
  var C = window.POTTER_CONFIG || {};
  var sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
  var BUCKET = "potter-images", cache = {}, last = {};
  var EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

  async function sha(s) {
    var b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return Array.from(new Uint8Array(b)).map(function (x) { return x.toString(16).padStart(2, "0"); }).join("").slice(0, 40);
  }
  // อัปโหลดรูป base64 ขึ้น Storage แล้วคืน URL (ชื่อไฟล์ = hash จึงไม่อัปซ้ำ)
  async function upImg(uri) {
    if (cache[uri]) return cache[uri];
    var m = /^data:(image\/[\w.+-]+);base64,/.exec(uri), ext = m && EXT[m[1]];
    if (!ext) return uri;
    var path = "img/" + (await sha(uri)) + "." + ext;
    var blob = await (await fetch(uri)).blob();
    var r = await sb.storage.from(BUCKET).upload(path, blob, { upsert: true, contentType: m[1], cacheControl: "31536000" });
    if (r.error) throw r.error;
    return (cache[uri] = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
  }
  // เดินทั้งโครงข้อมูล แทนที่ data:image/... ด้วย URL
  async function walk(o, tick) {
    if (!o || typeof o !== "object") return;
    for (var k of Object.keys(o)) {
      var v = o[k];
      if (typeof v === "string" && v.indexOf("data:image/") === 0) { o[k] = await upImg(v); if (tick) tick(); }
      else if (v && typeof v === "object") await walk(v, tick);
    }
  }
  async function session() { return (await sb.auth.getSession()).data.session; }
  async function profile() {
    var s = await session(); if (!s) return null;
    var r = await sb.from("profiles").select("id,email,role").eq("id", s.user.id).maybeSingle();
    return r.data || { id: s.user.id, email: s.user.email, role: "user" };
  }
  async function loadGames() {
    var r = await sb.from("games").select("id,position,data").order("position");
    if (r.error) throw r.error;
    return r.data.map(function (x) { var d = x.data; d.id = x.id; return d; });
  }
  function setLast(gs) { last = {}; gs.forEach(function (g, i) { last[g.id] = JSON.stringify(g) + "|" + i; }); }
  // บันทึกเฉพาะเกมที่เปลี่ยน + ลบเกมที่หายไป (เซิร์ฟเวอร์เช็กสิทธิ์ admin ผ่าน RLS)
  async function saveGames(gs, tick) {
    for (var g of gs) await walk(g, tick);
    var rows = [], keep = {};
    gs.forEach(function (g, i) {
      if (!g.id) g.id = crypto.randomUUID();
      keep[g.id] = 1;
      var j = JSON.stringify(g) + "|" + i;
      if (last[g.id] !== j) rows.push({ id: g.id, position: i, data: g, _j: j });
    });
    if (rows.length) {
      var r = await sb.from("games").upsert(rows.map(function (x) { return { id: x.id, position: x.position, data: x.data }; }));
      if (r.error) throw r.error;
      rows.forEach(function (x) { last[x.id] = x._j; });
    }
    var gone = Object.keys(last).filter(function (id) { return !keep[id]; });
    if (gone.length) {
      var d = await sb.from("games").delete().in("id", gone);
      if (d.error) throw d.error;
      gone.forEach(function (id) { delete last[id]; });
    }
  }
  window.P = { sb: sb, session: session, profile: profile, loadGames: loadGames, saveGames: saveGames, setLast: setLast, walk: walk };
})();
