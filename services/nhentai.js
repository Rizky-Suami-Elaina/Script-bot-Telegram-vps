"use strict";
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const BASE = "https://nhentai.net";
const API = "https://nhentai.net/api/v2";
const IMG = "https://i.nhentai.net";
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
function fetchJson(url, timeoutMs) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs || 30000);
  return fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: ctl.signal })
    .then(async (r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    })
    .finally(() => clearTimeout(t));
}
function cleanTitle(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}
function galleryTitle(g) {
  const t = g.title || {};
  return cleanTitle(t.pretty || t.english || g.english_title || g.title || ("nhentai #" + g.id));
}
function toEntry(g) {
  const thumbPath = typeof g.thumbnail === "string" ? g.thumbnail : (g.thumbnail && g.thumbnail.path);
  return {
    title: galleryTitle(g),
    galleryId: g.id,
    chapter: g.num_pages || (g.pages ? g.pages.length : 0),
    numPages: g.num_pages || (g.pages ? g.pages.length : 0),
    url: BASE + "/g/" + g.id + "/",
    thumb: thumbPath ? "https://t.nhentai.net/" + thumbPath : null,
    site: "nhentai",
  };
}
async function getLatest(limit) {
  const j = await fetchJson(API + "/galleries?page=1&per_page=" + (limit || 10));
  const list = j.result || [];
  return list.slice(0, limit || 10).map(toEntry);
}
async function search(query, limit, page) {
  const p = Math.max(1, parseInt(page, 10) || 1);
  const j = await fetchJson(API + "/search?query=" + encodeURIComponent(query) + "&page=" + p);
  const list = j.result || [];
  return list.slice(0, limit || 10).map(toEntry);
}
async function getGenre(slug, limit, page) {
  return await search("tag:\"" + slug + "\"", limit, page);
}
let TAG_CACHE = null;
let TAG_CACHE_AT = 0;
async function getGenres() {
  const now = Date.now();
  if (TAG_CACHE && now - TAG_CACHE_AT < 6 * 3600 * 1000) return TAG_CACHE;
  try {
    const j = await fetchJson(API + "/tags/tag?page=1");
    const list = (j.result || []).map((t) => ({ slug: t.slug, name: t.name, count: t.count || 0 }));
    if (list.length) { TAG_CACHE = list; TAG_CACHE_AT = now; return list; }
  } catch {}
  return GENRES.map((g) => ({ slug: g.slug, name: g.name, count: 0 }));
}
async function getGallery(id) {
  const j = await fetchJson(API + "/galleries/" + id);
  const thumbPath = j.thumbnail && j.thumbnail.path;
  const thumb = thumbPath ? "https://t.nhentai.net/" + thumbPath : ((j.pages && j.pages[0]) ? IMG + "/" + j.pages[0].path : null);
  return {
    id: j.id,
    mediaId: j.media_id,
    title: galleryTitle(j),
    numPages: j.num_pages || (j.pages ? j.pages.length : 0),
    pages: (j.pages || []).map((p) => ({ number: p.number, path: p.path, width: p.width, height: p.height })),
    thumb,
    url: BASE + "/g/" + j.id + "/",
    site: "nhentai",
  };
}
function galleryIdFromUrl(url) {
  const m = String(url || "").match(/nhentai\.net\/g\/(\d+)/i);
  if (m) return parseInt(m[1], 10);
  const n = String(url || "").match(/^(\d+)$/);
  if (n) return parseInt(n[1], 10);
  return null;
}
async function getChapterImages(url) {
  const id = galleryIdFromUrl(url);
  if (!id) throw new Error("link nhentai tidak dikenali");
  const g = await getGallery(id);
  if (!g.pages.length) throw new Error("tidak ada halaman di galeri ini");
  return g.pages.map((p) => IMG + "/" + p.path);
}
async function downloadImages(urls, dir, onProgress) {
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (let i = 0; i < urls.length; i++) {
    const ext = ((urls[i].match(/\.(jpg|jpeg|png|webp|gif)$/i) || [])[1] || "jpg").toLowerCase();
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
  return String(s || "nhentai").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "nhentai";
}
function chapterDir(title, chapter) {
  return path.join(TMP_ROOT, safeSlug(title) + "-g" + chapter + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
}
function cleanupDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

module.exports = { BASE, API, IMG, GENRES, TMP_ROOT, fetchJson, getLatest, getGenre, getGenres, search, getGallery, getChapterImages, downloadImages, imagesToPdf, imagesToJpg, chapterDir, cleanupDir, safeSlug, galleryIdFromUrl };
