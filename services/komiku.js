"use strict";
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const BASE = "https://komiku.org";
const API = "https://api.komiku.org";
const TMP_ROOT = "/tmp/wa-tg-dl/comic";
const GENRES = [
  { slug: "action", name: "Action" },
  { slug: "adventure", name: "Adventure" },
  { slug: "comedy", name: "Comedy" },
  { slug: "drama", name: "Drama" },
  { slug: "fantasy", name: "Fantasy" },
  { slug: "horror", name: "Horror" },
  { slug: "isekai", name: "Isekai" },
  { slug: "magic", name: "Magic" },
  { slug: "martial-arts", name: "Martial Arts" },
  { slug: "mystery", name: "Mystery" },
  { slug: "romance", name: "Romance" },
  { slug: "school-life", name: "School Life" },
  { slug: "sci-fi", name: "Sci-fi" },
  { slug: "seinen", name: "Seinen" },
  { slug: "shoujo", name: "Shoujo" },
  { slug: "shounen", name: "Shounen" },
  { slug: "slice-of-life", name: "Slice of Life" },
  { slug: "sports", name: "Sports" },
  { slug: "supernatural", name: "Supernatural" },
  { slug: "thriller", name: "Thriller" },
];
function titleFromSlug(slug) {
  return String(slug || "komik").split("-").map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(" ");
}
function chapterNumFromHref(href) {
  const m = String(href || "").match(/-chapter-(\d+)(?:-(\d+))?\//i);
  if (!m) return null;
  return m[2] ? parseFloat(m[1] + "." + m[2]) : parseFloat(m[1]);
}
function chapterSlugFromHref(href) {
  const m = String(href || "").match(/\/([a-z0-9\-]+)-chapter-\d+(?:-\d+)?\//i);
  return m ? m[1] : "";
}

function absUrl(u) {
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith("//")) return "https:" + u;
  if (u.startsWith("/")) return BASE + u;
  return BASE + "/" + u;
}
function decodeHtml(s) {
  return String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#8217;/g, "'").replace(/&#8220;/g, '"').replace(/&#8221;/g, '"').trim();
}
function fetchHtml(url, timeoutMs) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs || 30000);
  return fetch(url, { headers: { "User-Agent": UA, Referer: BASE + "/", Accept: "text/html,application/xhtml+xml" }, signal: ctl.signal })
    .then(async (r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.text();
    })
    .finally(() => clearTimeout(t));
}
function imgOrder(u) {
  const f = String(u).split("/").pop() || "";
  const m = f.match(/^(\d+)(?:_part(\d+))?\./);
  if (!m) return 999999;
  return parseInt(m[1], 10) * 100 + (m[2] ? parseInt(m[2], 10) : 0);
}
function parseListHtml(html, limit) {
  const items = [];
  const re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]{0,400}?)<\/a>/gi;
  let m;
  let cur = null;
  while ((m = re.exec(html))) {
    const href = m[1];
    const text = decodeHtml(m[2].replace(/<[^>]+>/g, ""));
    if (/\/manga\//i.test(href) && text) {
      cur = { title: text, seriesUrl: absUrl(href), chapter: null, url: null, site: "komiku" };
      items.push(cur);
    } else if (/-chapter-\d+(?:-\d+)?\//i.test(href) && cur) {
      const ch = chapterNumFromHref(href);
      if (ch !== null && (cur.chapter === null || ch > cur.chapter)) {
        cur.url = absUrl(href);
        cur.chapter = ch;
      }
    }
    if (items.length >= (limit || 10) + 4) break;
  }
  const done = items.filter((it) => it.title && it.url && it.chapter !== null);
  return done.slice(0, limit || 10);
}
async function getLatest(limit) {
  const html = await fetchHtml(BASE + "/pustaka/");
  return parseListHtml(html, limit);
}
let GENRE_CACHE = null;
let GENRE_CACHE_AT = 0;
async function getGenres() {
  const now = Date.now();
  if (GENRE_CACHE && now - GENRE_CACHE_AT < 6 * 3600 * 1000) return GENRE_CACHE;
  const html = await fetchHtml(BASE + "/p/daftar-genre/");
  const list = [];
  const seen = new Set();
  const re = /<a[^>]*href="\/genre\/([a-z0-9\-]+)\/"[^>]*>\s*<b>([^<]+)<\/b>\s*<i>([\d,]+)<\/i>/gi;
  let m;
  while ((m = re.exec(html))) {
    const slug = m[1];
    if (seen.has(slug)) continue;
    seen.add(slug);
    list.push({ slug, name: m[2].trim(), count: parseInt(m[3].replace(/,/g, ""), 10) || 0 });
  }
  list.sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name));
  if (list.length) { GENRE_CACHE = list; GENRE_CACHE_AT = now; return list; }
  return GENRES.map((g) => ({ slug: g.slug, name: g.name, count: 0 }));
}
async function getGenre(slug, limit, page) {
  const p = Math.max(1, parseInt(page, 10) || 1);
  const html = await fetchHtml(API + "/genre/" + encodeURIComponent(slug) + "/" + (p > 1 ? "?page=" + p : ""));
  return parseListHtml(html, limit);
}
async function search(query, limit) {
  const html = await fetchHtml(API + "/?s=" + encodeURIComponent(query));
  const bySlug = new Map();
  const re = /<a[^>]+href="((?:https:\/\/komiku\.org)?\/([a-z0-9\-]+)-chapter-\d+(?:-\d+)?\/)"[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const slug = m[2];
    const ch = chapterNumFromHref(m[1]);
    if (ch === null) continue;
    const prev = bySlug.get(slug);
    if (!prev || ch > prev.chapter) {
      bySlug.set(slug, { title: titleFromSlug(slug), slug, chapter: ch, url: absUrl(m[1]), site: "komiku" });
    }
  }
  const list = [...bySlug.values()].slice(0, limit || 10);
  const covers = await Promise.allSettled(list.map(async (it) => {
    try {
      const chHtml = await fetchHtml(it.url);
      const om = chHtml.match(/<meta[^>]*og:image[^>]*content="([^"]+)"/i);
      return om ? om[1] : null;
    } catch { return null; }
  }));
  list.forEach((it, i) => { it.cover = covers[i].status === "fulfilled" ? covers[i].value : null; });
  return list;
}
async function getSeries(url) {
  const html = await fetchHtml(url);
  const rawTitle = (html.match(/<title>([^<]+)<\/title>/i) || [])[1] || "";
  const title = decodeHtml(rawTitle.replace(/\s*-\s*Komiku\s*$/i, "").replace(/^Komik\s+/i, ""));
  const chapters = [];
  const seen = new Set();
  const re = /<a[^>]+href="([^"]*?-chapter-\d+(?:-\d+)?\/)"[^>]*>([\s\S]{0,80}?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const curl = absUrl(m[1]);
    if (seen.has(curl)) continue;
    seen.add(curl);
    const ch = chapterNumFromHref(m[1]);
    if (ch === null) continue;
    chapters.push({ title: "Chapter " + ch, chapter: ch, url: curl });
  }
  chapters.sort((a, b) => b.chapter - a.chapter);
  return { title: title || url, url, chapters, site: "komiku" };
}
async function getChapterImages(url) {
  const html = await fetchHtml(url);
  const slugM = url.match(/komiku\.org\/([a-z0-9\-]+)-chapter-/i);
  const slug = slugM ? slugM[1] : "";
  const chNum = chapterNumFromHref(url);
  const chDir = chNum !== null ? String(chNum) : "";
  const all = [];
  const seen = new Set();
  const re = /https?:\/\/img\.komiku\.org\/[^\s"'<>]+\.(?:webp|jpg|jpeg|png)/gi;
  let m;
  while ((m = re.exec(html))) {
    const u = m[0];
    if (/opening\.webp/i.test(u)) continue;
    if (seen.has(u)) continue;
    seen.add(u);
    all.push(u);
  }
  const slugOk = (u) => {
    if (!slug) return true;
    const dirM = u.match(/img\.komiku\.org\/(?:upload5|uploads)\/([^\/]+)\//i);
    if (!dirM) return false;
    const imgSlug = dirM[1];
    return slug.startsWith(imgSlug) || imgSlug.startsWith(slug);
  };
  const chOk = (u) => !chDir || u.indexOf("/" + chDir + "/") !== -1;
  let urls = all.filter((u) => slugOk(u) && chOk(u));
  if (!urls.length) urls = all.filter((u) => slugOk(u));
  if (!urls.length) urls = all;
  urls.sort((a, b) => imgOrder(a) - imgOrder(b));
  return urls;
}
async function downloadImages(urls, dir, onProgress) {
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (let i = 0; i < urls.length; i++) {
    const ext = ((urls[i].match(/\.(webp|jpg|jpeg|png)$/i) || [])[1] || "webp").toLowerCase();
    const fp = path.join(dir, String(i + 1).padStart(3, "0") + "." + ext);
    const res = await fetch(urls[i], { headers: { "User-Agent": UA, Referer: BASE + "/" } });
    if (!res.ok) throw new Error("gagal unduh gambar " + (i + 1) + " (HTTP " + res.status + ")");
    fs.writeFileSync(fp, Buffer.from(await res.arrayBuffer()));
    files.push(fp);
    if (onProgress) onProgress(i + 1, urls.length);
    await new Promise((r) => setTimeout(r, 100));
  }
  return files;
}
function runPy(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile("python3", args, { timeout: timeoutMs || 300000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message || "").trim().split("\n").slice(-2).join(" ")));
      resolve((stdout || "").trim());
    });
  });
}
async function imagesToPdf(dir, outPath) {
  await runPy([path.join(__dirname, "comic-img.py"), "pdf", dir, outPath]);
  return outPath;
}
async function imagesToJpg(dir, outDir) {
  await runPy([path.join(__dirname, "comic-img.py"), "jpg", dir, outDir]);
  const files = fs.readdirSync(outDir).filter((f) => /\.jpg$/i.test(f)).sort().map((f) => path.join(outDir, f));
  return files;
}
function safeSlug(s) {
  return String(s || "komik").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "komik";
}
function chapterDir(title, chapter) {
  return path.join(TMP_ROOT, safeSlug(title) + "-ch" + chapter + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
}
function cleanupDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

module.exports = { BASE, API, GENRES, TMP_ROOT, fetchHtml, getLatest, getGenre, getGenres, search, getSeries, getChapterImages, downloadImages, imagesToPdf, imagesToJpg, chapterDir, cleanupDir, safeSlug, titleFromSlug };
