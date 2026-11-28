"use strict";
const fs = require("fs");
const path = require("path");
const store = require("../db/store");
const komiku = require("../services/komiku");
const komikindo = require("../services/komikindo");
const nhentai = require("../services/nhentai");
const doujin = require("../services/doujin");

function svcFor(site) {
  if (site === "komikindo") return komikindo;
  if (site === "nhentai") return nhentai;
  if (site === "doujin") return doujin;
  return komiku;
}

const SITES = {
  komiku: { name: "Komiku.org", base: "https://komiku.org", ready: true },
  nhentai: { name: "nhentai.net", base: "https://nhentai.net", ready: true },
  doujin: { name: "doujin.desu.xxx", base: "https://doujin.desu.xxx", ready: true },
  komikindo: { name: "komikindo.ch", base: "https://komikindo.ch", ready: true },
};
const COMIC_STORE = new Map();
const COMIC_TTL_MS = 30 * 60 * 1000;
const PDF_MAX_BYTES = 48 * 1024 * 1024;
const MAX_IMAGES = 400;

function storePut(value) {
  const id = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  COMIC_STORE.set(id, { ...value, ts: Date.now() });
  for (const [k, v] of COMIC_STORE) if (Date.now() - v.ts > COMIC_TTL_MS) COMIC_STORE.delete(k);
  return id;
}
function storeGet(id) {
  const v = COMIC_STORE.get(id);
  if (!v || Date.now() - v.ts > COMIC_TTL_MS) { COMIC_STORE.delete(id); return null; }
  return v;
}
const COMIC_SEARCH_PENDING = new Map();
const SEARCH_TTL_MS = 10 * 60 * 1000;
function setSearchPending(userId) {
  COMIC_SEARCH_PENDING.set(userId, { ts: Date.now() });
}
function getSearchPending(userId) {
  const v = COMIC_SEARCH_PENDING.get(userId);
  if (!v || Date.now() - v.ts > SEARCH_TTL_MS) { COMIC_SEARCH_PENDING.delete(userId); return null; }
  return v;
}
function clearSearchPending(userId) {
  COMIC_SEARCH_PENDING.delete(userId);
}
const COMIC_CODE_PENDING = new Map();
const CODE_TTL_MS = 10 * 60 * 1000;
function setCodePending(userId) {
  COMIC_CODE_PENDING.set(userId, { ts: Date.now() });
}
function getCodePending(userId) {
  const v = COMIC_CODE_PENDING.get(userId);
  if (!v || Date.now() - v.ts > CODE_TTL_MS) { COMIC_CODE_PENDING.delete(userId); return null; }
  return v;
}
function clearCodePending(userId) {
  COMIC_CODE_PENDING.delete(userId);
}
function backRow() {
  return [{ text: "⬅️ Kembali", data: "menu:comic" }];
}
function siteOf(ctx) {
  try { return store.getComicSite(ctx.userId) || "komiku"; } catch { return "komiku"; }
}
function genreWord(site) {
  return site === "nhentai" ? "Tag" : "Genre";
}
function titleFromSlug(slug) {
  return String(slug || "komik").split("-").map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(" ");
}
function parseKomikuUrl(arg) {
  const u = String(arg || "").trim();
  const ch = u.match(/^(?:https?:\/\/)?komiku\.org\/([a-z0-9\-]+)-chapter-(\d+(?:-\d+)?)\/?$/i);
  if (ch) {
    const chNum = ch[2].includes("-") ? parseFloat(ch[2].replace("-", ".")) : parseFloat(ch[2]);
    return { kind: "chapter", slug: ch[1], chapter: chNum, url: "https://komiku.org/" + ch[1] + "-chapter-" + ch[2] + "/", site: "komiku" };
  }
  const se = u.match(/^(?:https?:\/\/)?komiku\.org\/manga\/([a-z0-9\-]+)\/?$/i);
  if (se) return { kind: "series", slug: se[1], url: "https://komiku.org/manga/" + se[1] + "/", site: "komiku" };
  return null;
}
function parseKomikindoUrl(arg) {
  const u = String(arg || "").trim();
  const ch = u.match(/^(?:https?:\/\/)?komikindo\.ch\/([a-z0-9\-]+)-chapter-(\d+(?:\.\d+)?)\/?$/i);
  if (ch) return { kind: "chapter", slug: ch[1], chapter: parseFloat(ch[2]), url: "https://komikindo.ch/" + ch[1] + "-chapter-" + ch[2] + "/", site: "komikindo" };
  const se = u.match(/^(?:https?:\/\/)?komikindo\.ch\/komik\/([a-z0-9\-]+)\/?$/i);
  if (se) return { kind: "series", slug: se[1], url: "https://komikindo.ch/komik/" + se[1] + "/", site: "komikindo" };
  return null;
}
function parseNhentaiUrl(arg) {
  const u = String(arg || "").trim();
  const g = u.match(/^(?:https?:\/\/)?nhentai\.net\/g\/(\d+)\/?$/i);
  if (g) return { kind: "gallery", galleryId: parseInt(g[1], 10), url: "https://nhentai.net/g/" + g[1] + "/", site: "nhentai" };
  return null;
}
function parseDoujinUrl(arg) {
  const u = String(arg || "").trim();
  const se = u.match(/^(?:https?:\/\/)?doujin\.desu(?:\.xxx)?\/manga\/([a-z0-9\-]+)\/?$/i);
  if (se) return { kind: "series", slug: se[1], url: "https://doujin.desu.xxx/manga/" + se[1] + "/", site: "doujin" };
  const rd = u.match(/^(?:https?:\/\/)?doujin\.desu(?:\.xxx)?\/reader\/([a-z0-9\-]+)\/?$/i);
  if (rd) return { kind: "chapter", chapterId: rd[1], url: "https://doujin.desu.xxx/api/chapters/" + rd[1], site: "doujin" };
  return null;
}
function parseComicUrl(arg) {
  return parseKomikuUrl(arg) || parseKomikindoUrl(arg) || parseNhentaiUrl(arg) || parseDoujinUrl(arg);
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
  return {
    update(pct) {
      const p = Math.max(0, Math.min(100, Math.floor(Number(pct) || 0)));
      if (!canEdit || !msgId || p === lastPct) return;
      const now = Date.now();
      if (p < 100 && now - lastEdit < 1500) return;
      lastPct = p; lastEdit = now;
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
function chLabel(entry) {
  if ((entry.site || "komiku") === "nhentai") return entry.chapter + " halaman";
  return "Chapter " + entry.chapter;
}
async function showChapterCard(ctx, entry, nav) {
  const id = storePut({ type: "chapter", title: entry.title, chapter: entry.chapter, url: entry.url, site: entry.site || "komiku" });
  const siteName = (SITES[entry.site || "komiku"] || {}).name || "Komiku.org";
  const buttons = [];
  if (nav && nav.seriesId && typeof nav.index === "number" && nav.total > 1) {
    const row = [];
    if (nav.index + 1 < nav.total) row.push({ text: "⬅️ Chapter Sebelumnya", data: "comicch:" + nav.seriesId + ":" + (nav.index + 1) });
    if (nav.index - 1 >= 0) row.push({ text: "Chapter Berikutnya ➡️", data: "comicch:" + nav.seriesId + ":" + (nav.index - 1) });
    if (row.length) buttons.push(row);
  }
  buttons.push([{ text: "📕 Download PDF", data: "comicdl:" + id + ":pdf" }]);
  buttons.push([{ text: "🖼️ Download Gambar", data: "comicdl:" + id + ":img" }]);
  buttons.push(backRow());
  await ctx.reply({
    text: entry.title + " — " + chLabel(entry) + "\nSitus: " + siteName + "\n\nPilih format unduhan:",
    buttons,
  });
  return true;
}
async function showCodeCard(ctx, g) {
  const entry = { title: g.title, chapter: g.numPages, url: g.url, site: "nhentai" };
  const id = storePut({ type: "chapter", title: entry.title, chapter: entry.chapter, url: entry.url, site: "nhentai" });
  const buttons = [
    [{ text: "📕 Download PDF", data: "comicdl:" + id + ":pdf" }],
    [{ text: "🖼️ Download Gambar", data: "comicdl:" + id + ":img" }],
    backRow(),
  ];
  const shortTitle = entry.title.length > 150 ? entry.title.slice(0, 150) + "…" : entry.title;
  const caption = shortTitle + " — " + g.numPages + " halaman\nKode: #" + g.id + " | nhentai.net\n\nPilih format unduhan:";
  if (g.thumb) {
    await ctx.reply({ photo: g.thumb, text: caption, buttons });
    return true;
  }
  return await showChapterCard(ctx, entry);
}
async function doCodeLookup(ctx, input) {
  const s = String(input || "").trim();
  let code = null;
  const urlMatch = parseNhentaiUrl(s);
  if (urlMatch) code = urlMatch.galleryId;
  else {
    const numMatch = s.match(/^(\d{1,7})$/);
    if (numMatch) code = parseInt(numMatch[1], 10);
  }
  if (!code) {
    await ctx.reply("❌ Kode tidak dikenali.\nMasukkan angka kode Nhentai saja, contoh: 700223\natau link galeri https://nhentai.net/g/700223/");
    return true;
  }
  try {
    const g = await nhentai.getGallery(code);
    return await showCodeCard(ctx, g);
  } catch (e) {
    await ctx.reply("❌ Galeri #" + code + " tidak ditemukan atau gagal dibuka: " + (e.message || e));
    return true;
  }
}
async function showSeriesCard(ctx, series, page) {
  const total = series.chapters.length;
  const totalPages = Math.max(1, Math.ceil(total / 10));
  const p = Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages);
  const start = (p - 1) * 10;
  const id = storePut({ type: "series", title: series.title, url: series.url, chapters: series.chapters, site: series.site || "komiku" });
  const list = series.chapters.slice(start, start + 10);
  const buttons = list.map((c, i) => [{ text: c.title, data: "comicch:" + id + ":" + (start + i) }]);
  const navRow = [];
  if (p < totalPages) navRow.push({ text: "⬅️ Sebelumnya", data: "comicchap:" + id + ":" + (p + 1) });
  if (p > 1) navRow.push({ text: "Berikutnya ➡️", data: "comicchap:" + id + ":" + (p - 1) });
  if (navRow.length) buttons.push(navRow);
  if (p < totalPages) buttons.push([{ text: "⏮️ Lompat ke Ch 1", data: "comicchap:" + id + ":" + totalPages }]);
  buttons.push(backRow());
  const lines = list.map((c, i) => (start + i + 1) + ". " + c.title).join("\n");
  await ctx.reply({
    text: series.title + "\nTotal chapter: " + total + " — Halaman " + p + "/" + totalPages + "\n\n" + lines + "\n\nPilih chapter untuk diunduh:",
    buttons,
  });
  return true;
}
async function showGenreMenu(ctx, page) {
  const site = siteOf(ctx);
  const svc = svcFor(site);
  let list = [];
  try { list = await svc.getGenres(); } catch {}
  if (!list || !list.length) list = komiku.GENRES.map((g) => ({ slug: g.slug, name: g.name, count: 0 }));
  const perPage = 20;
  const totalPages = Math.max(1, Math.ceil(list.length / perPage));
  const p = Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages);
  const start = (p - 1) * perPage;
  const slice = list.slice(start, start + perPage);
  const rows = [];
  for (let i = 0; i < slice.length; i += 2) {
    const row = [{ text: slice[i].name, data: "comicgenre:" + slice[i].slug }];
    if (slice[i + 1]) row.push({ text: slice[i + 1].name, data: "comicgenre:" + slice[i + 1].slug });
    rows.push(row);
  }
  const navRow = [];
  if (p > 1) navRow.push({ text: "⬅️ Sebelumnya", data: "comicgenres:" + (p - 1) });
  if (p < totalPages) navRow.push({ text: "Berikutnya ➡️", data: "comicgenres:" + (p + 1) });
  if (navRow.length) rows.push(navRow);
  rows.push(backRow());
  const gw = genreWord(site);
  await ctx.reply({
    text: "🏷️ Pilih " + gw + " — " + SITES[site].name + " (" + list.length + " " + gw.toLowerCase() + ") — Halaman " + p + "/" + totalPages + "\n\nPilih salah satu " + gw.toLowerCase() + " untuk melihat komiknya:",
    buttons: rows,
  });
  return true;
}
async function showGenreResults(ctx, genreName, items, site, slug, page) {
  const p = Math.max(1, parseInt(page, 10) || 1);
  const rows = [];
  const lines = [];
  items.forEach((it, i) => {
    if (it.galleryId) {
      const id = storePut({ type: "chapter", title: it.title, chapter: it.chapter, url: it.url, site: site || "nhentai" });
      const label = it.title + " — " + it.chapter + " hal";
      rows.push([{ text: label, data: "comic:" + id }]);
      lines.push((i + 1) + ". " + label);
    } else {
      const id = storePut({ type: "series", title: it.title, url: it.seriesUrl, chapter: it.chapter, chapterUrl: it.url, site: site || "komiku" });
      const label = it.chapter !== undefined && it.chapter !== null ? it.title + " — Ch " + it.chapter : it.title;
      rows.push([{ text: label, data: "comic:" + id }]);
      lines.push((i + 1) + ". " + label);
    }
  });
  const navRow = [];
  if (p > 1) navRow.push({ text: "⬅️ Sebelumnya", data: "comicgenrep:" + slug + ":" + (p - 1) });
  if (items.length >= 10) navRow.push({ text: "Berikutnya ➡️", data: "comicgenrep:" + slug + ":" + (p + 1) });
  if (navRow.length) rows.push(navRow);
  rows.push(backRow());
  await ctx.reply({
    text: "🏷️ " + genreWord(site) + " " + genreName + " — Halaman " + p + "\n\n" + lines.join("\n") + "\n\nKetuk judul untuk melihat daftar chapter-nya:",
    buttons: rows,
  });
  return true;
}
async function doSearch(ctx, query) {
  const q = String(query || "").trim();
  if (!q) { await ctx.reply("Ketik judul komik yang dicari."); return true; }
  const site = siteOf(ctx);
  const svc = svcFor(site);
  const s = SITES[site];
  try {
    const items = await svc.search(q, 10);
    if (!items.length) {
      await ctx.reply("❌ Tidak ada hasil untuk \"" + q + "\" di " + ((s && s.name) || site) + ".\nCoba kata kunci lain atau periksa ejaannya.");
      return true;
    }
    const rows = [];
    const lines = [];
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      const cover = it.cover || it.thumb || null;
      let id;
      let label;
      if (it.chapter !== undefined && it.chapter !== null && it.url) {
        id = storePut({ type: "chapter", title: it.title, chapter: it.chapter, url: it.url, site });
        label = it.title + " — " + chLabel({ title: it.title, chapter: it.chapter, site });
      } else {
        id = storePut({ type: "series", title: it.title, url: it.seriesUrl, site });
        label = it.title;
      }
      if (cover) {
        const cap = (label.length > 150 ? label.slice(0, 150) + "…" : label) + "\n\nKetuk untuk memilih format unduhan:";
        await ctx.reply({
          photo: cover,
          text: cap,
          buttons: [[{ text: "📖 Buka", data: "comic:" + id }], backRow()],
        });
      } else {
        rows.push([{ text: label, data: "comic:" + id }]);
        lines.push((idx + 1) + ". " + label);
      }
    }
    if (rows.length) {
      rows.push(backRow());
      await ctx.reply({
        text: "🔍 Hasil pencarian \"" + q + "\" — " + ((s && s.name) || site) + "\n\n" + lines.join("\n") + "\n\nKetuk judul untuk memilih format unduhan:",
        buttons: rows,
      });
    }
  } catch (e) {
    await ctx.reply("❌ Gagal mencari: " + (e.message || e));
  }
  return true;
}
async function downloadChapter(ctx, entry, fmt) {
  const svc = svcFor(entry.site || "komiku");
  const label = "Mengunduh " + entry.title + " (" + chLabel(entry) + ")";
  const prog = await progressStart(ctx, label);
  const dir = svc.chapterDir(entry.title, entry.chapter);
  let pdfPath = null;
  let jpgDir = null;
  try {
    const urls = await svc.getChapterImages(entry.url);
    if (!urls.length) throw new Error("tidak ada gambar chapter yang ditemukan di halaman ini");
    const use = urls.slice(0, MAX_IMAGES);
    prog.update(5);
    await svc.downloadImages(use, dir, (done, total) => prog.update(5 + Math.floor((done / total) * 70)));
    if (fmt === "pdf") {
      pdfPath = path.join(dir, svc.safeSlug(entry.title) + "-ch" + entry.chapter + ".pdf");
      await svc.imagesToPdf(dir, pdfPath);
      prog.update(95);
      const size = fs.statSync(pdfPath).size;
      if (size > PDF_MAX_BYTES) {
        await prog.finish("❌ PDF-nya " + (size / 1048576).toFixed(1) + " MB, di atas batas kirim bot (48 MB).\nCoba Download Gambar saja — gambar dikirim per album jadi tetap bisa.");
        return true;
      }
      await prog.finish("✅ Selesai, mengirim PDF (" + use.length + " halaman)...");
      await ctx.replyFile(pdfPath, entry.title + " — " + chLabel(entry) + " (PDF)");
    } else {
      jpgDir = dir + "-jpg";
      const jpgs = await svc.imagesToJpg(dir, jpgDir);
      prog.update(95);
      await prog.finish("✅ Selesai, mengirim " + jpgs.length + " gambar...");
      if (typeof ctx.sendAlbum === "function") {
        await ctx.sendAlbum(jpgs.map((f) => ({ img: f, caption: entry.title + " — " + chLabel(entry) })));
      } else {
        for (const f of jpgs) await ctx.replyFile(f, entry.title + " — " + chLabel(entry));
      }
    }
    return true;
  } catch (e) {
    await prog.finish("❌ Gagal mengunduh: " + (e.message || e));
    return true;
  } finally {
    svc.cleanupDir(dir);
    if (pdfPath) { try { fs.unlinkSync(pdfPath); } catch {} }
    if (jpgDir) svc.cleanupDir(jpgDir);
  }
}
async function handle(ctx) {
  const text = (ctx.text || "").trim();
  let m;
  if (text.startsWith("/")) {
    clearSearchPending(ctx.userId);
    clearCodePending(ctx.userId);
  } else if (text && getCodePending(ctx.userId)) {
    clearCodePending(ctx.userId);
    return await doCodeLookup(ctx, text);
  } else if (text && getSearchPending(ctx.userId)) {
    clearSearchPending(ctx.userId);
    return await doSearch(ctx, text);
  }
  if (/^\/komiksitus(\s|$)/i.test(text)) {
    const cur = siteOf(ctx);
    const rows = Object.keys(SITES).map((id) => {
      const s = SITES[id];
      const mark = id === cur ? " ✅" : "";
      const soon = s.ready ? "" : " 🚧";
      return [{ text: s.name + mark + soon, data: "comicsite:" + id }];
    });
    rows.push(backRow());
    await ctx.reply({
      text: "🌐 Pilih Situs Komik\n\nSitus aktif: " + (SITES[cur] || {}).name + "\n\nSitus bertanda 🚧 masih disiapkan — ketuk untuk melihat kenapa.",
      buttons: rows,
    });
    return true;
  }
  if ((m = text.match(/^\/komiksitus_pilih\s+([a-z]+)/i))) {
    const id = m[1].toLowerCase();
    const s = SITES[id];
    if (!s) { await ctx.reply("Situs tidak dikenal."); return true; }
    if (!s.ready) {
      await ctx.reply("🚧 " + s.name + " masih disiapkan.\n\n" + (s.note || "") + "\n\nUntuk sekarang yang bisa dipakai: Komiku.org, komikindo.ch, nhentai.net, dan doujin.desu.xxx.");
      return true;
    }
    try { store.setComicSite(ctx.userId, id); } catch {}
    await ctx.reply("✅ Situs komik diubah ke " + s.name + ".\nRilisan baru dan unduhan sekarang memakai situs ini.");
    return true;
  }
  if (/^\/komikbaru(\s|$)/i.test(text)) {
    const site = siteOf(ctx);
    const s = SITES[site];
    if (!s || !s.ready) {
      await ctx.reply("🚧 " + (s ? s.name : site) + " masih disiapkan.\n\n" + ((s && s.note) || "") + "\n\nUntuk sekarang yang bisa dipakai: Komiku.org, komikindo.ch, nhentai.net, dan doujin.desu.xxx.");
      return true;
    }
    try {
      const items = await svcFor(site).getLatest(10);
      if (!items.length) { await ctx.reply("Tidak ada rilisan baru yang ditemukan di " + s.name + "."); return true; }
      const rows = [];
      const lines = [];
      items.forEach((it, i) => {
        const id = storePut({ type: "chapter", title: it.title, chapter: it.chapter, url: it.url, site });
        const label = it.title + " — " + chLabel({ title: it.title, chapter: it.chapter, site });
        rows.push([{ text: label, data: "comic:" + id }]);
        lines.push((i + 1) + ". " + label);
      });
      rows.push(backRow());
      await ctx.reply({ text: "🆕 Rilisan Terbaru — " + s.name + "\n\n" + lines.join("\n") + "\n\nKetuk judul untuk memilih format unduhan:", buttons: rows });
    } catch (e) {
      await ctx.reply("❌ Gagal mengambil rilisan terbaru: " + (e.message || e));
    }
    return true;
  }
  if ((m = text.match(/^\/komikchapter\s+([a-z0-9]+)/i))) {
    const entry = storeGet(m[1]);
    if (!entry) { await ctx.reply("Data komik sudah kedaluwarsa. Buka lagi dari /komikbaru."); return true; }
    if (entry.type === "series") {
      if (entry.chapters) return await showSeriesCard(ctx, entry);
      try {
        const series = await svcFor(entry.site || "komiku").getSeries(entry.url);
        if (!series.chapters.length) { await ctx.reply("Tidak ada chapter yang ditemukan di seri ini."); return true; }
        return await showSeriesCard(ctx, series);
      } catch (e) {
        await ctx.reply("❌ Gagal membuka seri: " + (e.message || e));
        return true;
      }
    }
    return await showChapterCard(ctx, entry);
  }
  if ((m = text.match(/^\/komikchappage\s+([a-z0-9]+)\s+(\d+)/i))) {
    const series = storeGet(m[1]);
    if (!series || !series.chapters) { await ctx.reply("Data komik sudah kedaluwarsa. Buka lagi dari /komikbaru."); return true; }
    return await showSeriesCard(ctx, series, Number(m[2]));
  }
  if ((m = text.match(/^\/komikch\s+([a-z0-9]+)\s+(\d+)/i))) {
    const series = storeGet(m[1]);
    if (!series || !series.chapters || !series.chapters[Number(m[2])]) {
      await ctx.reply("Data komik sudah kedaluwarsa. Buka lagi dari /komikbaru.");
      return true;
    }
    const c = series.chapters[Number(m[2])];
    return await showChapterCard(ctx, { title: series.title, chapter: c.chapter, url: c.url, site: series.site || "komiku" }, { seriesId: m[1], index: Number(m[2]), total: series.chapters.length });
  }
  if ((m = text.match(/^\/komikdl\s+([a-z0-9]+)\s+(pdf|img)/i))) {
    const entry = storeGet(m[1]);
    if (!entry || entry.type !== "chapter") {
      await ctx.reply("Data komik sudah kedaluwarsa. Buka lagi dari /komikbaru.");
      return true;
    }
    return await downloadChapter(ctx, entry, m[2].toLowerCase());
  }
  if ((m = text.match(/^\/komikgenrelist\s+(\d+)/i))) {
    return await showGenreMenu(ctx, Number(m[1]));
  }
  if (/^\/komikgenre(\s|$)/i.test(text)) {
    const parts = text.replace(/^\/komikgenre/i, "").trim().split(/\s+/);
    const arg = (parts[0] || "").toLowerCase();
    const page = Math.max(1, parseInt(parts[1], 10) || 1);
    if (!arg) {
      return await showGenreMenu(ctx, 1);
    }
    const site = siteOf(ctx);
    let genre = null;
    try {
      const gl = await svcFor(site).getGenres();
      genre = gl.find((g) => g.slug === arg);
    } catch {}
    if (!genre) {
      if (site === "nhentai") {
        genre = { slug: arg, name: titleFromSlug(arg) };
      } else {
        genre = komiku.GENRES.find((g) => g.slug === arg);
      }
    }
    const gw = genreWord(site);
    if (!genre) { await ctx.reply(gw + " tidak dikenal. Pilih dari daftar /komikgenre."); return true; }
    try {
      const items = await svcFor(site).getGenre(genre.slug, 10, page);
      if (!items.length) {
        if (page > 1) {
          await ctx.reply({
            text: "📄 Sudah halaman terakhir di " + gw.toLowerCase() + " " + genre.name + ".",
            buttons: [[{ text: "⬅️ Sebelumnya", data: "comicgenrep:" + genre.slug + ":" + (page - 1) }], backRow()],
          });
          return true;
        }
        await ctx.reply("Tidak ada komik di " + gw.toLowerCase() + " " + genre.name + "."); return true;
      }
      return await showGenreResults(ctx, genre.name, items, site, genre.slug, page);
    } catch (e) {
      await ctx.reply("❌ Gagal mengambil " + gw.toLowerCase() + " " + genre.name + ": " + (e.message || e));
      return true;
    }
  }
  if ((m = text.match(/^\/(komikcari)(?:\s+(.+))?$/i))) {
    const arg = (m[2] || "").trim();
    if (!arg) {
      clearCodePending(ctx.userId);
      setSearchPending(ctx.userId);
      await ctx.reply("🔍 Cari Judul Komik\n\nKetik judul komik yang dicari:");
      return true;
    }
    clearSearchPending(ctx.userId);
    return await doSearch(ctx, arg);
  }
  if ((m = text.match(/^\/(komikcode)(?:\s+(.+))?$/i))) {
    const arg = (m[2] || "").trim();
    if (!arg) {
      clearSearchPending(ctx.userId);
      setCodePending(ctx.userId);
      await ctx.reply("🔢 Kode Doujin — nhentai.net\n\nMasukkan kode doujin Nhentai (angka saja, contoh: 700223):");
      return true;
    }
    clearCodePending(ctx.userId);
    return await doCodeLookup(ctx, arg);
  }
  if ((m = text.match(/^\/(komikpdf|komikimg)(?:\s+(.+))?$/i))) {
    const fmt = m[1].toLowerCase() === "komikpdf" ? "pdf" : "img";
    const arg = (m[2] || "").trim();
    if (!arg) {
      await ctx.reply("Kirim link chapter/galeri, contoh:\n/" + m[1].toLowerCase() + " https://komiku.org/one-piece-chapter-1199/\n/" + m[1].toLowerCase() + " https://komikindo.ch/overgeared-chapter-349/\n/" + m[1].toLowerCase() + " https://nhentai.net/g/1/\n/" + m[1].toLowerCase() + " https://doujin.desu.xxx/manga/navinavi/\n\nAtau pilih dari /komikbaru lalu ketuk judulnya.");
      return true;
    }
    const parsed = parseComicUrl(arg);
    if (!parsed) {
      await ctx.reply("Link tidak dikenali. Pakai link chapter atau link seri dari komiku.org, komikindo.ch, galeri nhentai.net/g/<id>/, atau seri doujin.desu.xxx/manga/<slug>/.");
      return true;
    }
    if (parsed.kind === "series") {
      try {
        const series = await svcFor(parsed.site).getSeries(parsed.url);
        if (!series.chapters.length) { await ctx.reply("Tidak ada chapter yang ditemukan di seri ini."); return true; }
        return await showSeriesCard(ctx, series);
      } catch (e) {
        await ctx.reply("❌ Gagal membuka seri: " + (e.message || e));
        return true;
      }
    }
    if (parsed.kind === "gallery") {
      try {
        const g = await nhentai.getGallery(parsed.galleryId);
        return await downloadChapter(ctx, { title: g.title, chapter: g.numPages, url: g.url, site: "nhentai" }, fmt);
      } catch (e) {
        await ctx.reply("❌ Gagal membuka galeri: " + (e.message || e));
        return true;
      }
    }
    if (parsed.kind === "chapter" && parsed.site === "doujin") {
      try {
        const ch = await doujin.fetchApi(parsed.url);
        return await downloadChapter(ctx, { title: ch.manga_title || titleFromSlug(parsed.chapterId), chapter: ch.chapter_number, url: parsed.url, site: "doujin" }, fmt);
      } catch (e) {
        await ctx.reply("❌ Gagal membuka chapter: " + (e.message || e));
        return true;
      }
    }
    return await downloadChapter(ctx, { title: titleFromSlug(parsed.slug), chapter: parsed.chapter, url: parsed.url, site: parsed.site }, fmt);
  }
  return null;
}

module.exports = { handle };
