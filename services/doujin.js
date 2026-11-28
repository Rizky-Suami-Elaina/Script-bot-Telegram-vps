"use strict";
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const BASE = "https://doujin.desu.xxx";
const API = "https://doujin.desu.xxx/api";
const TMP_ROOT = "/tmp/wa-tg-dl/comic";
const GENRES = [
  { slug: "big-breast", name: "Big Breast" },
  { slug: "sole-female", name: "Sole Female" },
  { slug: "sole-male", name: "Sole Male" },
  { slug: "nakadashi", name: "Nakadashi" },
  { slug: "group", name: "Group" },
  { slug: "blowjob", name: "Blowjob" },
  { slug: "paizuri", name: "Paizuri" },
  { slug: "school-uniform", name: "School Uniform" },
  { slug: "ahegao", name: "Ahegao" },
  { slug: "uncensored", name: "Uncensored" },
  { slug: "futanari", name: "Futanari" },
  { slug: "tentacles", name: "Tentacles" },
  { slug: "elf", name: "Elf" },
  { slug: "milf", name: "MILF" },
  { slug: "mother", name: "Mother" },
  { slug: "glasses", name: "Glasses" },
  { slug: "dark-skin", name: "Dark Skin" },
  { slug: "defloration", name: "Defloration" },
  { slug: "rape", name: "Rape" },
  { slug: "monster-girl", name: "Monster Girl" },
];
const RO = "doujindesu-scrapers-cannot-read-this-super-secret-salt-2026-v2";
const FO = 36e5;

function sn(t) {
  const s = RO + "_" + t;
  let r = 0;
  for (let l = 0; l < s.length; l++) { r = (r << 5) - r + s.charCodeAt(l); r |= 0; }
  let i = "";
  let c = Math.abs(r) || 123456789;
  for (let l = 0; l < 32; l++) { c = (c * 1664525 + 1013904223) % 4294967296; i += String.fromCharCode(33 + c % 93); }
  return i;
}
function xl() {
  const t = Date.now();
  const s = Math.floor(t / FO);
  return [sn(s), sn(s - 1), sn(s + 1)];
}
function uo(t, s) {
  const r = [];
  for (let m = 0; m < t.length; m += 2) { const g = t.substring(m, m + 2); if (!g) break; r.push(parseInt(g, 16)); }
  const i = [];
  const c = s.length;
  let l = 42;
  for (let m = 0; m < r.length; m++) { const g = r[m]; const f = s.charCodeAt(m % c); const v = g ^ f ^ m * 13 ^ l; i.push(String.fromCharCode(v & 255)); l = (l + g) % 256; }
  return i.join("");
}
function ml(t, s) {
  return JSON.parse(decodeURIComponent(uo(t, s)));
}
function decrypt(enc) {
  const keys = xl();
  for (const k of keys) {
    try { return ml(enc, k); } catch {}
  }
  throw new Error("gagal membuka data doujin.desu");
}
async function fetchApi(u) {
  const r = await fetch(u, { headers: { "User-Agent": UA, Referer: BASE + "/" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = await r.json();
  if (j && typeof j === "object" && j._enc_resp_) return decrypt(j._enc_resp_);
  return j;
}
function decodeHtml(s) {
  return String(s || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#039;|&#39;/g, "'").replace(/&nbsp;/g, " ");
}
function titleFromSlug(slug) {
  return String(slug || "komik").split("-").map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(" ");
}
function safeSlug(s) {
  return String(s || "komik").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "komik";
}
function slugFromUrl(url) {
  const m = String(url || "").match(/\/manga\/([a-z0-9\-]+)\/?/i);
  return m ? m[1] : String(url || "").trim();
}
function chapterIdFromUrl(url) {
  const m = String(url || "").match(/\/chapters\/([a-z0-9\-]+)/i) || String(url || "").match(/\/reader\/([a-z0-9\-]+)/i);
  if (m) return m[1];
  if (/^[a-z0-9]{8}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12}$/i.test(String(url || "").trim())) return String(url).trim();
  return null;
}
function latestChapter(manga) {
  const chs = (manga.chapters || []).slice().sort((a, b) => (b.chapter_number || 0) - (a.chapter_number || 0));
  return chs[0] || null;
}
function toChapterEntry(manga) {
  const ch = latestChapter(manga);
  if (!ch) return null;
  return { title: manga.title, slug: manga.slug, seriesUrl: BASE + "/manga/" + manga.slug + "/", chapter: ch.chapter_number, chapterId: ch.id, url: API + "/chapters/" + ch.id, site: "doujin" };
}
function toSeriesEntry(manga) {
  const ch = latestChapter(manga);
  return { title: manga.title, slug: manga.slug, seriesUrl: BASE + "/manga/" + manga.slug + "/", chapter: ch ? ch.chapter_number : undefined, chapterId: ch ? ch.id : undefined, url: ch ? API + "/chapters/" + ch.id : BASE + "/manga/" + manga.slug + "/", cover: manga.cover_url || null, site: "doujin" };
}
function toList(arr) {
  return (Array.isArray(arr) ? arr : []).filter((m) => m && m.slug && m.title);
}
async function getLatest(limit) {
  const data = await fetchApi(API + "/manga?sort=latest&limit=" + (limit || 10));
  return toList(data).map(toChapterEntry).filter(Boolean).slice(0, limit || 10);
}
async function search(query, limit, page) {
  const p = Math.max(1, parseInt(page, 10) || 1);
  const off = (p - 1) * (limit || 10);
  const data = await fetchApi(API + "/manga?search=" + encodeURIComponent(query) + "&limit=" + (limit || 10) + "&offset=" + off);
  return toList(data).map(toSeriesEntry).slice(0, limit || 10);
}
async function getGenre(slug, limit, page) {
  const p = Math.max(1, parseInt(page, 10) || 1);
  const off = (p - 1) * (limit || 10);
  const data = await fetchApi(API + "/manga?genre=" + encodeURIComponent(slug) + "&limit=" + (limit || 10) + "&offset=" + off);
  return toList(data).map(toSeriesEntry).slice(0, limit || 10);
}
let GENRE_CACHE = null;
let GENRE_CACHE_AT = 0;
async function getGenres() {
  const now = Date.now();
  if (GENRE_CACHE && now - GENRE_CACHE_AT < 6 * 3600 * 1000) return GENRE_CACHE;
  try {
    const data = await fetchApi(API + "/manga?sort=latest&limit=30");
    const bySlug = new Map();
    for (const m of toList(data)) {
      for (const g of (m.manga_genres || [])) {
        const gg = g.genres || g;
        if (gg && gg.slug && gg.name && !bySlug.has(gg.slug)) bySlug.set(gg.slug, { slug: gg.slug, name: gg.name, count: 0 });
      }
    }
    const list = [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name));
    if (list.length >= 10) { GENRE_CACHE = list; GENRE_CACHE_AT = now; return list; }
  } catch {}
  return GENRES.map((g) => ({ slug: g.slug, name: g.name, count: 0 }));
}
async function getSeries(url) {
  const slug = slugFromUrl(url);
  const m = await fetchApi(API + "/manga/" + encodeURIComponent(slug));
  const chs = (m.chapters || []).slice().sort((a, b) => (b.chapter_number || 0) - (a.chapter_number || 0));
  return {
    title: m.title,
    url: BASE + "/manga/" + m.slug + "/",
    site: "doujin",
    chapters: chs.map((c) => ({ chapter: c.chapter_number, title: "Chapter " + c.chapter_number, chapterId: c.id, url: API + "/chapters/" + c.id })),
  };
}
async function getChapterImages(url) {
  const id = chapterIdFromUrl(url);
  if (!id) throw new Error("ID chapter doujin tidak ditemukan");
  const ch = await fetchApi(API + "/chapters/" + encodeURIComponent(id));
  const urls = (ch.content_urls || []).filter(Boolean);
  if (!urls.length) throw new Error("tidak ada gambar chapter yang ditemukan di halaman ini");
  const numOf = (u) => {
    try {
      const name = decodeURIComponent(String(u).split("?")[0].split("/").pop() || "");
      const m = name.match(/(\d+)/);
      return m ? parseInt(m[1], 10) : 0;
    } catch { return 0; }
  };
  return urls.slice().sort((a, b) => numOf(a) - numOf(b));
}
async function downloadImages(urls, dir, onProgress) {
  fs.mkdirSync(dir, { recursive: true });
  const total = urls.length;
  for (let i = 0; i < total; i++) {
    const r = await fetch(urls[i], { headers: { "User-Agent": UA, Referer: BASE + "/" } });
    if (!r.ok) throw new Error("HTTP " + r.status + " saat mengunduh gambar " + (i + 1));
    const buf = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(path.join(dir, String(i + 1).padStart(3, "0") + ".webp"), buf);
    if (onProgress) onProgress(Math.round(((i + 1) / total) * 100));
    await new Promise((res) => setTimeout(res, 100));
  }
  return total;
}
function runPy(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile("python3", args, { timeout: timeoutMs || 300000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message || "").trim().slice(0, 300)));
      resolve(stdout);
    });
  });
}
async function imagesToPdf(srcDir, outPdf) {
  await runPy([path.join(__dirname, "comic-img.py"), "pdf", srcDir, outPdf]);
  return outPdf;
}
async function imagesToJpg(srcDir, outDir) {
  await runPy([path.join(__dirname, "comic-img.py"), "jpg", srcDir, outDir]);
  const files = fs.readdirSync(outDir).filter((f) => /\.jpg$/i.test(f)).sort().map((f) => path.join(outDir, f));
  return files;
}
function chapterDir(title, chapter) {
  return path.join(TMP_ROOT, safeSlug(title) + "-ch" + chapter + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
}
function cleanupDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

module.exports = { BASE, API, GENRES, TMP_ROOT, fetchApi, getLatest, getGenre, getGenres, search, getSeries, getChapterImages, downloadImages, imagesToPdf, imagesToJpg, chapterDir, cleanupDir, safeSlug, titleFromSlug, chapterIdFromUrl, decrypt };
