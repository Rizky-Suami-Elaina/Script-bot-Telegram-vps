"use strict";

// Menu Downloader — semua 28 fitur downloader dari Elaina-MD2 (plugins/downloader-*),
// dipetakan ke perintah di bot ini (Telegram + WhatsApp, handler ini dipakai keduanya).
// Mesin unduh utama: yt-dlp + ffmpeg (services/downloader.js).
// - Link video/sosmed langsung -> yt-dlp (YouTube teruji jalan di cloud ini).
// - Spotify / Apple Music -> cari judul lewat API publik, audio dari YouTube (ytsearch).
// - PlayTikTok / Wattpad / Pixiv / Pinterest / MoeWalls / Nekopoi -> API/scraper publik,
//   sudah dites satu per satu pada 2026-11-24 (lihat catatan di tiap fungsi).
// - File host (GDrive/MediaFire/Terabox/PixelDrain/Kraken/Sfile) -> resolver sendiri,
//   karena yt-dlp TIDAK punya extractor untuk mereka (kecuali GDrive).
// Batasan yang masih ada di cloud ini (bukan di kode): IP proxy diblokir TikTok &
// Instagram, dan instagramsave.com tidak bisa dijangkau — jadi IG Story/Highlight
// dan TikTok via yt-dlp akan gagal di sini, tapi jalannya normal di VPS biasa.
// Semua fungsi memakai global fetch (ikut proxy), bukan https.get langsung.

const dl = require("../services/downloader");
const fs = require("fs");
const os = require("os");
const path = require("path");

const URL_RE = /https?:\/\/\S+/i;
const SOSMED_RE = /(youtube\.com|youtu\.be|tiktok\.com|vt\.tiktok|vm\.tiktok|instagram\.com|facebook\.com|fb\.watch|x\.com|twitter\.com|dailymotion\.com|vimeo\.com|twitch\.tv|capcut\.com|snackvideo|spotify\.com|drive\.google\.com|mediafire\.com|terabox\.com|pixeldrain\.com|sfile\.mobi|krakenfiles\.com|pinterest\.|pixiv\.net|threads\.net)/i;
const TMP = process.env.DL_TMP || path.join(os.tmpdir(), "wa-tg-dl");

// key, label, perintah, contoh, audio?, cara pakai
const PLATFORMS = [
  { key: "ytv", label: "YouTube Video", cmds: ["/ytv", "/ytmp4"], example: "/ytv https://youtu.be/xxxx", asMp3: false, desc: "Unduh video YouTube (MP4)." },
  { key: "yta", label: "YouTube MP3", cmds: ["/yta", "/ytmp3"], example: "/yta https://youtu.be/xxxx", asMp3: true, desc: "Unduh audio YouTube (MP3)." },
  { key: "tiktok", label: "TikTok", cmds: ["/tiktok", "/tt"], example: "/tiktok https://vt.tiktok.com/xxxx", asMp3: false, desc: "Unduh video TikTok tanpa watermark." },
  { key: "ttimg", label: "TikTok Foto", cmds: ["/ttimg", "/tiktokimg"], example: "/ttimg https://vt.tiktok.com/xxxx", asMp3: false, desc: "Unduh foto/slide TikTok." },
  { key: "playtiktok", label: "Play TikTok (cari)", cmds: ["/playtiktok"], example: "/playtiktok kucing lucu", asMp3: false, search: true, desc: "Cari video TikTok dari kata kunci, unduh hasil pertama." },
  { key: "ig", label: "Instagram", cmds: ["/ig", "/igdl", "/instagram"], example: "/ig https://www.instagram.com/p/xxxx/", asMp3: false, desc: "Unduh foto/video Instagram dari link." },
  { key: "igstory", label: "IG Story", cmds: ["/igstory"], example: "/igstory username", asMp3: false, user: true, desc: "Unduh story Instagram dari username." },
  { key: "ighighlight", label: "IG Highlight", cmds: ["/ighighlight", "/igsorotan"], example: "/ighighlight username", asMp3: false, user: true, desc: "Unduh highlight/sorotan Instagram dari username." },
  { key: "fb", label: "Facebook", cmds: ["/facebook", "/fb"], example: "/fb https://www.facebook.com/xxxx", asMp3: false, desc: "Unduh video Facebook dari link." },
  { key: "twitter", label: "Twitter / X", cmds: ["/twitter", "/x", "/twdown"], example: "/x https://x.com/xxxx/status/xxxx", asMp3: false, desc: "Unduh video Twitter/X dari link." },
  { key: "threads", label: "Threads", cmds: ["/threads", "/threadsdl"], example: "/threads https://www.threads.net/xxxx", asMp3: false, desc: "Unduh video Threads dari link." },
  { key: "capcut", label: "CapCut", cmds: ["/capcut"], example: "/capcut https://www.capcut.com/t/xxxx", asMp3: false, desc: "Unduh template/video CapCut dari link." },
  { key: "spotify", label: "Spotify", cmds: ["/spotify", "/spotifydl"], example: "/spotify https://open.spotify.com/track/xxxx", asMp3: true, search: true, desc: "Unduh lagu Spotify sebagai MP3 (judul dicari, audio dari YouTube). Bisa juga pakai judul lagu." },
  { key: "applemusic", label: "Apple Music", cmds: ["/applemusic"], example: "/applemusic judul lagu", asMp3: true, search: true, desc: "Cari lagu di Apple Music, unduh sebagai MP3." },
  { key: "gdrive", label: "Google Drive", cmds: ["/gdrive"], example: "/gdrive https://drive.google.com/file/d/xxxx/view", asMp3: false, file: true, desc: "Unduh file dari link Google Drive." },
  { key: "mediafire", label: "MediaFire", cmds: ["/mediafire", "/mf"], example: "/mf https://www.mediafire.com/file/xxxx", asMp3: false, file: true, desc: "Unduh file dari link MediaFire." },
  { key: "terabox", label: "Terabox", cmds: ["/terabox", "/teraboxdl", "/teradl"], example: "/terabox https://www.terabox.com/xxxx", asMp3: false, file: true, desc: "Unduh file dari link Terabox." },
  { key: "pixeldrain", label: "PixelDrain", cmds: ["/pixeldrain", "/pd"], example: "/pd https://pixeldrain.com/u/xxxx", asMp3: false, file: true, desc: "Unduh file dari link PixelDrain." },
  { key: "krakendl", label: "KrakenFiles", cmds: ["/krakendl", "/krakendownload"], example: "/krakendl https://krakenfiles.com/view/xxxx", asMp3: false, file: true, desc: "Unduh file dari link KrakenFiles." },
  { key: "sfile", label: "Sfile", cmds: ["/sfile"], example: "/sfile down https://sfile.mobi/xxxx", asMp3: false, file: true, search: true, desc: "Cari file: /sfile search <kata kunci>. Unduh: /sfile down <url>." },
  { key: "pinterest", label: "Pinterest", cmds: ["/pinterest2", "/pin2"], example: "/pin2 kucing", asMp3: false, search: true, desc: "Cari gambar Pinterest dari kata kunci (maks 5 gambar)." },
  { key: "pixiv", label: "Pixiv", cmds: ["/pixiv", "/pixivdl"], example: "/pixiv kucing", asMp3: false, search: true, desc: "Cari gambar Pixiv dari kata kunci (maks 3 gambar)." },
  { key: "wattpad", label: "Wattpad", cmds: ["/wattpadsearch", "/wattpads", "/wattpadlist", "/wattpadread"], example: "/wattpadsearch judul cerita", asMp3: false, search: true, desc: "Cari cerita Wattpad, tampilkan 5 hasil teratas beserta linknya." },
  { key: "moewalls", label: "MoeWalls", cmds: ["/moewalls"], example: "/moewalls anime", asMp3: false, search: true, desc: "Cari wallpaper bergerak MoeWalls dari kata kunci, unduh sebagai video MP4." },
  { key: "nekopoi", label: "Nekopoi", cmds: ["/nekopoi", "/nekopoisearch", "/nekopois"], example: "/nekopoi shoujo ramune", asMp3: false, search: true, desc: "Cari serial Nekopoi, pilih episode dari tombol, videonya langsung dikirim." },
  { key: "fetch", label: "Fetch Link", cmds: ["/fetch"], example: "/fetch https://contoh.com/file.mp4", asMp3: false, file: true, desc: "Unduh file apa pun dari link langsung." },
];

function findPlatform(cmd) {
  const c = String(cmd || "").toLowerCase();
  return PLATFORMS.find((p) => p.cmds.includes(c)) || null;
}
const DL_PENDING = new Map();
const DL_PENDING_TTL = 10 * 60 * 1000;
function setDlPending(userId, key) { DL_PENDING.set(userId, { key, at: Date.now() }); }
function getDlPending(userId) {
  const p = DL_PENDING.get(userId);
  if (!p) return null;
  if (Date.now() - p.at > DL_PENDING_TTL) { DL_PENDING.delete(userId); return null; }
  return p;
}
function clearDlPending(userId) { DL_PENDING.delete(userId); }
function dlPrompt(p) {
  if (p.key === "sfile") return "📄 Sfile\n\nKirim link file untuk mengunduh, atau kata kunci untuk mencari.\nContoh unduh: https://sfile.mobi/xxxx\nContoh cari: kata kunci file\n\n(Ketik /batal untuk membatalkan.)";
  if (p.user) return "👤 " + p.label + "\n\nKirim username Instagram-nya.\nContoh: " + p.example + "\n\n(Ketik /batal untuk membatalkan.)";
  if (p.search) return "🔍 " + p.label + "\n\nKirim judul / kata kuncinya.\nContoh: " + p.example + "\n\n(Ketik /batal untuk membatalkan.)";
  return "⬇️ " + p.label + "\n\nKirim link-nya.\nContoh: " + p.example + "\n\n(Ketik /batal untuk membatalkan.)";
}
function findSosmedUrl(text) {
  const m = (text || "").match(URL_RE);
  if (m && SOSMED_RE.test(m[0])) return m[0];
  return null;
}
async function fetchJson(url, timeoutMs = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
async function downloadToTmp(url, name) {
  fs.mkdirSync(TMP, { recursive: true });
  const dest = path.join(TMP, name);
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error("unduh gambar gagal (" + r.status + ")");
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(dest, buf);
  return dest;
}
async function progressStart(ctx, label) {
  const canEdit = typeof ctx.editMessage === "function";
  let msgId = null;
  let lastPct = -1;
  let lastEdit = 0;
  const send = async (text) => {
    try {
      const m = await ctx.reply({ noBack: true, text });
      if (m && m.message_id) msgId = m.message_id;
    } catch {}
  };
  await send("⏳ " + label + " — 0%");
  if (!msgId) await send("⏳ " + label + "...");
  return {
    update(pct) {
      const p = Math.max(0, Math.min(100, Math.floor(Number(pct) || 0)));
      if (!canEdit || !msgId || p === lastPct) return;
      const now = Date.now();
      if (p < 100 && now - lastEdit < 1500) return;
      lastPct = p;
      lastEdit = now;
      ctx.editMessage(msgId, "⏳ " + label + " — " + p + "%").catch(() => {});
    },
    async finish(text) {
      if (canEdit && msgId) {
        try { await ctx.editMessage(msgId, text); return; } catch {}
      }
      await ctx.reply(text);
    },
  };
}
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" };
async function fetchText(url, timeoutMs = 30000, extraHeaders = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { ...UA, ...extraHeaders }, signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}
function runFfmpeg(args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const { execFile } = require("child_process");
    execFile("ffmpeg", args, { timeout: timeoutMs }, (err) => err ? reject(err) : resolve());
  });
}
function absUrl(u, base) {
  if (!u) return null;
  if (u.startsWith("//")) return "https:" + u;
  if (u.startsWith("/")) return new URL(u, base).href;
  return u;
}

// ---------------------------------------------------------------------------
// NEKOPOI — alur: /nekopoi <judul> -> cari serial -> tombol daftar episode ->
// ketuk episode -> kirim videonya (metode tonton dulu, baru link download).
// Metode tonton: halaman episode punya 3 server stream (playmogo x2, stmpoi);
// video diambil lewat yt-dlp (dengan impersonate, karena servernya pakai
// Cloudflare). Kalau stream gagal, fallback ke link download per kualitas
// (Pixeldrain -> GoFile -> Mp4Upload -> Mirror) yang disembunyikan di balik
// shortlink ouo.io. Telegram membatasi file bot 50 MB, jadi video di atas
// 48 MB dipotong jadi beberapa bagian dengan ffmpeg lalu dikirim berurutan.
// ---------------------------------------------------------------------------
const NEKO_STORE = new Map(); // id -> { title, episodes, ts }
const NEKO_TTL_MS = 30 * 60 * 1000;
const TG_VIDEO_LIMIT = 48 * 1024 * 1024;
function nekoStorePut(title, episodes) {
  const id = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  NEKO_STORE.set(id, { title, episodes, ts: Date.now() });
  for (const [k, v] of NEKO_STORE) if (Date.now() - v.ts > NEKO_TTL_MS) NEKO_STORE.delete(k);
  return id;
}
function nekoStoreGet(id) {
  const v = NEKO_STORE.get(id);
  if (!v || Date.now() - v.ts > NEKO_TTL_MS) { NEKO_STORE.delete(id); return null; }
  return v;
}
// Label pendek tombol episode: "Ep 8" dari judul, kalau tidak ketemu pakai nomor urut.
function shortEpLabel(title, idx) {
  const m = String(title || "").match(/episode\s*(\d+)/i) || String(title || "").match(/\bEp\.?\s*(\d+)/i);
  return m ? "Ep " + m[1] : "Ep " + (idx + 1);
}
async function nekoSearch(q) {
  const html = await fetchText("https://nekopoi.care/?s=" + encodeURIComponent(q));
  const block = html.split("nk-search-results")[1] || "";
  const thumb = (block.match(/background-image:\s*url\('([^']+)'\)/) || [])[1] || "";
  const items = [...block.matchAll(/<li>[\s\S]{0,900}?<a[^>]+href="([^"]+)"[^>]*>[\s\S]{0,600}?<h2[^>]*>([^<]+)<\/h2>/g)]
    .map((m) => ({ url: m[1], title: m[2].trim() }))
    .filter((x) => x.title);
  return { items, thumb };
}
// Daftar episode dari halaman serial (bagian "Daftar Episode", kartu .nk-episode-card).
async function nekoSeriesEpisodes(seriesUrl) {
  const html = await fetchText(seriesUrl);
  const idx = html.indexOf("Daftar Episode");
  const seg = idx >= 0 ? html.slice(idx) : html;
  const eps = [...seg.matchAll(/<a[^>]+href="([^"]+)"[^>]*class="[^"]*nk-episode-card[^"]*"[^>]*>[\s\S]{0,800}?<span[^>]*class="[^"]*nk-episode-card-title[^"]*"[^>]*>([^<]{2,140})</g)]
    .map((m) => ({ url: m[1], title: m[2].trim() }));
  const seen = new Set();
  return eps.filter((e) => e.url && !seen.has(e.url) && seen.add(e.url));
}
// Link tonton (iframe stream) dari halaman episode: Server 1/2 playmogo, Server 3 stmpoi.
function nekoEpisodeStreams(epHtml) {
  const frames = [...epHtml.matchAll(/<iframe[^>]+src="([^"]+)"/g)].map((m) => m[1])
    .filter((u) => /playmogo\.com|stmpoi\.com/i.test(u));
  return [...new Set(frames)];
}
// Link download per kualitas dari halaman episode (nama host + shortlink ouo.io).
function nekoEpisodeDownloads(epHtml) {
  const rows = [...epHtml.matchAll(/class="[^"]*(?:nk-download-row|liner)[^"]*"[\s\S]{0,2000}?<\/div>\s*<\/div>/g)].map((m) => m[0]);
  return rows.map((row) => {
    const name = (row.match(/class="[^"]*(?:nk-download-name|name)[^"]*"[^>]*>([^<]+)</) || [])[1] || "";
    const links = [...row.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([^<]{1,40})</g)]
      .map((m) => ({ url: m[1], name: m[2].trim() })).filter((l) => l.url);
    return { quality: name.trim(), links };
  }).filter((g) => g.links.length);
}
const NEKO_GENRE_LIST_URL = "https://nekopoi.care/genre-list/";
const NEKO_GENRE_BASE = "https://nekopoi.care/genres/";
const NEKO_GENRE_STORE = new Map();
let NEKO_GENRE_LIST_CACHE = { items: [], ts: 0 };
function nekoDecode(s) {
  return String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
function nekoGenreStorePut(slug, name) {
  const id = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  NEKO_GENRE_STORE.set(id, { slug, name, pages: new Map(), last: 1, ts: Date.now() });
  for (const [k, v] of NEKO_GENRE_STORE) if (Date.now() - v.ts > NEKO_TTL_MS) NEKO_GENRE_STORE.delete(k);
  return id;
}
function nekoGenreStoreGet(id) {
  const v = NEKO_GENRE_STORE.get(id);
  if (!v || Date.now() - v.ts > NEKO_TTL_MS) { NEKO_GENRE_STORE.delete(id); return null; }
  return v;
}
async function nekoGenreList() {
  if (NEKO_GENRE_LIST_CACHE.items.length && Date.now() - NEKO_GENRE_LIST_CACHE.ts < 60 * 60 * 1000) return NEKO_GENRE_LIST_CACHE.items;
  const html = await fetchText(NEKO_GENRE_LIST_URL);
  const items = [...html.matchAll(/<a[^>]+href="(?:https?:\/\/nekopoi\.care)?\/genres\/([a-z0-9-]+)\/"[^>]*>([\s\S]{0,200}?)<\/a>/gi)]
    .map((m) => ({ slug: m[1], name: nekoDecode(m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()) }))
    .filter((x) => x.name);
  const seen = new Set();
  const uniq = items.filter((x) => !seen.has(x.slug) && seen.add(x.slug));
  if (uniq.length) NEKO_GENRE_LIST_CACHE = { items: uniq, ts: Date.now() };
  return uniq;
}
function nekoImgFromWindow(win) {
  const tags = [...win.matchAll(/<img[^>]*>/gi)].map((x) => x[0]);
  for (let i = tags.length - 1; i >= 0; i--) {
    const d = tags[i].match(/(?:data-lazy-src|data-src)="([^"]+)"/i) || tags[i].match(/src="([^"]+)"/i);
    if (d && d[1] && !/^data:/i.test(d[1])) return d[1];
  }
  const b = win.match(/background-image:\s*url\(['"]?([^'")]+)['"]?\)/i);
  return b ? b[1] : "";
}
function nekoGenreCollect(html, re, out, seen) {
  let m;
  while ((m = re.exec(html))) {
    const url = absUrl(m[1], "https://nekopoi.care/");
    const title = nekoDecode(m[2]).trim();
    if (!url || !title) continue;
    if (!/nekopoi\.care/i.test(url)) continue;
    const pathPart = url.replace(/^https?:\/\/[^/]+/i, "");
    if (!pathPart || pathPart === "/") continue;
    if (/\/(genres?|genre-list|page|search|category|tag|wp-)\//i.test(url)) continue;
    if (/episode/i.test(url)) continue;
    if (seen.has(url) || seen.has("t:" + title.toLowerCase())) continue;
    seen.add(url);
    seen.add("t:" + title.toLowerCase());
    const before = html.slice(Math.max(0, m.index - 2500), m.index);
    const after = html.slice(m.index + m[0].length, m.index + m[0].length + 800);
    let thumb = nekoImgFromWindow(m[0]) || nekoImgFromWindow(before) || nekoImgFromWindow(after);
    thumb = thumb ? absUrl(thumb, "https://nekopoi.care/") : "";
    if (thumb && /^data:/i.test(thumb)) thumb = "";
    out.push({ url, title, thumb });
  }
}
function nekoGenreItems(html) {
  const out = [];
  const seen = new Set();
  nekoGenreCollect(html, /<a[^>]+href="([^"]+)"[^>]*>(?:(?!\/a[\s>])[\s\S]){0,600}?<h2[^>]*>([^<]{2,120})<\/h2>/gi, out, seen);
  if (!out.length) nekoGenreCollect(html, /<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([^<]{2,120})<\/a>\s*<\/h2>/gi, out, seen);
  return out;
}
function nekoGenreLastPage(html) {
  const pages = [...html.matchAll(/\/page\/(\d+)\//g)].map((m) => parseInt(m[1], 10)).filter((n) => n > 0);
  return pages.length ? Math.max(...pages) : 1;
}
async function nekoGenrePage(slug, sitePage) {
  const url = NEKO_GENRE_BASE + slug + "/" + (sitePage > 1 ? "page/" + sitePage + "/" : "");
  const html = await fetchText(url);
  return { items: nekoGenreItems(html), last: nekoGenreLastPage(html) };
}
async function nekoGenreListPage(ctx, page) {
  const { reply } = ctx;
  let genres = [];
  try { genres = await nekoGenreList(); } catch (e) { return reply("Gagal ambil daftar genre: " + String(e.message || e).slice(0, 100)); }
  if (!genres.length) return reply("Daftar genre kosong. Coba lagi nanti.");
  const perPage = 20;
  const totalPages = Math.ceil(genres.length / perPage);
  const p = Math.min(Math.max(0, page), totalPages - 1);
  const slice = genres.slice(p * perPage, p * perPage + perPage);
  const rows = [];
  for (let i = 0; i < slice.length; i += 2) {
    const row = [{ text: slice[i].name, data: "nekog:" + slice[i].slug }];
    if (slice[i + 1]) row.push({ text: slice[i + 1].name, data: "nekog:" + slice[i + 1].slug });
    rows.push(row);
  }
  const nav = [];
  if (p > 0) nav.push({ text: "⬅️ Prev", data: "nekogenres:" + (p - 1) });
  if (p < totalPages - 1) nav.push({ text: "Next ➡️", data: "nekogenres:" + (p + 1) });
  if (nav.length) rows.push(nav);
  rows.push([{ text: "⬅️ Kembali ke Menu", data: "menu:back:2" }]);
  return reply({ text: "Daftar Genre Nekopoi (" + genres.length + " genre) — halaman " + (p + 1) + "/" + totalPages + ". Pilih satu genre:", buttons: rows });
}
async function nekoGenreOpen(ctx, slug) {
  const { reply } = ctx;
  const cached = NEKO_GENRE_LIST_CACHE.items.find((g) => g.slug === slug);
  const name = cached ? cached.name : slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  let first = null;
  try { first = await nekoGenrePage(slug, 1); } catch (e) { return reply("Gagal buka genre " + name + ": " + String(e.message || e).slice(0, 100)); }
  if (!first.items.length) return reply("Genre " + name + " belum ada serialnya.");
  const id = nekoGenreStorePut(slug, name);
  const st = NEKO_GENRE_STORE.get(id);
  st.pages.set(1, first.items);
  st.last = first.last;
  await reply("Genre " + name + " — mengirim 5 serial pertama...");
  return nekoGenreSendPage(ctx, id, 0);
}
async function nekoGenreSendPage(ctx, storeId, botPage) {
  const { reply, replyFile } = ctx;
  const st = nekoGenreStoreGet(storeId);
  if (!st) return reply("Pilihan genre sudah kedaluwarsa (berlaku 30 menit). Buka lagi dari /nekopoi lalu Daftar Genre.");
  const sitePage = Math.floor(botPage / 2) + 1;
  const start = (botPage % 2) * 5;
  if (sitePage > st.last) return reply("Ini sudah yang terakhir untuk genre " + st.name + ".");
  let items = st.pages.get(sitePage);
  if (!items) {
    let r = null;
    try { r = await nekoGenrePage(st.slug, sitePage); } catch (e) { return reply("Gagal ambil halaman genre: " + String(e.message || e).slice(0, 100)); }
    items = r.items;
    st.pages.set(sitePage, items);
    if (r.last) st.last = r.last;
  }
  const slice = items.slice(start, start + 5);
  if (!slice.length) return reply("Ini sudah yang terakhir untuk genre " + st.name + ".");
  for (const it of slice) {
    let dest = null;
    if (it.thumb) {
      try { dest = await downloadToTmp(it.thumb, "nekogenre-" + Date.now() + "-" + Math.floor(Math.random() * 100000) + ".jpg"); } catch {}
    }
    const cap = it.title + "\n" + it.url;
    if (dest) {
      try { await replyFile(dest, cap); } catch { await reply(cap); }
      dl.safeUnlink(dest);
    } else {
      await reply(cap);
    }
  }
  const hasMore = (items.length > start + 5) || (sitePage < st.last);
  const row = [];
  if (botPage > 0) row.push({ text: "⬅️ Prev", data: "nekognav:" + storeId + ":" + (botPage - 1) });
  if (hasMore) row.push({ text: "Next ➡️", data: "nekognav:" + storeId + ":" + (botPage + 1) });
  const buttons = [];
  if (row.length) buttons.push(row);
  buttons.push([{ text: "⬅️ Kembali ke Menu", data: "menu:back:2" }]);
  return reply({ text: "Genre " + st.name + " — halaman " + (botPage + 1) + ".", buttons });
}
// Unduh video dari link tonton lewat yt-dlp (impersonate chrome untuk Cloudflare).
// Beda dengan dl.download: yang itu tanpa impersonate (YouTube mati kalau pakai
// impersonate lewat proxy ini), sedangkan host stream Nekopoi justru butuh itu.
function ytdlpStreamDownload(url, outBase, onProgress) {
  const proxy = process.env.https_proxy || process.env.HTTPS_PROXY || process.env.http_proxy || process.env.HTTP_PROXY;
  const args = [
    ...(proxy ? ["--proxy", proxy] : []),
    "--impersonate", "chrome", "--js-runtimes", "node", "--no-warnings", "--newline",
    "-f", "best[height<=720]/best", "-o", outBase + ".%(ext)s", url,
  ];
  return new Promise((resolve, reject) => {
    const { spawn } = require("child_process");
    const child = spawn("yt-dlp", args, { timeout: 600000 });
    let err = "";
    let out = "";
    let lastPct = -1;
    const feed = (chunk) => {
      const s = String(chunk);
      err += s;
      if (err.length > 20000) err = err.slice(-20000);
      if (!onProgress) return;
      for (const line of s.split(/[\r\n]+/)) {
        const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
        if (m) {
          const p = Math.floor(Number(m[1]));
          if (p !== lastPct) { lastPct = p; try { onProgress(p); } catch {} }
        }
      }
    };
    child.stdout.on("data", (d) => { out += String(d); if (out.length > 20000) out = out.slice(-20000); });
    child.stderr.on("data", feed);
    child.on("error", (e) => reject(e));
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(((err || "") + (out || "")).slice(-300) || ("exit " + code)));
      const files = fs.readdirSync(path.dirname(outBase)).filter((f) => f.startsWith(path.basename(outBase) + "."));
      const got = files.map((f) => path.join(path.dirname(outBase), f)).find((f) => fs.existsSync(f) && fs.statSync(f).size > 0);
      if (!got) return reject(new Error("yt-dlp selesai tapi file tidak ketemu"));
      resolve(got);
    });
  });
}
// Resolver shortlink ouo.io -> URL asli.
// Jalur utama: helper Python services/ouo-resolve.py (curl_cffi, impersonasi
// Chrome) — fetch biasa kena 403 Cloudflare, dan alurnya butuh DUA kali POST
// form (interstitial -> form kedua -> 302 ke tujuan). Teruji dari VPS
// 2026-11-24: ouo.io/RXMa2Wa -> gofile.io, ouo.io/b1J8tX -> pixeldrain.
// Kalau helper tidak ada/gagal, fallback ke logika fetch lama di bawah.
async function resolveOuoViaHelper(url) {
  const { execFile } = require("child_process");
  const helper = path.join(__dirname, "..", "services", "ouo-resolve.py");
  return new Promise((resolve, reject) => {
    execFile("python3", [helper, url], { timeout: 90000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error("ouo helper gagal: " + String(stderr || err.message).slice(0, 120)));
      const out = String(stdout || "").trim().split(/\s+/)[0] || "";
      if (/^https?:\/\//i.test(out)) return resolve(out);
      reject(new Error("ouo helper tidak mengembalikan URL"));
    });
  });
}
async function resolveOuo(url) {
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try { return await resolveOuoViaHelper(url); }
    catch (e) {
      lastErr = e;
      if (i < 2) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  console.error("[neko] ouo helper gagal 3x, coba fetch biasa:", String((lastErr && lastErr.message) || lastErr).slice(0, 100));
  const r = await fetch(url, { headers: UA, redirect: "manual", signal: AbortSignal.timeout(20000) });
  if (r.status >= 300 && r.status < 400) {
    const loc = r.headers.get("location");
    if (loc) return loc;
  }
  const html = await r.text();
  const meta = (html.match(/http-equiv=["']refresh["'][^>]*url=([^"'\s>]+)/i) || [])[1];
  if (meta) return meta;
  const loc2 = (html.match(/window\.location(?:\.href)?\s*=\s*["'](https?:[^"']+)["']/i) || [])[1];
  if (loc2 && !/ouo\.io/i.test(loc2)) return loc2;
  const btn = (html.match(/<a[^>]+id=["']btn-main["'][^>]+href="([^"]+)"/i) || [])[1];
  if (btn) return btn;
  const form = (html.match(/<form[^>]+action="([^"]+)"/i) || [])[1];
  if (form) {
    const token = (html.match(/name=["']_token["'][^>]+value="([^"]+)"/i) || [])[1] || "";
    const r2 = await fetch(new URL(form, url).href, {
      method: "POST", headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" },
      body: "_token=" + encodeURIComponent(token), redirect: "manual", signal: AbortSignal.timeout(20000),
    });
    const loc3 = r2.headers.get("location");
    if (loc3) return loc3;
  }
  throw new Error("ouo.io tidak bisa di-resolve (kemungkinan diblokir Cloudflare)");
}
async function resolveGoFile(url) {
  const id = (url.match(/gofile\.io\/d\/([A-Za-z0-9]+)/i) || [])[1];
  if (!id) throw new Error("link GoFile tidak valid");
  const j = await fetchJson("https://api.gofile.io/contents/" + id + "?wt=4fd6sg89d7s7", 20000);
  const contents = j?.data?.children || {};
  const first = Object.values(contents)[0];
  if (!first?.link) throw new Error("file GoFile tidak ketemu");
  return { fileUrl: first.link, fileName: first.name || "video.mp4" };
}
async function resolveMp4Upload(url) {
  const html = await fetchText(url);
  const direct = (html.match(/file:\s*"(https?:[^"]+\.mp4[^"]*)"/i) || html.match(/"(https?:[^"]+\.mp4[^"]*)"/i) || [])[1];
  if (!direct) throw new Error("link langsung Mp4Upload tidak ketemu");
  return { fileUrl: direct, fileName: path.basename(direct.split("?")[0]) || "video.mp4" };
}
// Cek apakah file benar-benar video (bukan gambar/HTML yang keunduh sebagai .mp4).
// ffprobe menganggap gambar (PNG) sebagai stream "video", jadi cek magic bytes
// dulu, lalu pastikan durasi video terbaca (> 0).
async function isVideoFile(file) {
  try {
    const fd = fs.openSync(file, "r");
    const head = Buffer.alloc(16);
    const n = fs.readSync(fd, head, 0, 16, 0);
    fs.closeSync(fd);
    const h = head.slice(0, n);
    const txt = h.toString("latin1").toLowerCase();
    const isPng = n >= 8 && h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e && h[3] === 0x47;
    const isJpeg = n >= 3 && h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff;
    const isGif = n >= 6 && (h.slice(0, 6).toString() === "GIF89a" || h.slice(0, 6).toString() === "GIF87a");
    const isWebp = n >= 12 && h.slice(0, 4).toString() === "RIFF" && h.slice(8, 12).toString() === "WEBP";
    const isBmp = n >= 2 && h[0] === 0x42 && h[1] === 0x4d;
    const isHtml = txt.includes("<html") || txt.includes("<!doctype");
    if (isPng || isJpeg || isGif || isWebp || isBmp || isHtml) return false;
  } catch { return false; }
  const dur = await new Promise((resolve) => {
    const { execFile } = require("child_process");
    execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { timeout: 30000 }, (err, out) => {
      if (err) return resolve(0);
      resolve(parseFloat(String(out).trim()) || 0);
    });
  });
  return dur > 0;
}
// Kirim video ke Telegram/WhatsApp; kalau di atas batas 50 MB bot Telegram,
// potong jadi beberapa bagian ~45 MB dengan ffmpeg lalu kirim berurutan.
async function sendVideoFile(ctx, file, caption) {
  const { reply, replyFile } = ctx;
  if (!(await isVideoFile(file))) throw new Error("file yang diunduh bukan video");
  const size = fs.statSync(file).size;
  if (size <= TG_VIDEO_LIMIT) {
    await replyFile(file, caption);
    return 1;
  }
  await reply("Videomu " + (size / 1048576).toFixed(0) + " MB, di atas batas kirim Telegram (50 MB). Memotong jadi beberapa bagian...");
  const { execFile } = require("child_process");
  const dur = await new Promise((resolve, reject) => {
    execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { timeout: 30000 }, (err, out) => {
      if (err) return reject(err);
      resolve(parseFloat(String(out).trim()) || 0);
    });
  });
  if (!dur) throw new Error("tidak bisa membaca durasi video");
  const segTime = Math.max(60, Math.floor((dur * 45 * 1024 * 1024) / size));
  const base = file.replace(/\.mp4$/i, "") + "-part";
  await new Promise((resolve, reject) => {
    execFile("ffmpeg", ["-y", "-i", file, "-c", "copy", "-map", "0", "-f", "segment", "-segment_time", String(segTime), "-reset_timestamps", "1", base + "-%03d.mp4"], { timeout: 300000 }, (err) => err ? reject(err) : resolve());
  });
  const parts = fs.readdirSync(path.dirname(base)).filter((f) => f.startsWith(path.basename(base) + "-") && f.endsWith(".mp4")).sort();
  if (!parts.length) throw new Error("pemotongan video gagal");
  try {
    for (let i = 0; i < parts.length; i++) {
      const p = path.join(path.dirname(base), parts[i]);
      try { await replyFile(p, caption + " — Bagian " + (i + 1) + "/" + parts.length); }
      finally { dl.safeUnlink(p); }
    }
  } catch (e) {
    for (const f of parts) dl.safeUnlink(path.join(path.dirname(base), f));
    throw e;
  }
  return parts.length;
}
// Unduh satu episode Nekopoi lalu kirim videonya.
// Urutan: link tonton (yt-dlp) -> link download per resolusi dari 360p naik ke atas
// (360p -> 480p -> 720p -> ...), semua link di tiap resolusi dicoba sampai ada yang berhasil.
async function nekoDownloadEpisode(ctx, epTitle, epUrl) {
  const safeTitle = String(epTitle || "episode").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "episode";
  const prog = await progressStart(ctx, "Mengunduh " + epTitle);
  let file = null;
  try {
    const epHtml = await fetchText(epUrl);
    const streams = nekoEpisodeStreams(epHtml);
    const errs = [];
    for (const s of streams) {
      try {
        fs.mkdirSync(TMP, { recursive: true });
        const base = path.join(TMP, "neko-" + Date.now());
        file = await ytdlpStreamDownload(s, base, (p) => prog.update(p));
        await prog.finish("✅ Selesai, mengirim...");
        const n = await sendVideoFile(ctx, file, "Nekopoi — " + epTitle);
        dl.safeUnlink(file); file = null;
        return "done (" + n + " bagian)";
      } catch (e) { if (file) { dl.safeUnlink(file); file = null; } errs.push(s + ": " + String(e.message || e).slice(0, 100)); }
    }
    const groups = nekoEpisodeDownloads(epHtml);
    const resNum = (q) => {
      const m = String(q || "").match(/(\d+)\s*p/i);
      if (m) return Number(m[1]);
      if (/4k/i.test(String(q || ""))) return 2160;
      return 9999;
    };
    const ordered = [...groups].sort((a, b) => resNum(a.quality) - resNum(b.quality));
    const tried = [];
    for (const g of ordered) {
      tried.push(g.quality);
      const hosts = [...g.links].sort((a, b) => {
        const rank = (n) => /pixeldrain|pixel/i.test(n) ? 0 : /gofile/i.test(n) ? 1 : /mp4upload/i.test(n) ? 2 : /kraken/i.test(n) ? 3 : 4;
        return rank(a.name) - rank(b.name);
      });
      for (const h of hosts) {
        try {
          const target = await resolveOuo(h.url);
          if (/pixeldrain\.com/i.test(target)) {
            const r = await resolvePixelDrain(target);
            const dest = await downloadDirectFileRaw(r.fileUrl, "neko-" + Date.now() + ".mp4", r.referer, (p) => prog.update(p));
            file = dest;
            await prog.finish("✅ Selesai, mengirim...");
            const n = await sendVideoFile(ctx, file, "Nekopoi — " + epTitle);
            dl.safeUnlink(file); file = null;
            return "done (" + n + " bagian)";
          }
          if (/gofile\.io/i.test(target)) {
            const r = await resolveGoFile(target);
            const dest = await downloadDirectFileRaw(r.fileUrl, "neko-" + Date.now() + ".mp4", null, (p) => prog.update(p));
            file = dest;
            await prog.finish("✅ Selesai, mengirim...");
            const n = await sendVideoFile(ctx, file, "Nekopoi — " + epTitle);
            dl.safeUnlink(file); file = null;
            return "done (" + n + " bagian)";
          }
          if (/mp4upload\.com/i.test(target)) {
            const r = await resolveMp4Upload(target);
            const dest = await downloadDirectFileRaw(r.fileUrl, "neko-" + Date.now() + ".mp4", null, (p) => prog.update(p));
            file = dest;
            await prog.finish("✅ Selesai, mengirim...");
            const n = await sendVideoFile(ctx, file, "Nekopoi — " + epTitle);
            dl.safeUnlink(file); file = null;
            return "done (" + n + " bagian)";
          }
          if (/krakenfiles\.com/i.test(target)) {
            const r = await resolveKraken(target);
            const dest = await downloadDirectFileRaw(r.fileUrl, "neko-" + Date.now() + ".mp4", null, (p) => prog.update(p));
            file = dest;
            await prog.finish("✅ Selesai, mengirim...");
            const n = await sendVideoFile(ctx, file, "Nekopoi — " + epTitle);
            dl.safeUnlink(file); file = null;
            return "done (" + n + " bagian)";
          }
          errs.push(h.name + ": host tidak dikenal (" + target.slice(0, 60) + ")");
        } catch (e) { if (file) { dl.safeUnlink(file); file = null; } errs.push(g.quality + " " + h.name + ": " + String(e.message || e).slice(0, 100)); }
      }
    }
    console.error("[neko] semua jalur gagal untuk " + epUrl + ":\n" + errs.join("\n"));
    await prog.finish("❌ Link download episode ini sudah mati.\n\nBot sudah mencoba semua resolusi (" + (tried.join(", ") || "tidak ada") + ") dan semua link di tiap resolusi, tapi tidak ada yang berhasil diunduh.\n\nCoba episode lain, atau buka langsung:\n" + epUrl);
    return;
  } catch (e) {
    if (file) dl.safeUnlink(file);
    await prog.finish("Gagal unduh episode: " + String(e.message || e).slice(0, 150) + "\nLink episode: " + epUrl);
    return;
  }
}
// Unduh file langsung ke tmp dengan resume per-chunk (dipakai fallback Nekopoi).
async function downloadDirectFileRaw(fileUrl, fileName, referer, onProgress) {
  fs.mkdirSync(TMP, { recursive: true });
  const dest = path.join(TMP, fileName);
  const headers = { ...UA, ...(referer ? { Referer: referer } : {}) };
  let total = null;
  try {
    const h = await fetch(fileUrl, { method: "HEAD", headers, signal: AbortSignal.timeout(20000) });
    total = Number(h.headers.get("content-length") || 0) || null;
  } catch {}
  let done = 0;
  const ws = fs.createWriteStream(dest);
  try {
    while (total === null || done < total) {
      const end = total ? Math.min(done + 256 * 1024 - 1, total - 1) : done + 256 * 1024 - 1;
      let got = 0, tries = 0;
      while (got === 0 && tries < 6) {
        tries++;
        const chunk = await fetchRangeCollect(fileUrl, headers, done, end);
        if (chunk.length) { ws.write(chunk); done += chunk.length; got = chunk.length; }
      }
      if (onProgress && total) {
        try { onProgress(Math.floor((done / total) * 100)); } catch {}
      }
      if (got === 0) throw new Error("unduhan terpotong di " + done + " byte (proxy memutus koneksi)");
      if (total === null && got < 256 * 1024) break;
    }
  } catch (e) {
    dl.safeUnlink(dest);
    throw e;
  } finally { ws.end(); }
  await new Promise((r) => ws.on("finish", r));
  return dest;
}
// Ambil sebagian byte lewat Range, kumpulkan stream meski koneksi diputus di tengah
// (proxy cloud ini memutus transfer dari beberapa host file setelah ~200-300 KB).
async function fetchRangeCollect(url, headers, start, end) {
  const r = await fetch(url, { headers: { ...headers, Range: "bytes=" + start + "-" + end }, signal: AbortSignal.timeout(120000) });
  if (r.status !== 206 && r.status !== 200) throw new Error("HTTP " + r.status);
  const reader = r.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
  } catch { /* koneksi diputus: simpan byte yang sudah sampai */ }
  return Buffer.concat(chunks);
}
// Unduh file langsung (bukan via yt-dlp) ke tmp lalu kirim. Maks 150 MB.
// Jalur cepat dulu; kalau badan terpotong (proxy memutus), lanjutkan per 256 KB
// dengan Range + retry sampai lengkap.
async function downloadDirectFile(ctx, fileUrl, fileName, caption, opts = {}) {
  const { replyFile } = ctx;
  const safeName = String(fileName || "file").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) || "file";
  const prog = await progressStart(ctx, "Mengunduh file: " + safeName);
  const headers = { ...UA, ...(opts.referer ? { Referer: opts.referer } : {}) };
  let dest = null;
  try {
    // Ukuran total dari 1 byte pertama.
    let total = 0;
    try {
      const r0 = await fetch(fileUrl, { headers: { ...headers, Range: "bytes=0-0" }, signal: AbortSignal.timeout(30000) });
      const cr = r0.headers.get("content-range") || "";
      const m = cr.match(/\/(\d+)$/);
      total = m ? Number(m[1]) : Number(r0.headers.get("content-length") || 0);
      try { await r0.arrayBuffer(); } catch {}
    } catch {}
    if (total > dl.MAX_BYTES) throw new Error("file di atas 150 MB");
    fs.mkdirSync(TMP, { recursive: true });
    dest = path.join(TMP, Date.now() + "-" + safeName);
    const CHUNK = 256 * 1024;
    const fd = fs.openSync(dest, "w");
    try {
      if (!total) {
        // Ukuran tidak diketahui: coba unduh penuh sekali jalan.
        const buf = await fetchRangeCollect(fileUrl, headers, 0, dl.MAX_BYTES - 1);
        fs.writeSync(fd, buf);
        total = buf.length;
      } else {
        for (let start = 0; start < total;) {
          const end = Math.min(start + CHUNK - 1, total - 1);
          let got = 0;
          let attempts = 0;
          while (got < end - start + 1 && attempts < 6) {
            attempts++;
            const buf = await fetchRangeCollect(fileUrl, headers, start + got, end);
            if (buf.length === 0) break;
            fs.writeSync(fd, buf, 0, buf.length, start + got);
            got += buf.length;
          }
          if (got < end - start + 1) throw new Error("unduhan terputus di byte " + (start + got) + " dari " + total + " (server/proxy memutus koneksi)");
          start = end + 1;
          prog.update(Math.floor((start / total) * 100));
        }
      }
    } finally { fs.closeSync(fd); }
    if (fs.statSync(dest).size === 0) throw new Error("file kosong");
    if (fs.statSync(dest).size > dl.MAX_BYTES) throw new Error("file di atas 150 MB");
    // Google Drive kadang mengembalikan halaman HTML (konfirmasi virus scan).
    if (fs.statSync(dest).size < 200000) {
      const head = fs.readFileSync(dest, "utf8").slice(0, 200).toLowerCase();
      if (head.includes("<html")) throw new Error("server mengembalikan halaman web, bukan file. File mungkin butuh konfirmasi/izin.");
    }
    await prog.finish("✅ Selesai, mengirim...");
    await replyFile(dest, caption || ("File: " + safeName));
    return "done";
  } catch (e) {
    await prog.finish("❌ Gagal, mencoba cara lain...");
    throw e;
  } finally { dl.safeUnlink(dest); }
}

// ---- Resolver file host (diport dari plugin Elaina-MD2, tanpa API key orang lain) ----
// MediaFire: GET halaman -> link .input (download.mediafire.com), nama dari .dl-btn-label.
async function resolveMediaFire(url) {
  const html = await fetchText(url);
  const dlUrl = (html.match(/<a[^>]+class="input"[^>]*href="([^"]+)"/) || html.match(/class="input"[^>]*href="([^"]+)"/) || [])[1]
    || (html.match(/href="(https:\/\/download\d*\.mediafire\.com[^"]+)"/) || [])[1];
  const name = (html.match(/class="dl-btn-label"[^>]*title="([^"]+)"/) || [])[1] || "mediafire-file";
  if (!dlUrl) throw new Error("link download MediaFire tidak ketemu (file mungkin sudah dihapus)");
  return { fileUrl: dlUrl, fileName: name, referer: url };
}
// Google Drive: tanpa API key — pakai endpoint uc?export=download (file publik).
async function resolveGDrive(url) {
  const m = url.match(/\/d\/([^/]+)|open\?id=([^&]+)/);
  const id = m && (m[1] || m[2]);
  if (!id) throw new Error("ID Google Drive tidak ketemu di link");
  return { fileUrl: "https://drive.google.com/uc?export=download&id=" + id, fileName: "gdrive-" + id };
}
// Terabox: worker pihak ketiga (sama seperti lib/terabox.js Elaina).
async function resolveTerabox(url) {
  const shorturl = url.split("/").pop().split("?")[0];
  const info = await fetchJson("https://terabox.hnn.workers.dev/api/get-info?shorturl=" + encodeURIComponent(shorturl) + "&pwd=", 30000);
  const first = info?.list?.[0];
  if (!first) throw new Error("file Terabox tidak ketemu");
  const dlRes = await fetch("https://terabox.hnn.workers.dev/api/get-download", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": UA["User-Agent"], Referer: "https://terabox.hnn.workers.dev/" },
    body: JSON.stringify({ shareid: info.shareid, uk: info.uk, sign: info.sign, timestamp: info.timestamp, fs_id: first.fs_id }),
    signal: AbortSignal.timeout(30000),
  });
  const dlJson = await dlRes.json();
  if (!dlJson?.downloadLink) throw new Error("link download Terabox tidak ketemu");
  return { fileUrl: dlJson.downloadLink, fileName: first.filename || "terabox-file" };
}
// PixelDrain: API resmi, tanpa key.
async function resolvePixelDrain(url) {
  const m = url.match(/\/u\/([a-zA-Z0-9]+)/);
  if (!m) throw new Error("ID PixelDrain tidak ketemu di link");
  const info = await fetchJson("https://pixeldrain.com/api/file/" + m[1] + "/info", 15000);
  if (info?.can_download === false) throw new Error("file PixelDrain tidak bisa diunduh");
  return { fileUrl: "https://pixeldrain.com/api/file/" + m[1], fileName: info?.name || ("pixeldrain-" + m[1]) };
}
// KrakenFiles: GET halaman -> <video><source src="//...">.
async function resolveKraken(url) {
  const html = await fetchText(url);
  const src = (html.match(/<video[^>]*>[\s\S]{0,400}?<source[^>]*src="([^"]+)"/) || html.match(/<source[^>]*src="([^"]+\.mp4[^"]*)"/) || [])[1];
  if (!src) throw new Error("link file KrakenFiles tidak ketemu");
  const name = (html.match(/class="coin-name"[^>]*>\s*<h5[^>]*>([^<]+)<\/h5>/) || [])[1]?.trim() || "kraken-file";
  return { fileUrl: absUrl(src, url), fileName: name };
}
// Sfile down: GET halaman file -> #download href -> GET halaman itu -> sf = "URL" di <script>.
async function resolveSfileDown(url) {
  const html = await fetchText(url);
  const fileName = (html.match(/<img[^>]+class="intro"[^>]*alt="([^"]+)"/) || [])[1] || "sfile-file";
  const dlPage = (html.match(/id="download"[^>]*href="([^"]+)"/) || html.match(/href="([^"]*download[^"]*)"[^>]*id="download"/) || [])[1];
  if (!dlPage) throw new Error("halaman download Sfile tidak ketemu");
  const html2 = await fetchText(absUrl(dlPage, url));
  const direct = (html2.match(/sf\s*=\s*"([^"]+)"/) || [])[1]?.replace(/\\/g, "");
  if (!direct) throw new Error("link langsung Sfile tidak ketemu");
  return { fileUrl: direct, fileName };
}
// Sfile search: GET sfile.mobi/search.php -> div.list (cara Elaina). Situsnya sekarang
// SPA, jadi kalau tidak ada hasil, balas apa adanya.
async function sfileSearch(ctx, q, page = 1) {
  const html = await fetchText("https://sfile.mobi/search.php?q=" + encodeURIComponent(q) + "&page=" + page);
  const items = [...html.matchAll(/<div[^>]+class="list"[^>]*>[\s\S]{0,600}?<a[^>]+href="([^"]+)"[^>]*>([^<]+)<\/a>/g)]
    .map((m) => ({ link: m[1], title: m[2].trim() })).filter((x) => x.title).slice(0, 10);
  if (!items.length) return ctx.reply("Pencarian Sfile tidak menampilkan hasil untuk \"" + q + "\" (situs Sfile sekarang memuat hasil lewat JavaScript). Coba langsung: /sfile down <link sfile>");
  return ctx.reply("Hasil Sfile untuk \"" + q + "\":\n" + items.map((x, i) => (i + 1) + ". " + x.title + "\n   " + x.link).join("\n"));
}
// IG Story/Highlight via instagramsave.com (cara plugin Elaina). Catatan: situs ini
// tidak bisa dijangkau dari cloud ini (koneksi gagal), jadi di sini akan error;
// di VPS biasa jalurnya bekerja.
async function igViaSave(ctx, username, action) {
  const { reply, replyFile } = ctx;
  const page = action === "highlight" ? "instagram-highlight-downloader.php" : "instagram-story-downloader.php";
  const html = await fetchText("https://www.instagramsave.com/" + page);
  const token = (html.match(/id="token"[^>]*value="([^"]+)"/) || html.match(/name="token"[^>]*value="([^"]+)"/) || [])[1];
  if (!token) throw new Error("token instagramsave tidak ketemu");
  const body = new URLSearchParams({ url: "https://www.instagram.com/" + username, action, token }).toString();
  const r = await fetch("https://www.instagramsave.com/system/action.php", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded; charset=UTF-8", ...UA, "X-Requested-With": "XMLHttpRequest" },
    body, signal: AbortSignal.timeout(30000),
  });
  const j = await r.json();
  const medias = j?.medias || [];
  if (!medias.length) throw new Error("Tidak ada story/highlight yang ditemukan atau akun di-private.");
  let sent = 0;
  for (const media of medias.slice(0, 5)) {
    const u = media.downloadUrl || media.url;
    if (!u) continue;
    const ext = /\.jpe?g/i.test(u) ? ".jpg" : ".mp4";
    const dest = await downloadToTmp(u, "ig-" + action + "-" + Date.now() + "-" + sent + ext);
    await replyFile(dest, "@" + username + " (" + action + ")");
    dl.safeUnlink(dest);
    sent++;
  }
  if (!sent) throw new Error("Tidak ada media yang bisa diunduh.");
  return "done";
}

async function doDownload(ctx, url, asMp3, rangeText) {
  const { reply, replyFile } = ctx;
  if (!(await dl.downloaderReady())) {
    return reply("Fitur download belum aktif di VPS ini (butuh yt-dlp + ffmpeg).\nPasang: sudo apt install ffmpeg; sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp && sudo chmod +x /usr/local/bin/yt-dlp");
  }
  let range = null;
  if (rangeText) {
    range = dl.parseRange(rangeText);
    if (!range) return reply("Rentang tidak valid. Contoh: /potong <link> 0:30-1:30  atau  /mp3 <link> 90-150");
  }
  const prog = await progressStart(ctx, range ? "Mengunduh + memotong" : "Mengunduh");
  let file = null;
  let extra = null;
  try {
    file = await dl.download(url, asMp3, (p) => prog.update(p));
    await prog.finish(range ? "✅ Selesai, memotong..." : "✅ Selesai, mengirim...");
    if (range) {
      extra = await dl.trimAudio(file, range);
      await replyFile(extra, "Hasil potongan MP3.");
    } else if (asMp3) {
      await replyFile(file, "Hasil konversi MP3.");
    } else {
      await replyFile(file, "Hasil download.");
    }
  } catch (e) {
    const raw = e.message || "";
    console.error("[dl] gagal unduh:", raw.slice(0, 500));
    let msg = raw.slice(0, 200);
    if (/login required|cookies/i.test(raw)) msg = "Video butuh login (privat/umur). Coba video publik lain.";
    else if (/unsupported url|no video|empty|nothing to download/i.test(raw)) msg = "Link tidak dikenali / video tidak ketemu. Pastikan link video langsung.";
    else if (/429|too many requests/i.test(raw)) msg = "Server sosmed batasi (rate-limit). Tunggu 1-2 menit lalu kirim ulang linknya.";
    else if (/file tidak ketemu|larger than|max-filesize/i.test(raw)) msg = "Video terlalu besar (di atas 150 MB) atau gagal diambil.";
    await prog.finish("❌ Gagal: " + msg);
  } finally {
    dl.safeUnlink(file);
    dl.safeUnlink(extra);
  }
}

// Pencarian lagu -> MP3.
// ytsearch yt-dlp mengembalikan 0 hasil dari cloud ini (API pencarian YouTube
// diblokir untuk IP proxy), jadi cari dulu lewat halaman hasil YouTube (fetch
// biasa bisa), ambil videoId pertama, lalu unduh URL videonya lewat yt-dlp.
async function searchToMp3(ctx, query) {
  await ctx.reply("Mencari lagu: " + query + "...");
  try {
    const html = await fetchText("https://www.youtube.com/results?search_query=" + encodeURIComponent(query), 20000);
    const id = (html.match(/"videoId":"([A-Za-z0-9_-]{11})"/) || [])[1];
    if (!id) throw new Error("tidak ada hasil YouTube");
    return doDownload(ctx, "https://www.youtube.com/watch?v=" + id, true);
  } catch (e) {
    return ctx.reply("Gagal cari lagu: " + String(e.message || e).slice(0, 120));
  }
}
async function handleSearch(ctx, p, arg) {
  const { reply, replyFile } = ctx;
  const q = String(arg || "").trim();
  if (!q && p.key === "nekopoi") return reply({ text: "Nekopoi — cari serial atau pilih genre:\n\nContoh: /nekopoi shoujo ramune", buttons: [[{ text: "📚 Daftar Genre", data: "nekogenres" }], [{ text: "⬅️ Kembali ke Menu", data: "menu:back:2" }]] });
  if (!q) return reply("Contoh: " + p.example);
  const url = q.match(URL_RE)?.[0];

  if (p.key === "spotify") {
    // Link Spotify -> ambil judul dari oEmbed, lalu cari audionya.
    // Kata kunci langsung -> cari audionya.
    let title = q;
    if (url && /spotify\.com/i.test(url)) {
      try {
        const j = await fetchJson("https://open.spotify.com/oembed?url=" + encodeURIComponent(url));
        if (j && j.title) title = j.title;
      } catch {}
    }
    return searchToMp3(ctx, title);
  }
  if (p.key === "applemusic") {
    try {
      const j = await fetchJson("https://itunes.apple.com/search?term=" + encodeURIComponent(q) + "&media=music&limit=1");
      const r = j?.results?.[0];
      if (!r) return reply("Lagu tidak ketemu di Apple Music: " + q);
      return searchToMp3(ctx, (r.trackName || "") + " " + (r.artistName || ""));
    } catch (e) { return reply("Gagal cari Apple Music: " + String(e.message || e).slice(0, 120)); }
  }
  if (p.key === "playtiktok") {
    if (url) return doDownload(ctx, url, false);
    // Coba 1: tikwm search (lambat dari cloud ini, timeout 30 dtk).
    try {
      const j = await fetchJson("https://www.tikwm.com/api/feed/search?keywords=" + encodeURIComponent(q) + "&count=5", 30000);
      const v = j?.data?.videos?.[0];
      const play = v?.play || v?.wmplay;
      if (play) {
        await reply("Ketemu: " + (v.title || "video TikTok") + ". Mengunduh...");
        const dest = await downloadToTmp(play, "playtiktok-" + Date.now() + ".mp4");
        await replyFile(dest, "Hasil PlayTikTok: " + (v.title || ""));
        dl.safeUnlink(dest);
        return "done";
      }
    } catch {}
    // Coba 2: apizell (cara plugin Elaina).
    try {
      const j = await fetchJson("https://apizell.web.id/download/tiktokplay?q=" + encodeURIComponent(q), 20000);
      const vid = j?.data?.[0];
      if (vid?.url) {
        await reply("Ketemu: " + (vid.title || "video TikTok") + " — " + (vid.author || "") + ". Mengunduh...");
        const dest = await downloadToTmp(vid.url, "playtiktok-" + Date.now() + ".mp4");
        await replyFile(dest, "Hasil PlayTikTok: " + (vid.title || ""));
        dl.safeUnlink(dest);
        return "done";
      }
    } catch {}
    return reply("Pencarian TikTok tidak ketemu / tidak bisa dijangkau dari server ini untuk: " + q + ". Coba kirim link TikTok langsung: /tiktok <url>");
  }
  if (p.key === "pinterest") {
    if (url) return doDownload(ctx, url, false);
    // Pencarian Pinterest lewat API publik Siputzx (BaseSearchResource Pinterest
    // sudah tidak menerima request cara Elaina — mengembalikan "Invalid Request").
    try {
      const j = await fetchJson("https://api.siputzx.my.id/api/s/pinterest?query=" + encodeURIComponent(q), 20000);
      const list = (j?.data || []).filter((x) => x.image_url || x.video_url).slice(0, 5);
      if (!list.length) return reply("Gambar Pinterest tidak ketemu untuk: " + q);
      for (const it of list) {
        const img = it.video_url || it.image_url;
        const ext = /\.mp4/i.test(img) ? ".mp4" : /\.gif/i.test(img) ? ".gif" : ".jpg";
        const dest = await downloadToTmp(img, "pin-" + Date.now() + "-" + Math.floor(Math.random() * 1000) + ext);
        await replyFile(dest, (it.grid_title || it.description || "Pinterest") + "\n" + (it.pin || ""));
        dl.safeUnlink(dest);
      }
      return "done";
    } catch (e) { return reply("Gagal cari Pinterest: " + String(e.message || e).slice(0, 120)); }
  }
  if (p.key === "moewalls") {
    if (url) {
      // Link halaman moewalls langsung -> ambil videonya.
      try {
        const html = await fetchText(url);
        const video = findMoewallsVideo(html, url);
        if (!video) return reply("Video MoeWalls tidak ketemu di link itu.");
        return sendMoewallsVideo(ctx, video);
      } catch (e) { return reply("Gagal buka link MoeWalls: " + String(e.message || e).slice(0, 120)); }
    }
    // Cari di moewalls.com/?s= lalu buka halaman detail pertama.
    try {
      const html = await fetchText("https://moewalls.com/?s=" + encodeURIComponent(q));
      const items = [...html.matchAll(/entry-title[\s\S]{0,300}?href="([^"]+)"[^>]*>([^<]{3,80})</g)]
        .map((m) => ({ url: m[1], title: m[2].trim() })).filter((x, i, a) => x.title && a.findIndex((y) => y.url === x.url) === i).slice(0, 3);
      if (!items.length) return reply("Wallpaper MoeWalls tidak ketemu untuk: " + q);
      const detail = await fetchText(items[0].url);
      const video = findMoewallsVideo(detail, items[0].url);
      if (!video) return reply("Video MoeWalls tidak ketemu untuk: " + items[0].title + "\nLink: " + items[0].url);
      await reply("Ketemu: " + items[0].title + ". Mengunduh...");
      return sendMoewallsVideo(ctx, video, items[0].title);
    } catch (e) { return reply("Gagal cari MoeWalls: " + String(e.message || e).slice(0, 120)); }
  }
  if (p.key === "nekopoi") {
    // Cari -> kalau ada halaman serial, tampilkan tombol daftar episode;
    // kalau tidak, unduh episode pertama langsung.
    try {
      const { items, thumb } = await nekoSearch(q);
      if (!items.length) return reply("Nekopoi tidak ketemu untuk: " + q);
      const series = items.find((x) => /\/hentai\//i.test(x.url));
      if (series) {
        let episodes = [];
        try { episodes = await nekoSeriesEpisodes(series.url); } catch {}
        if (episodes.length > 1) {
          const id = nekoStorePut(series.title, episodes);
          const rows = [];
          for (let i = 0; i < episodes.length; i += 2) {
            const row = [{ text: "▶️ " + shortEpLabel(episodes[i].title, i), data: "neko:" + id + ":" + i }];
            if (episodes[i + 1]) row.push({ text: "▶️ " + shortEpLabel(episodes[i + 1].title, i + 1), data: "neko:" + id + ":" + (i + 1) });
            rows.push(row);
          }
          rows.push([{ text: "⬅️ Kembali ke Menu", data: "menu:back:2" }]);
          const text = "Nekopoi — " + series.title + "\n" + episodes.length + " episode. Pilih episode yang mau diunduh:";
          if (thumb) {
            const dest = await downloadToTmp(thumb, "nekopoi-" + Date.now() + ".jpg");
            try { await replyFile(dest, text); } catch { await reply(text); }
            dl.safeUnlink(dest);
          }
          return reply({ text: text + "\n\nKetuk tombol episode di bawah (di WhatsApp, ketik /nekodl " + id + " <nomor episode>).", buttons: rows });
        }
        if (episodes.length === 1) return nekoDownloadEpisode(ctx, episodes[0].title, episodes[0].url);
      }
      // Tidak ada halaman serial / daftar episode: unduh hasil pertama langsung.
      return nekoDownloadEpisode(ctx, items[0].title, items[0].url);
    } catch (e) { return reply("Gagal cari Nekopoi: " + String(e.message || e).slice(0, 120)); }
  }
  if (p.key === "wattpad") {
    try {
      const j = await fetchJson("https://api.wattpad.com/v4/search/stories?query=" + encodeURIComponent(q) + "&limit=5&fields=stories(id,title,user(name),url)");
      const list = j?.stories || [];
      if (!list.length) return reply("Cerita Wattpad tidak ketemu: " + q);
      return reply("Hasil Wattpad untuk \"" + q + "\":\n" + list.map((s, i) => (i + 1) + ". " + s.title + " — " + (s.user?.name || "") + "\n   " + (s.url || ("https://www.wattpad.com/story/" + s.id))).join("\n"));
    } catch (e) { return reply("Gagal cari Wattpad: " + String(e.message || e).slice(0, 120)); }
  }
  if (p.key === "pixiv") {
    if (url) return doDownload(ctx, url, false);
    try {
      const j = await fetchJson("https://api.lolicon.app/setu/v2?tag=" + encodeURIComponent(q) + "&r18=0&num=3&size=regular");
      const list = j?.data || [];
      if (!list.length) return reply("Gambar Pixiv tidak ketemu untuk: " + q);
      for (const it of list.slice(0, 3)) {
        const img = it?.urls?.regular || it?.urls?.original;
        if (!img) continue;
        const dest = await downloadToTmp(img, "pixiv-" + Date.now() + "-" + Math.floor(Math.random() * 1000) + ".jpg");
        await replyFile(dest, (it.title || "Pixiv") + " — " + (it.author || ""));
        dl.safeUnlink(dest);
      }
      return "done";
    } catch (e) { return reply("Gagal cari Pixiv: " + String(e.message || e).slice(0, 120)); }
  }
  if (p.key === "sfile") {
    if (/^search\s+/i.test(q)) return sfileSearch(ctx, q.replace(/^search\s+/i, "").split("|")[0].trim());
    if (url) return resolveAndSendFile(ctx, "sfile", url);
    return reply("Contoh: /sfile search <kata kunci>  atau  /sfile down <url>");
  }
  // Fallback umum: link langsung lewat yt-dlp.
  if (url) return doDownload(ctx, url, p.asMp3);
  return reply(p.label + "\n" + p.desc + "\nContoh: " + p.example);
}
// Cari link video di halaman detail MoeWalls (urutan prioritas dari lib/moewalls.js Elaina).
function findMoewallsVideo(html, base) {
  const cands = [
    (html.match(/<a[^>]+href="([^"]*\/dl\/4k\/[^"]*)"/) || [])[1],
    (html.match(/<a[^>]+href="([^"]*\/dl\/hd\/[^"]*)"/) || [])[1],
    (html.match(/<a[^>]+href="([^"]*\/dl\/[^"]*)"/) || [])[1],
    (html.match(/<a[^>]+href="([^"]+\.mp4[^"]*)"/) || [])[1],
    (html.match(/<video[^>]*>[\s\S]{0,500}?<source[^>]*src="([^"]+)"/) || html.match(/<video[^>]+src="([^"]+)"/) || [])[1],
  ].filter(Boolean);
  return cands.length ? absUrl(cands[0], base) : null;
}
async function sendMoewallsVideo(ctx, videoUrl, title) {
  const { reply, replyFile } = ctx;
  const isWebm = /\.webm($|\?)/i.test(videoUrl);
  const dest = await downloadToTmp(videoUrl, "moewalls-" + Date.now() + (isWebm ? ".webm" : ".mp4"));
  try {
    if (isWebm) {
      // Telegram tidak menerima webm sebagai video; konversi ke MP4 pakai ffmpeg.
      const out = dest.replace(/\.webm$/i, ".mp4");
      try {
        await runFfmpeg(["-y", "-i", dest, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", out]);
        if (fs.existsSync(out) && fs.statSync(out).size > 0) {
          await replyFile(out, "MoeWalls: " + (title || ""));
          dl.safeUnlink(out);
          return "done";
        }
      } catch {}
    }
    await replyFile(dest, "MoeWalls: " + (title || ""));
    return "done";
  } finally { dl.safeUnlink(dest); }
}
// Resolver file host -> unduh langsung & kirim (dipakai /gdrive, /mf, /terabox, /pd, /krakendl, /sfile down).
async function resolveAndSendFile(ctx, kind, url) {
  const { reply } = ctx;
  try {
    let r;
    if (kind === "mediafire") r = await resolveMediaFire(url);
    else if (kind === "gdrive") r = await resolveGDrive(url);
    else if (kind === "terabox") r = await resolveTerabox(url);
    else if (kind === "pixeldrain") r = await resolvePixelDrain(url);
    else if (kind === "krakendl") r = await resolveKraken(url);
    else if (kind === "sfile") r = await resolveSfileDown(url);
    else return doDownload(ctx, url, false);
    return downloadDirectFile(ctx, r.fileUrl, r.fileName, "File: " + r.fileName, { referer: r.referer });
  } catch (e) {
    console.error("[dl] resolver " + kind + " gagal:", String(e.message || e).slice(0, 300));
    await reply("Resolver " + kind + " gagal (" + String(e.message || e).slice(0, 120) + "). Mencoba lewat yt-dlp...");
    return doDownload(ctx, url, false);
  }
}

function helpText(p) {
  return p.label + "\n" + p.desc + "\nPerintah: " + p.cmds.join(", ") + "\nContoh: " + p.example;
}

async function autoHandle(ctx) {
  const link = findSosmedUrl(ctx.text);
  if (!link) return null;
  const asMp3 = /mp3|lagu|audio/i.test(ctx.text || "");
  await doDownload(ctx, link, asMp3);
  return "done";
}

async function handle(ctx) {
  const { text, reply } = ctx;
  const seg0 = String(text || "").trim().match(/^\/[^@\s]+/);
  const cmd = (seg0 ? seg0[0] : "").toLowerCase();
  const arg = String(text || "").replace(/^\/\S+\s*/, "").trim();

  // /dlpilih <nama> -> tombol Download: bot siap, pengguna tinggal kirim link/judul/username.
  if (cmd === "/dlpilih") {
    const p = PLATFORMS.find((x) => x.key === arg.toLowerCase());
    if (!p) return reply("Platform tidak dikenal.");
    setDlPending(ctx.userId, p.key);
    return reply(dlPrompt(p));
  }
  if (cmd === "/batal") {
    if (!getDlPending(ctx.userId)) return null;
    clearDlPending(ctx.userId);
    return reply("Dibatalkan. Ketuk tombol Download lagi kalau mau mengunduh.");
  }
  // Mode tunggu-input download: kiriman teks biasa (bukan perintah) dipakai sebagai
  // link/judul/username untuk platform yang dipilih lewat tombol. Perintah lain membatalkannya.
  const raw = String(text || "").trim();
  if (raw && !raw.startsWith("/")) {
    const pend = getDlPending(ctx.userId);
    if (pend) {
      clearDlPending(ctx.userId);
      const p = PLATFORMS.find((x) => x.key === pend.key);
      if (!p) return reply("Platform tidak dikenal.");
      if (p.key === "sfile") {
        const isUrl = URL_RE.test(raw);
        return handle({ ...ctx, text: isUrl ? "/sfile down " + raw : "/sfile search " + raw });
      }
      return handle({ ...ctx, text: p.cmds[0] + " " + raw });
    }
  }
  if (raw.startsWith("/")) clearDlPending(ctx.userId);

  // /dlhelp <nama> -> cara pakai satu platform; /dlhelp saja -> daftar semua.
  if (cmd === "/dlhelp") {
    const p = PLATFORMS.find((x) => x.key === arg.toLowerCase());
    if (p && p.key === "nekopoi") return reply({ text: helpText(p), buttons: [[{ text: "📚 Daftar Genre", data: "nekogenres" }], [{ text: "⬅️ Kembali ke Menu", data: "menu:back:2" }]] });
    if (p) return reply(helpText(p));
    return reply("Menu Downloader — pilih platform:\n" + PLATFORMS.map((x) => "• " + x.label + " — " + x.cmds[0] + "  (" + x.example + ")").join("\n") + "\n\nKetik /dlhelp <nama> untuk cara pakai, contoh: /dlhelp tiktok");
  }
  // /nekodl <id> <nomor> — unduh episode Nekopoi yang dipilih dari tombol.
  // Nomor dari tombol itu 0-based; kalau diketik manual (1-based) juga diterima.
  if (cmd === "/nekodl") {
    const parts = arg.split(/\s+/).filter(Boolean);
    const id = parts[0] || "";
    let idx = parseInt(parts[1] || "0", 10);
    const stored = nekoStoreGet(id);
    if (!stored) return reply("Pilihan episode sudah kedaluwarsa (tombol hanya berlaku 30 menit). Cari lagi: /nekopoi <judul>");
    if (Number.isNaN(idx)) idx = 0;
    if (idx < 0 || idx >= stored.episodes.length) idx = idx - 1;
    const ep = stored.episodes[idx];
    if (!ep) return reply("Nomor episode tidak valid. Episode tersedia: 1-" + stored.episodes.length + ".");
    return nekoDownloadEpisode(ctx, ep.title, ep.url);
  }
  if (cmd === "/nekogenres") {
    const page = Math.max(0, parseInt((arg.split(/\s+/)[0] || "0"), 10) || 0);
    return nekoGenreListPage(ctx, page);
  }
  if (cmd === "/nekogenre") {
    const slug = (arg.split(/\s+/)[0] || "").toLowerCase();
    if (!/^[a-z0-9-]+$/.test(slug)) return reply("Contoh: /nekogenre harem");
    return nekoGenreOpen(ctx, slug);
  }
  if (cmd === "/nekogenrepage") {
    const parts = arg.split(/\s+/).filter(Boolean);
    const page = Math.max(0, parseInt(parts[1] || "0", 10) || 0);
    return nekoGenreSendPage(ctx, parts[0] || "", page);
  }
  if (["/dl", "/mp3", "/potong"].includes(cmd)) {
    const m = text.match(URL_RE);
    if (!m) return reply(`Contoh: ${cmd} https://youtube.com/watch?v=xxxx`);
    if (cmd === "/potong") {
      const after = String(text || "").slice(String(text || "").indexOf(m[0]) + m[0].length).trim()
        || String(text || "").replace(/^\/\S+\s*/, "").replace(URL_RE, "").trim();
      if (!after) return reply("Contoh: /potong <link> 0:30-1:30");
      return doDownload(ctx, m[0], true, after);
    }
    const afterMp3 = String(text || "").slice(String(text || "").indexOf(m[0]) + m[0].length).trim();
    if (cmd === "/mp3" && afterMp3) return doDownload(ctx, m[0], true, afterMp3);
    return doDownload(ctx, m[0], cmd === "/mp3");
  }

  const p = findPlatform(cmd);
  if (!p) return autoHandle(ctx);

  // /sfile down <url> atau /sfile search <query>
  if (p.key === "sfile") {
    if (/^down\s+/i.test(arg)) {
      const u = arg.replace(/^down\s+/i, "").match(URL_RE)?.[0];
      if (!u) return reply("Contoh: /sfile down https://sfile.mobi/xxxx");
      return resolveAndSendFile(ctx, "sfile", u);
    }
    if (/^search\s+/i.test(arg)) return handleSearch(ctx, p, arg);
    const u = arg.match(URL_RE)?.[0];
    if (u) return resolveAndSendFile(ctx, "sfile", u);
    return reply("Contoh: /sfile search <kata kunci>  atau  /sfile down <url>");
  }
  // IG story/highlight dari username — via instagramsave.com (cara plugin Elaina).
  // yt-dlp untuk story butuh login, jadi jangan pakai itu di sini.
  if (p.user) {
    const user = arg.replace(/^@/, "").split(/\s+/)[0];
    if (!user) return reply("Contoh: " + p.example);
    if (!/^[a-zA-Z0-9._]{1,30}$/.test(user)) return reply("Username Instagram tidak valid: " + user);
    await reply("Mengambil " + (p.key === "igstory" ? "story" : "highlight") + " @" + user + ", tunggu...");
    try {
      return await igViaSave(ctx, user, p.key === "igstory" ? "story" : "highlight");
    } catch (e) {
      return reply("Gagal ambil " + (p.key === "igstory" ? "story" : "highlight") + ": " + String(e.message || e).slice(0, 150) + " (instagramsave.com tidak bisa dijangkau dari server ini; di VPS biasa jalurnya bekerja.)");
    }
  }
  // File host: resolver sendiri dulu (yt-dlp tidak punya extractor untuk mereka).
  if (p.file && ["gdrive", "mediafire", "terabox", "pixeldrain", "krakendl"].includes(p.key)) {
    const m = arg.match(URL_RE) || text.match(URL_RE);
    if (!m) return reply("Contoh: " + p.example);
    return resolveAndSendFile(ctx, p.key, m[0]);
  }
  if (p.search) return handleSearch(ctx, p, arg);
  const m = arg.match(URL_RE) || text.match(URL_RE);
  if (!m) return reply("Contoh: " + p.example);
  return doDownload(ctx, m[0], p.asMp3);
}

module.exports = { handle, autoHandle, PLATFORMS, helpText };
