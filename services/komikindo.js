"use strict";
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const BASE = "https://komikindo.ch";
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
function titleFromSlug(slug) {
  return String(slug || "komik").split("-").map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(" ");
}
function chapterNumFromHref(href) {
  const m = String(href || "").match(/-chapter-(\d+)(?:\.(\d+))?\//i);
  if (!m) return null;
  return m[2] ? parseFloat(m[1] + "." + m[2]) : parseFloat(m[1]);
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
async function getLatest(limit) {
  const html = await fetchHtml(BASE + "/");
  const bySlug = new Map();
  const re = /<a[^>]+href="((?:https:\/\/komikindo\.ch)?\/([a-z0-9\-]+)-chapter-(\d+(?:\.\d+)?)\/)"[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const slug = m[2];
    const ch = parseFloat(m[3]);
    const prev = bySlug.get(slug);
    if (!prev || ch > prev.chapter) {
      bySlug.set(slug, { title: titleFromSlug(slug), slug, chapter: ch, url: absUrl(m[1]), site: "komikindo" });
    }
  }
  return [...bySlug.values()].slice(0, limit || 10);
}
function filmListSection(html) {
  const start = html.indexOf('class="film-list"');
  if (start < 0) return html;
  const end = html.indexOf('<div class="pagination"', start);
  return end > start ? html.slice(start, end) : html.slice(start);
}
function parseSeriesLinks(html, limit) {
  const section = filmListSection(html);
  const items = [];
  const seen = new Set();
  const h3 = {};
  const h3re = /<h3[^>]*>\s*<a[^>]+href="((?:https:\/\/komikindo\.ch)?\/komik\/([a-z0-9\-]+)\/?)"[^>]*>([\s\S]*?)<\/a>\s*<\/h3>/gi;
  let hm;
  while ((hm = h3re.exec(section))) {
    const t = decodeHtml(hm[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
    if (t) h3[absUrl(hm[1])] = t;
  }
  const re = /<a[^>]+href="((?:https:\/\/komikindo\.ch)?\/komik\/([a-z0-9\-]+)\/?)"[^>]*>([\s\S]{0,400}?)<\/a>/gi;
  let m;
  while ((m = re.exec(section))) {
    const url = absUrl(m[1]);
    if (seen.has(url)) continue;
    seen.add(url);
    const slug = m[2].replace(/^\d+-/, "");
    let title = h3[url];
    if (!title) {
      const text = decodeHtml(m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
      title = text && text.length > 1 && text.length < 120 ? text : titleFromSlug(slug);
    }
    const imgM = m[3].match(/<img[^>]+src="([^"]+)"/i);
    const cover = imgM ? imgM[1] : null;
    items.push({ title, slug, seriesUrl: url, cover, site: "komikindo" });
    if (items.length >= (limit || 10)) break;
  }
  return items;
}
let GENRE_CACHE = null;
let GENRE_CACHE_AT = 0;
async function getGenres() {
  const now = Date.now();
  if (GENRE_CACHE && now - GENRE_CACHE_AT < 6 * 3600 * 1000) return GENRE_CACHE;
  const bySlug = new Map();
  for (const g of GENRES) bySlug.set(g.slug, { slug: g.slug, name: g.name, count: 0 });
  try {
    const home = await fetchHtml(BASE + "/");
    const links = [];
    const lre = /<a[^>]+href="((?:https:\/\/komikindo\.ch)?\/komik\/[a-z0-9\-]+\/?)"[^>]*>/gi;
    let lm;
    while ((lm = lre.exec(home)) && links.length < 10) {
      const u = absUrl(lm[1]);
      if (!links.includes(u)) links.push(u);
    }
    for (const u of links) {
      try {
        const sh = await fetchHtml(u);
        const gre = /<a[^>]+href="(?:https:\/\/komikindo\.ch)?\/genres\/([a-z0-9\-]+)\/?"[^>]*>([^<]+)<\/a>/gi;
        let gm;
        while ((gm = gre.exec(sh))) {
          const slug = gm[1];
          if (!bySlug.has(slug)) bySlug.set(slug, { slug, name: decodeHtml(gm[2].trim()), count: 0 });
        }
      } catch {}
    }
  } catch {}
  const list = [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name));
  GENRE_CACHE = list;
  GENRE_CACHE_AT = now;
  return list;
}
async function getGenre(slug, limit, page) {
  const p = Math.max(1, parseInt(page, 10) || 1);
  const html = await fetchHtml(BASE + "/genres/" + encodeURIComponent(slug) + "/" + (p > 1 ? "page/" + p + "/" : ""));
  return parseSeriesLinks(html, limit);
}
async function search(query, limit) {
  const html = await fetchHtml(BASE + "/?s=" + encodeURIComponent(query));
  return parseSeriesLinks(html, limit);
}
async function getSeries(url) {
  const html = await fetchHtml(url);
  const rawTitle = (html.match(/<title>([^<]+)<\/title>/i) || [])[1] || "";
  const title = decodeHtml(rawTitle.replace(/\s*-\s*KomikIndo\s*$/i, "").replace(/^Komik\s+/i, ""));
  const chapters = [];
  const seen = new Set();
  const re = /<a[^>]+href="((?:https:\/\/komikindo\.ch)?\/[a-z0-9\-]+-chapter-(\d+(?:\.\d+)?)\/)"[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const curl = absUrl(m[1]);
    if (seen.has(curl)) continue;
    seen.add(curl);
    const ch = parseFloat(m[2]);
    chapters.push({ title: "Chapter " + ch, chapter: ch, url: curl });
  }
  chapters.sort((a, b) => b.chapter - a.chapter);
  return { title: title || url, url, chapters, site: "komikindo" };
}
async function getChapterImages(url) {
  const html = await fetchHtml(url);
  const imgs = [];
  const seen = new Set();
  const re = /https?:\/\/[^"'\s<>]+\/media\/\d+\/chapter-[^\/]+\/[^"'\s<>]+?_(\d+)\.(?:webp|jpg|jpeg|png)/gi;
  let m;
  while ((m = re.exec(html))) {
    const u = m[0];
    if (seen.has(u)) continue;
    seen.add(u);
    imgs.push({ url: u, n: parseInt(m[1], 10) });
  }
  imgs.sort((a, b) => a.n - b.n);
  return imgs.map((i) => i.url);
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

module.exports = { BASE, GENRES, TMP_ROOT, fetchHtml, getLatest, getGenre, getGenres, search, getSeries, getChapterImages, downloadImages, imagesToPdf, imagesToJpg, chapterDir, cleanupDir, safeSlug, titleFromSlug };
