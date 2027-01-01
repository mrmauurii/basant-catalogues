"use strict";
/* MrBee — personal PWA companion. Catalogue: Boonie addon. Streams: user's own addons only. */
const BOONIE = "https://mrmauurii.github.io/basant-catalogues/manifest.json";
const CINEMETA = "https://v3-cinemeta.strem.io/meta";
const LS_ADDONS = "mrbee.addons.v1", LS_LIST = "mrbee.mylist.v1";
const $ = (s, r=document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const encId = id => encodeURIComponent(id).replace(/%3A/gi, ":");

let rows = [];            // {key,title,source,metas,ranked}
let allTitles = new Map();// id+type -> meta
let filter = "all";
let heroMeta = null, current = null, currentVideos = [], playerUrl = "";
let addons = load(LS_ADDONS, []);   // {url, base, name, logo, resources[], catalogs[], builtin?}
let myList = new Set(load(LS_LIST, []));

function load(k, d){ try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function save(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
function toast(msg){ const t=$("#toast"); t.textContent=msg; t.classList.remove("hidden"); clearTimeout(t._h); t._h=setTimeout(()=>t.classList.add("hidden"),2600); }

/* ---------- addon helpers ---------- */
function normaliseManifestUrl(raw){
  let u = String(raw||"").trim();
  if (u.startsWith("stremio://")) u = "https://" + u.slice(10);
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  const url = new URL(u);
  if (!/\/manifest\.json$/i.test(url.pathname)) url.pathname = url.pathname.replace(/\/?$/,"") + "/manifest.json";
  return url.toString();
}
const baseOf = manifestUrl => manifestUrl.replace(/\/manifest\.json(\?.*)?$/i, "");
function resourceNames(manifest){
  return (manifest.resources||[]).map(r => typeof r === "string" ? r : r.name).filter(Boolean);
}
async function fetchJSON(url, ms=15000){
  const c = new AbortController(), h = setTimeout(()=>c.abort(), ms);
  try { const r = await fetch(url, {signal:c.signal}); if(!r.ok) throw new Error("HTTP "+r.status); return await r.json(); }
  finally { clearTimeout(h); }
}
async function fetchAddon(manifestUrl, builtin=false){
  const url = normaliseManifestUrl(manifestUrl);
  const m = await fetchJSON(url);
  if (!m || !Array.isArray(m.catalogs)) throw new Error("Not a Stremio addon manifest");
  return { url, base: baseOf(url), name: m.name||"Addon", logo: m.logo||"", description: m.description||"",
           resources: resourceNames(m), catalogs: m.catalogs, builtin };
}
const streamAddons = () => addons.filter(a => a.resources.includes("stream"));

/* ---------- catalogue loading ---------- */
async function loadCatalog(addon, cat){
  const extra = (cat.extra||[]).find(e => e.isRequired);
  if (extra) return null; // e.g. search-only catalogs
  const data = await fetchJSON(`${addon.base}/catalog/${encodeURIComponent(cat.type)}/${encId(cat.id)}.json`);
  const metas = (data.metas||[]).filter(m => m && m.id && m.name);
  return { key: addon.base+"|"+cat.type+"|"+cat.id, title: cat.name||cat.id,
           source: addon.builtin ? "" : addon.name, metas,
           ranked: /top\s*10/i.test(cat.name||"") };
}
async function loadAll(){
  $("#status").textContent = "Loading your rows…";
  renderSkeletons();
  let boonie;
  try { boonie = await fetchAddon(BOONIE, true); }
  catch(e){ $("#status").textContent = "Couldn't reach Boonie catalogue. Check connection and pull to retry."; }
  const sources = [...(boonie?[boonie]:[]), ...addons];
  const jobs = sources.flatMap(a => (a.catalogs||[]).map(c => loadCatalog(a,c).catch(()=>null)));
  const settled = await Promise.all(jobs);
  rows = settled.filter(r => r && r.metas.length);
  allTitles = new Map();
  for (const r of rows) for (const m of r.metas) {
    const k = m.type+"|"+m.id;
    if (!allTitles.has(k)) allTitles.set(k, m);
  }
  $("#status").textContent = rows.length ? "" : "No rows loaded yet — add an addon or check your connection.";
  pickHero(); renderRows(); renderSearch();
}
function pickHero(){
  const pool = (rows.find(r=>/trending now/i.test(r.title)) || rows[0])?.metas || [];
  heroMeta = pool.find(m=>m.poster) || pool[0] || null;
  if (!heroMeta) return;
  $("#hero").style.backgroundImage = `url("${heroMeta.background||heroMeta.poster}")`;
  $("#heroTitle").textContent = heroMeta.name;
  $("#heroMeta").textContent = [heroMeta.releaseInfo, heroMeta.type==="series"?"Series":"Movie"].filter(Boolean).join(" · ");
  $("#heroDesc").textContent = heroMeta.description || "";
  syncListBtn($("#heroList"), heroMeta);
}

/* ---------- rendering ---------- */
function posterCard(m, rank){
  const b = document.createElement("button");
  b.className = "card-item"; b.type = "button";
  b.innerHTML = `<span class="poster-wrap">${rank?`<span class="rank">${rank}</span>`:""}
    ${m.poster?`<img loading="lazy" decoding="async" alt="" src="${esc(m.poster)}" onerror="this.remove()">`:""}
    <span class="badge">${esc(m.type||"")}</span></span>
    <span class="t">${esc(m.name)}</span><span class="y">${esc(m.releaseInfo||"")}</span>`;
  b.onclick = () => openDetail(m);
  return b;
}
function renderSkeletons(){
  $("#rows").innerHTML = [1,2,3].map(()=>`<div class="row"><h2>&nbsp;</h2><div class="rail">${"<div class='skel'></div>".repeat(6)}</div></div>`).join("");
}
function visibleMetas(metas){
  if (filter==="movie"||filter==="series") return metas.filter(m=>m.type===filter);
  if (filter==="mylist") return metas.filter(m=>myList.has(m.type+"|"+m.id));
  return metas;
}
function renderRows(){
  const wrap = $("#rows"); wrap.innerHTML = "";
  let shown = 0;
  for (const r of rows){
    const metas = visibleMetas(r.metas).slice(0, 60);
    if (!metas.length) continue;
    shown++;
    const sec = document.createElement("section"); sec.className="row";
    sec.innerHTML = `<h2>${esc(r.title)}${r.source?`<small>${esc(r.source)}</small>`:""}</h2>`;
    const rail = document.createElement("div"); rail.className="rail";
    metas.forEach((m,i)=>rail.append(posterCard(m, r.ranked && i<10 ? i+1 : 0)));
    sec.append(rail); wrap.append(sec);
  }
  if (!shown && rows.length) wrap.innerHTML = `<div class="empty">${filter==="mylist"?"Your list is empty — tap ＋ My List on any title.":"Nothing here for this filter."}</div>`;
}
function renderSearch(){
  const q = $("#searchInput").value.trim().toLowerCase();
  $("#searchClear").classList.toggle("hidden", !q);
  const grid = $("#searchGrid"); grid.innerHTML = "";
  if (!q){ $("#searchCount").textContent = allTitles.size ? `${allTitles.size} titles loaded — start typing.` : ""; $("#searchEmpty").classList.add("hidden"); return; }
  const hits = [...allTitles.values()].filter(m =>
    (m.name+" "+(m.description||"")+" "+(m.releaseInfo||"")).toLowerCase().includes(q)).slice(0,120);
  $("#searchCount").textContent = hits.length ? `${hits.length} result${hits.length>1?"s":""}` : "";
  $("#searchEmpty").classList.toggle("hidden", hits.length>0);
  hits.forEach(m=>grid.append(posterCard(m)));
}

/* ---------- My List ---------- */
const listKey = m => m.type+"|"+m.id;
function syncListBtn(btn, m){ if(btn&&m) btn.textContent = myList.has(listKey(m)) ? "✓ In My List" : "＋ My List"; }
function toggleList(m){
  const k=listKey(m);
  myList.has(k) ? myList.delete(k) : myList.add(k);
  save(LS_LIST,[...myList]); toast(myList.has(k)?"Added to My List":"Removed from My List");
  syncListBtn($("#heroList"),heroMeta); syncListBtn($("#dList"),current);
  if (filter==="mylist") renderRows();
}

/* ---------- detail ---------- */
async function openDetail(meta){
  current = {...meta}; currentVideos = [];
  const d = $("#detail"); d.classList.remove("hidden"); document.body.style.overflow="hidden";
  $(".detail-scroll").scrollTop = 0;
  $("#dHero").style.backgroundImage = `url("${meta.background||meta.poster||""}")`;
  $("#dTitle").textContent = meta.name;
  $("#dMeta").textContent = [meta.releaseInfo, meta.type==="series"?"Series":"Movie"].filter(Boolean).join(" · ");
  $("#dDesc").textContent = meta.description || "";
  $("#dTrailer").classList.add("hidden");
  $("#dEpisodes").classList.add("hidden");
  syncListBtn($("#dList"), current);
  setStreamsHint(meta.type==="series" ? "Pick an episode to see streams." : "");
  $("#streamList").innerHTML = "";
  if (meta.type!=="series") loadStreams(meta.type, meta.id, meta.name);

  // Richer meta from Cinemeta (CORS-open); fall back silently to catalogue data.
  if ((meta.type==="movie"||meta.type==="series") && /^tt\d+/.test(meta.id)){
    try {
      const data = await fetchJSON(`${CINEMETA}/${meta.type}/${encId(meta.id)}.json`, 12000);
      const m = data.meta; if (!m || current.id!==meta.id) return;
      current = {...current, ...m, type: meta.type};
      $("#dHero").style.backgroundImage = `url("${m.background||m.poster||meta.poster||""}")`;
      $("#dTitle").textContent = m.name || meta.name;
      $("#dMeta").textContent = [m.releaseInfo||m.year, m.runtime, m.imdbRating?("★ "+m.imdbRating):"", (m.genres||[]).slice(0,3).join(", ")].filter(Boolean).join(" · ");
      $("#dDesc").textContent = m.description || meta.description || "";
      const trailer = (m.trailers||[]).find(t=>t.source) || (m.trailerStreams||[])[0];
      if (trailer?.source){ const b=$("#dTrailer"); b.classList.remove("hidden");
        b.onclick=()=>window.open("https://www.youtube.com/watch?v="+encodeURIComponent(trailer.source),"_blank","noopener"); }
      if (meta.type==="series" && Array.isArray(m.videos) && m.videos.length) renderEpisodes(m.videos);
      else if (meta.type==="series") setStreamsHint("No episode list found — streams for the series id:");
      if (meta.type==="series" && !m.videos?.length) loadStreams("series", meta.id, meta.name);
    } catch { /* catalogue data already shown */ }
  }
}
function closeDetail(){ $("#detail").classList.add("hidden"); document.body.style.overflow=""; current=null; }

function renderEpisodes(videos){
  currentVideos = videos.filter(v=>v.id).sort((a,b)=>(a.season-b.season)||(a.episode-b.episode));
  const seasons = [...new Set(currentVideos.map(v=>v.season))];
  const sel = $("#seasonSel");
  sel.innerHTML = seasons.map(s=>`<option value="${s}">${s===0?"Specials":"Season "+s}</option>`).join("");
  sel.value = String(seasons.find(s=>s>0) ?? seasons[0]);
  $("#dEpisodes").classList.remove("hidden");
  const draw = () => {
    const list = $("#epList"); list.innerHTML="";
    for (const v of currentVideos.filter(v=>String(v.season)===sel.value)){
      const b=document.createElement("button"); b.className="ep"; b.type="button";
      b.innerHTML=`<span class="n">${esc(v.episode)}</span><span class="grow"><h4>${esc(v.title||v.name||("Episode "+v.episode))}</h4>
        <p>${esc([v.released?String(v.released).slice(0,10):"", v.overview||v.description||""].filter(Boolean).join(" · "))}</p></span><span>▶</span>`;
      b.onclick=()=>{ list.querySelectorAll(".ep").forEach(e=>e.classList.remove("sel")); b.classList.add("sel");
        loadStreams("series", v.id, `${current.name} S${v.season} E${v.episode}`);
        $("#dStreams").scrollIntoView({behavior:"smooth"}); };
      list.append(b);
    }
  };
  sel.onchange = draw; draw();
}

/* ---------- streams ---------- */
function setStreamsHint(t){ $("#streamsHint").textContent = t; }
async function loadStreams(type, id, label){
  $("#streamsTitle").textContent = "Streams" + (label ? " — " + label : "");
  const list = $("#streamList"); list.innerHTML = "";
  const providers = streamAddons();
  if (!providers.length){
    setStreamsHint("No stream addon yet. Add your own (e.g. TorBox) in the Addons tab, then come back.");
    return;
  }
  setStreamsHint("Asking " + providers.map(a=>a.name).join(", ") + "…");
  const results = await Promise.all(providers.map(async a => {
    try { const d = await fetchJSON(`${a.base}/stream/${encodeURIComponent(type)}/${encId(id)}.json`, 25000);
          return (d.streams||[]).map(s=>({...s, _addon:a.name})); }
    catch { return []; }
  }));
  const streams = results.flat();
  setStreamsHint(streams.length ? `${streams.length} stream${streams.length>1?"s":""} — tap to play.` : "No streams returned for this title/episode.");
  streams.slice(0,80).forEach(s=>list.append(streamRow(s)));
}
function streamUrl(s){
  if (s.url) return s.url;
  if (s.externalUrl) return s.externalUrl;
  if (s.infoHash) return "magnet:?xt=urn:btih:" + s.infoHash + (s.fileIdx!=null ? "" : "");
  if (s.ytId) return "https://www.youtube.com/watch?v=" + s.ytId;
  return "";
}
const playable = u => /^https?:/i.test(u) && /\.(mp4|m4v|webm|mov|m3u8)(\?|#|$)/i.test(u);
function streamRow(s){
  const url = streamUrl(s);
  const title = s.name || s.title || s._addon || "Stream";
  const detail = [s.title && s.title!==title ? s.title : "", s.description||"", s._addon].filter(Boolean).join("\n");
  const row = document.createElement("div"); row.className="stream";
  row.innerHTML = `<span class="play">▶</span><span class="grow"><h4>${esc(title)}</h4><p>${esc(detail)}</p></span>
    <span class="acts"><button data-a="open">Open</button><button data-a="copy">Copy</button></span>`;
  row.addEventListener("click", e => {
    const act = e.target.closest("button")?.dataset.a;
    if (!url){ toast("This stream has no direct link."); return; }
    if (act==="copy") return copyText(url);
    if (act==="open") return window.open(url,"_blank","noopener");
    if (playable(url)) openPlayer(url, title);
    else if (/^magnet:/i.test(url)) copyText(url, "Magnet copied — paste it in your torrent/player app.");
    else window.open(url,"_blank","noopener");
  });
  return row;
}
async function copyText(text, msg="Link copied"){
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { prompt("Copy this link:", text); }
}

/* ---------- player ---------- */
function openPlayer(url, title){
  playerUrl = url;
  $("#playerTitle").textContent = title || current?.name || "MrBee";
  $("#playerMsg").textContent = "";
  const v = $("#video"); v.src = url;
  $("#player").classList.remove("hidden"); document.body.style.overflow="hidden";
  v.play().catch(()=>{ $("#playerMsg").textContent = "Tap ▶ to play. If it won't play here, use Open / Copy for your player app."; });
}
function closePlayer(){
  const v=$("#video"); v.pause(); v.removeAttribute("src"); v.load();
  $("#player").classList.add("hidden"); if ($("#detail").classList.contains("hidden")) document.body.style.overflow="";
}

/* ---------- addons UI ---------- */
function renderAddons(){
  const wrap=$("#addonList"); wrap.innerHTML="";
  const boonieRow=document.createElement("div"); boonieRow.className="addon";
  boonieRow.innerHTML=`<span class="grow"><h3>🐝 Boonie <span class="pill">catalogue</span><span class="pill">built-in</span></h3><p>${esc(BOONIE)}</p></span>`;
  wrap.append(boonieRow);
  addons.forEach((a,i)=>{
    const el=document.createElement("div"); el.className="addon";
    el.innerHTML=`${a.logo?`<img alt="" src="${esc(a.logo)}" onerror="this.remove()">`:""}
      <span class="grow"><h3>${esc(a.name)} ${a.resources.map(r=>`<span class="pill">${esc(r)}</span>`).join("")}</h3><p>${esc(a.url)}</p></span>
      <button class="remove" type="button">Remove</button>`;
    el.querySelector(".remove").onclick=()=>{ addons.splice(i,1); save(LS_ADDONS,addons); renderAddons(); loadAll(); toast("Addon removed"); };
    wrap.append(el);
  });
}

/* ---------- navigation / wiring ---------- */
function showView(name){
  ["home","search","addons"].forEach(v=>$("#view-"+v).classList.toggle("hidden", v!==name));
  document.querySelectorAll("[data-view]").forEach(b=>b.classList.toggle("active", b.dataset.view===name));
  window.scrollTo({top:0});
  if (name==="search") setTimeout(()=>$("#searchInput").focus({preventScroll:true}),50);
}
document.querySelectorAll("[data-view]").forEach(b=>b.onclick=()=>showView(b.dataset.view));
$("#logoHome").onclick=e=>{e.preventDefault();showView("home");};
$("#filterChips").addEventListener("click",e=>{
  const chip=e.target.closest(".chip"); if(!chip) return;
  filter=chip.dataset.filter;
  document.querySelectorAll(".chip").forEach(c=>c.classList.toggle("active",c===chip));
  renderRows();
});
$("#heroPlay").onclick=()=>heroMeta&&openDetail(heroMeta);
$("#heroList").onclick=()=>heroMeta&&toggleList(heroMeta);
$("#dList").onclick=()=>current&&toggleList(current);
$("#detailClose").onclick=closeDetail;
$("#searchInput").addEventListener("input",renderSearch);
$("#searchClear").onclick=()=>{$("#searchInput").value="";renderSearch();$("#searchInput").focus();};
$("#playerClose").onclick=closePlayer;
$("#playerOpen").onclick=()=>playerUrl&&window.open(playerUrl,"_blank","noopener");
$("#playerCopy").onclick=()=>playerUrl&&copyText(playerUrl);
$("#video").addEventListener("error",()=>{ $("#playerMsg").textContent="This format can't play in the browser (often MKV/HEVC). Use Open / Copy for your player app."; });
document.addEventListener("keydown",e=>{ if(e.key==="Escape"){ if(!$("#player").classList.contains("hidden")) closePlayer(); else if(!$("#detail").classList.contains("hidden")) closeDetail(); }});
addEventListener("scroll",()=>$(".topbar").classList.toggle("solid",scrollY>40),{passive:true});

$("#addonForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const btn=$("#addonAdd"), msg=$("#addonMsg");
  btn.disabled=true; btn.textContent="Adding…"; msg.textContent="";
  try{
    const addon=await fetchAddon($("#addonUrl").value);
    if (addons.some(a=>a.url===addon.url)) { msg.textContent="Already added."; return; }
    addons.push(addon); save(LS_ADDONS,addons);
    $("#addonUrl").value=""; renderAddons();
    msg.textContent=`Added ${addon.name} (${addon.resources.join(", ")||"no resources"}). Reloading rows…`;
    await loadAll(); toast(addon.name+" added");
  }catch(err){
    msg.textContent="Couldn't add that addon — check the manifest URL is reachable and allows browser access (CORS). ("+err.message+")";
  }finally{ btn.disabled=false; btn.textContent="Add"; }
});

/* install prompt (Android/desktop; iOS uses Share → Add to Home Screen) */
let installEvent=null;
addEventListener("beforeinstallprompt",e=>{ e.preventDefault(); installEvent=e; $("#installBtn").classList.remove("hidden"); });
$("#installBtn").onclick=async()=>{ if(!installEvent) return; installEvent.prompt(); await installEvent.userChoice; installEvent=null; $("#installBtn").classList.add("hidden"); };

if ("serviceWorker" in navigator) addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));
renderAddons();
loadAll();
