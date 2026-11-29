"use strict";

require("dotenv").config?.() || (() => { try { require("fs").readFileSync(".env", "utf8").split("\n").forEach((l) => { const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ""); }); } catch {} })();

const store = require("./db/store");
const path = require("path");
const ai = require("./commands/ai");
const dlCmd = require("./commands/dl");
const toolsCmd = require("./commands/tools");
const funCmd = require("./commands/fun");
const animeCmd = require("./commands/anime");
const wpCmd = require("./commands/wallpaper");
const reminderCmd = require("./commands/reminder");
const utilityCmd = require("./commands/utility");
const sysmonCmd = require("./commands/sysmon");
const { attachMonitoring, notifyStartup, startHealthCheck } = require("./core/monitor");
const { sweepStartup, startSweeper } = require("./core/temp");
const { chatReply } = ai;

const PREFIX = process.env.PREFIX || "/";
const OWNER = process.env.OWNER_ID || ""; 
const OWNERS = (process.env.OWNER_IDS || OWNER).split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
function isOwner(ctx) {
  if (ctx.senderUser && OWNERS.some((o) => o.replace(/^@/,"").toLowerCase() === ctx.senderUser)) return true;
  if (!OWNERS.length) return false;
  if (OWNERS.includes(ctx.userId)) return true;
  if (ctx.platform === "wa" && OWNERS.some((o) => o.startsWith("wa:") && ctx.userId.includes(o.slice(3)))) return true;
  return false;
}

const dlLimits = new Map();
function dlLimitKey(ctx) {
  return String(ctx.userId || ctx.senderUser || ctx.chatId || "");
}
function dlKindFor(text) {
  const t = (text || "").toLowerCase();
  if (t.indexOf("komikpdf") !== -1 || t.indexOf("topdf") !== -1 || t.indexOf("todocx") !== -1) return "heavy";
  if (t.indexOf("komikimg") !== -1 || t.indexOf("komikdl") !== -1 || t.indexOf("nekopoi") !== -1 || t.indexOf("nhentai") !== -1 || t.indexOf("doujin") !== -1) return "comic";
  if (t.indexOf("/dl") !== -1 || t.indexOf("/mp3") !== -1 || t.indexOf("/ytv") !== -1 || t.indexOf("/yta") !== -1 || t.indexOf("http://") !== -1 || t.indexOf("https://") !== -1) return "download";
  return "";
}
function checkDownloadLimit(ctx, kind) {
  if (isOwner(ctx)) return null;
  const key = dlLimitKey(ctx);
  if (!key) return null;
  const now = Date.now();
  let st = dlLimits.get(key);
  if (!st) {
    st = { active: 0, heavy: 0, stamps: [], comicStamps: [] };
    dlLimits.set(key, st);
  }
  st.stamps = st.stamps.filter(function (x) { return now - x < 10 * 60 * 1000; });
  st.comicStamps = st.comicStamps.filter(function (x) { return now - x < 5 * 60 * 1000; });
  if (kind === "comic" && st.comicStamps.length >= 2) {
    const wait = Math.ceil((5 * 60 * 1000 - (now - st.comicStamps[0])) / 1000);
    return "Batas komik/doujin: maks 2 chapter atau kode per 5 menit. Coba lagi dalam " + wait + " detik ya.";
  }
  if (kind === "heavy" && st.heavy >= 1) {
    return "Kamu sudah punya 1 tugas berat yang berjalan. Tunggu sampai selesai dulu ya.";
  }
  if (st.active >= 2) {
    return "Kamu sudah punya 2 unduhan aktif. Tunggu salah satunya selesai dulu ya.";
  }
  if (st.stamps.length >= 5) {
    const wait = Math.ceil((10 * 60 * 1000 - (now - st.stamps[0])) / 60000);
    return "Batas unduhan: maks 5 unduhan per 10 menit. Coba lagi dalam " + wait + " menit ya.";
  }
  return null;
}
function dlLimitStart(ctx, kind) {
  const st = dlLimits.get(dlLimitKey(ctx));
  if (!st) return;
  st.active += 1;
  if (kind === "heavy") st.heavy += 1;
  st.stamps.push(Date.now());
  if (kind === "comic") st.comicStamps.push(Date.now());
}
function dlLimitUndo(ctx, kind) {
  const st = dlLimits.get(dlLimitKey(ctx));
  if (!st) return;
  st.stamps.pop();
  if (kind === "comic") st.comicStamps.pop();
}
async function runDownloadLimited(ctx, kind, fn) {
  if (!kind) return fn();
  const reason = checkDownloadLimit(ctx, kind);
  if (reason) {
    await ctx.reply("⛔ " + reason);
    return true;
  }
  dlLimitStart(ctx, kind);
  let r;
  try {
    r = await fn();
  } finally {
    const st = dlLimits.get(dlLimitKey(ctx));
    if (st) {
      st.active = Math.max(0, st.active - 1);
      if (kind === "heavy") st.heavy = Math.max(0, st.heavy - 1);
    }
  }
  if (r === null || r === undefined) dlLimitUndo(ctx, kind);
  return r;
}
function extractTitle(html) {
  const lower = html.toLowerCase();
  const a = lower.indexOf("<title");
  if (a === -1) return "";
  const b = lower.indexOf(">", a);
  const c = lower.indexOf("</title>", b);
  if (b === -1 || c === -1) return "";
  return html.slice(b + 1, c).trim().slice(0, 80);
}
const SCRAPER_SAMPLES = [
  { name: "tiktok", url: "https://www.tiktok.com/", marker: "tiktok" },
  { name: "youtube", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", marker: "dQw4w9WgXcQ" },
  { name: "instagram", url: "https://www.instagram.com/", marker: "instagram" },
  { name: "facebook", url: "https://www.facebook.com/", marker: "facebook" },
  { name: "x", url: "https://x.com/", marker: "x.com" },
  { name: "capcut", url: "https://www.capcut.com/", marker: "capcut" },
  { name: "pinterest", url: "https://www.pinterest.com/", marker: "pinterest" },
  { name: "spotify", url: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC", marker: "spotify" },
  { name: "soundcloud", url: "https://soundcloud.com/", marker: "soundcloud" },
  { name: "mediafire", url: "https://www.mediafire.com/", marker: "mediafire" },
  { name: "komiku", url: "https://komiku.org/", marker: "komiku" },
  { name: "komikindo", url: "https://komikindo.ch/", marker: "komikindo" },
  { name: "nhentai", url: "https://nhentai.net/api/gallery/1", marker: "title" },
  { name: "doujin", url: "https://doujin.desu.xxx/", marker: "doujin" }
];
async function testScraperOne(sample) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 15000);
  try {
    const res = await fetch(sample.url, { method: "GET", signal: ctrl.signal, redirect: "follow", headers: { "user-agent": "Mozilla/5.0", Range: "bytes=0-200000" } });
    const body = await res.text();
    const title = extractTitle(body);
    const found = body.toLowerCase().indexOf(sample.marker) !== -1;
    const ok = Boolean(res.ok && title && found);
    return sample.name + ": " + (ok ? "OK" : "GAGAL") + " - " + (title || "-") + " - " + (found ? "konten ditemukan" : "konten tidak ditemukan");
  } catch (e) {
    return sample.name + ": GAGAL - " + String((e && e.message) || e).slice(0, 80);
  } finally {
    clearTimeout(timer);
  }
}
async function runTestScraper(text) {
  const parts = text.split(" ").filter(function (p) { return p; });
  const arg = (parts[1] || "all").toLowerCase();
  let list = SCRAPER_SAMPLES;
  if (arg !== "all") {
    list = SCRAPER_SAMPLES.filter(function (s) { return s.name === arg; });
    if (list.length === 0) return "Platform tidak dikenal: " + arg + ". Pakai: /testscraper [nama_platform|all]";
  }
  const lines = ["Hasil /testscraper (" + arg + "):"];
  for (const sample of list) {
    lines.push(await testScraperOne(sample));
  }
  lines.push("Selesai.");
  return lines.join(String.fromCharCode(10));
}
function normalize(text) {
  let t = (text || "").trim();
  t = t.replace(/^([!./]\w+)@\S+/i, "$1");
  if (/^[!./]/.test(t)) return "/" + t.slice(1);
  return t;
}

async function onMessage(ctx) {
  const text = normalize(ctx.text || "");
  const { userId, platform, reply } = ctx;
  store.getUser(userId, platform);
  try { store.touchChat(platform, ctx.chatId, ctx.chatTitle || (ctx.isGroup ? "" : ctx.senderName)); } catch {}
  try { store.sweepExpired(); } catch {}

  if (ctx.isGroup && !/^\/(mod|owner|sh|kick|tendang|promote|demote|tutup|buka|tagall|admin|info|setname|warn)(\s|$)/i.test(text)) {
    try {
      const modHit = require("./commands/mod").check({ ...ctx, text, isOwner: isOwner(ctx) });
      if (modHit) {
        if (modHit.deleteMsg && typeof ctx.deleteMessage === "function") {
          try { await ctx.deleteMessage(); } catch {}
        }
        if (modHit.action === "kick" && typeof ctx.kickUser === "function") {
          try { await ctx.kickUser(); }
          catch (e) { await reply(modHit.msg + "\n(kick gagal, jadikan bot admin: " + e.message + ")"); return; }
          await reply(modHit.msg);
          return;
        }
        await reply(modHit.msg);
        if (modHit.action === "kick") return;
        return;
      }
    } catch {}
  }

  if (text === "/testscraper" || text.indexOf("/testscraper ") === 0) {
  if (!isOwner(ctx)) return reply("Khusus owner.");
  return reply(await runTestScraper(text));
}

if (text.startsWith("/owner")) {
    if (!isOwner(ctx)) return reply("Khusus owner.");
    const sub = text.split(/\s+/)[1] || "";
    if (sub === "stats") {
      const s = store.getStats();
      return reply(`User setup AI: ${s.usersSetup}\nBalasan AI: ${s.aiReplies}`);
    }
    return reply(OWNER_MENU);
  }

  if (/^\/sh(\s|$)/.test(text)) {
    if (!OWNERS.length || !isOwner(ctx)) return reply("Khusus owner.");
    const cmd = text.replace(/^\/sh\s*/i, "").trim();
    if (!cmd) return reply("Pakai: /sh perintah  contoh: /sh df -h");
    const { execFile } = require("child_process");
    const out = await new Promise((resolve) => {
      execFile("bash", ["-c", cmd], { timeout: 30000, maxBuffer: 64 * 1024, cwd: "/root" }, (err, stdout, stderr) => {
        resolve({ err, stdout: String(stdout || ""), stderr: String(stderr || "") });
      });
    });
    let res = (out.stdout + (out.stderr ? "\n[stderr]\n" + out.stderr : "")).trim() || "(tanpa output)";
    if (out.err && out.err.killed) res = "Timeout 30 detik, proses dihentikan.\n" + res;
    else if (out.err && out.err.code) res = "[exit " + out.err.code + "]\n" + res;
    if (res.length > 3500) res = res.slice(0, 3500) + "\n... (dipotong)";
    return reply(res);
  }

  {
    const res = await require("./commands/owner").handle({ ...ctx, text, isOwner: isOwner(ctx) });
    if (res !== null && res !== undefined) return;
  }

  if (/^\/(ping|id)(\s|$)/i.test(text)) {
    if (/^\/ping(\s|$)/i.test(text)) return reply("Hidup! Bot WA+Telegram AI.");
    return reply("ID kamu: " + userId);
  }
  if (/^\/(help|menu)(\s|$)/i.test(text)) return reply({ photo: MENU_IMAGES.main, buttons: MENU_BUTTONS });
  if (/^\/panduan(\s|$)/i.test(text)) {
    const arg = text.split(/\s+/)[1] || "";
    const key = (arg.match(/^(\d|convert|comic|anime)$/) || [])[1];
    const body = key && GUIDE[key] ? GUIDE[key] : GUIDE_ALL;
    const buttons = key === "1" ? MENU_1_BUTTONS : key === "2" ? MENU_2_BUTTONS : key === "3" ? MENU_3_BUTTONS : key === "4" ? MENU_4_BUTTONS : key === "5" ? MENU_5_BUTTONS : key === "6" ? MENU_6_BUTTONS : key === "7" ? MENU_7_BUTTONS : key === "8" ? (isOwner(ctx) ? MENU_8_BUTTONS : MENU_8_BUTTONS_PUBLIC) : key === "convert" ? MENU_CONVERT_BUTTONS : key === "comic" ? MENU_COMIC_BUTTONS : key === "anime" ? MENU_ANIME_BUTTONS : MENU_BACK_BUTTON;
    if (key && MENU_IMAGES[key]) return reply({ photo: MENU_IMAGES[key], buttons });
    return reply({ text: "```" + body + "```", buttons });
  }
  if (/^\/start(\s|$)/i.test(text)) return reply({ photo: MENU_IMAGES.main, buttons: MENU_BUTTONS });

  const aiQ = text.replace(/^\/ai\s*/i, "");
  if (/^\/ai(\s|$)/i.test(text) && aiQ && !/^(setup_pilih|setup|status|ganti|reset)\b/i.test(aiQ)) {
    try { await chatReply(ctx, aiQ); }
    catch (e) { await reply("AI error: " + e.message); }
    return;
  }

  let r = await ai.handle({ ...ctx, text, isOwner: isOwner(ctx) });
  if (r !== null && r !== undefined) return;
  r = await require("./commands/promo").handle({ ...ctx, text, isOwner: isOwner(ctx) });
  if (r !== null && r !== undefined) return;
  r = await require("./commands/auto").handle({ ...ctx, text, isOwner: isOwner(ctx) });
  if (r !== null && r !== undefined) return;
  r = await require("./commands/mod").handle({ ...ctx, text, isOwner: isOwner(ctx) });
  if (r !== null && r !== undefined) return;
  r = await require("./commands/admin").handle({ ...ctx, text, isOwner: isOwner(ctx) });
  if (r !== null && r !== undefined) return;
  r = await require("./commands/convert").handle({ ...ctx, text });
  if (r !== null && r !== undefined) return;
  r = await require("./commands/cookie").handle({ ...ctx, text, isOwner: isOwner(ctx) });
  if (r !== null && r !== undefined) return;
  r = await runDownloadLimited(ctx, dlKindFor(text), function () { return require("./commands/comic").handle({ ...ctx, text }); });
  if (r !== null && r !== undefined) return;
  r = await runDownloadLimited(ctx, dlKindFor(text), function () { return dlCmd.handle({ ...ctx, text }); });
  if (r !== null && r !== undefined) return;
  r = await toolsCmd.handle({ ...ctx, text });
  if (r !== null && r !== undefined) return;
  r = await reminderCmd.handle({ ...ctx, text });
  if (r !== null && r !== undefined) return;
  r = await utilityCmd.handle({ ...ctx, text });
  if (r !== null && r !== undefined) return;
  r = await sysmonCmd.handle({ ...ctx, text, isOwner: isOwner(ctx) });
  if (r !== null && r !== undefined) return;
  r = await funCmd.handle({ ...ctx, text }, store);
  if (r !== null && r !== undefined) return;
  r = await animeCmd.handle({ ...ctx, text });
  if (r !== null && r !== undefined) return;
  r = await wpCmd.handle({ ...ctx, text });
  if (r !== null && r !== undefined) return;
  r = await require("./commands/stiker").handle({ ...ctx, text });
  if (r !== null && r !== undefined) return;

  const user = store.getUser(userId, platform);
  if (!ctx.isGroup && user.setup_step && user.setup_step !== "idle") {
    const done = await ai.handleSetupFlow({ ...ctx, text: ctx.text });
    if (done) return;
  }

  if (ctx.text && !text.startsWith("/")) {
    if (ctx.isGroup) return; 
    try { await chatReply(ctx, ctx.text); }
    catch (e) { await reply("AI error: " + e.message); }
    return;
  }
  await reply("Tidak dikenal. Ketik /help.");
}

const FILE_TTL_MS = parseInt(process.env.FILE_TTL_MIN || "3", 10) * 60 * 1000;
const MAX_FILE_BYTES = 150 * 1024 * 1024;
const PENDING_DIR = process.env.PENDING_DIR || "/tmp/wa-tg-pending";

function pendingPath(userId, name) {
  const fs = require("fs");
  fs.mkdirSync(PENDING_DIR, { recursive: true });
  const safe = String(userId).replace(/[^a-zA-Z0-9_-]/g, "_") + "__" + Date.now() + "__" + String(name || "file").replace(/[^a-zA-Z0-9._-]/g, "_");
  return require("path").join(PENDING_DIR, safe);
}

async function onFile(ctx) {
  const { userId, platform, filePath, name, reply, replyFile, senderName } = ctx;
  const fs = require("fs");
  store.getUser(userId, platform);
  const user = store.getUser(userId, platform);
  let cred = user.api_key ? user : null;
  if (!cred && typeof store.getOwnerCreds === "function") {
    try { cred = store.getOwnerCreds(process.env.OWNER_IDS ? process.env.OWNER_IDS.split(/[\s,]+/) : (process.env.OWNER_ID ? [process.env.OWNER_ID] : [])); } catch {}
  }
  if (!cred || !cred.api_key) {
    try { fs.unlinkSync(filePath); } catch {}
    await reply("AI owner belum disetup. Minta owner ketik /ai setup dulu.");
    return;
  }
  if (/\.apk$/i.test(name || "") || /vnd\.android\.package/i.test(name || "")) {
    try { fs.unlinkSync(filePath); } catch {}
    await reply("File APK tidak diterima dan tidak disimpan di VPS.");
    return;
  }
  let size = 0;
  try { size = fs.statSync(filePath).size; } catch {}
  if (size > MAX_FILE_BYTES) {
    try { fs.unlinkSync(filePath); } catch {}
    await reply("File kebesaran, maksimal 150 MB. Tidak disimpan.");
    return;
  }
  
  if (/\.(mp4|mov|mkv|webm|avi|3gp|m4v)$/i.test(name || "")) {
    const dl = require("./services/downloader");
    await reply("Video diterima, lagi dikonversi ke MP3...");
    let mp3 = null;
    try {
      mp3 = await dl.videoToMp3(filePath);
      if (replyFile) await replyFile(mp3, "Hasil konversi MP3 dari " + (name || "video") + ".");
      else await reply("Konversi selesai tapi tidak bisa kirim file di platform ini.");
    } catch (e) {
      await reply("Gagal konversi ke MP3: " + e.message);
    } finally {
      dl.safeUnlink(filePath);
      dl.safeUnlink(mp3);
    }
    return;
  }
  const dest = pendingPath(userId, name);
  try { fs.copyFileSync(filePath, dest); } catch (e) {
    await reply("Gagal simpan file: " + e.message);
    return;
  }
  try { fs.unlinkSync(filePath); } catch {}
  store.clearPendingExcept(userId, dest);
  store.setPending(userId, dest, name, senderName, Date.now() + FILE_TTL_MS);
  const menit = Math.round(FILE_TTL_MS / 60000);
  await reply(`File "${name}" tersimpan (${(size / 1048576).toFixed(1)} MB). Gunakan /tanya pertanyaan untuk analisis file.`);
}

const OWNER_MENU = `MENU OWNER

[1] Kelola AI
1. /ai setup untuk hubungkan AI (provider, model, API key)
2. /ai status untuk lihat AI yang aktif
3. /ai ganti untuk ganti model AI
4. /ai reset untuk hapus API key + riwayat chat
5. /model sama dengan /ai ganti
6. /lupa untuk hapus riwayat chat

[2] VPS dan Grup
7. /sh perintah untuk jalankan perintah di VPS (contoh: /sh df -h)
8. /promo menit pesan untuk kirim promo terjadwal ke chat ini
9. /promo list hapus clear untuk kelola jadwal promo
10. /auto untuk status pengingat otomatis grup ini
11. /auto sholat on off untuk pengingat tiap waktu sholat
12. /auto zona wib wita wit untuk pilih zona waktu
13. /auto libur on off untuk ucapan libur nasional
14. /mod untuk moderasi grup (filter kata, antilink, warn, welcome)

[3] Kelola Bot
15. /broadcast teks untuk kirim pesan ke semua chat
16. /chats untuk lihat chat yang pernah memakai bot
17. /stats untuk statistik pemakaian + RAM + uptime
18. /backup untuk kirim file database ke chat ini
19. /restart untuk restart service bot
20. /sysinfo /systop /syslog /sysdisk SysGuard VPS
21. /owner stats untuk statistik pemakaian AI`;

const GUIDE = {
  1: `[1] AI dan File
Kirim file langsung ke chat (tanpa perintah):
  .log .txt .docx .pdf .csv .json / gambar
Bot merangkum isinya lalu membalas.

Kalau mau tanya lanjutan soal file itu:
  1. kirim filenya
  2. ketik /tanya apa isi kesimpulannya?
File disimpan 3 menit, maks 150 MB, APK ditolak.`,
  2: `[2] Download dan Musik
Cara cepat: ketuk tombol platform di menu Download, lalu kirim link/judul/username-nya — bot langsung mengunduh, tanpa perlu ketik perintah.
/dl <link>  unduh video apa pun
/mp3 <link>  unduh jadi MP3
/potong <link> 0:30-1:30  potong audio
Atau cukup kirim link-nya (bot auto deteksi).

YouTube: /ytv <url> video, /yta <url> MP3
TikTok: /tiktok <url>, /ttimg <url> foto, /playtiktok <kata kunci>
Instagram: /ig <url>, /igstory <username>, /ighighlight <username>
Facebook: /fb <url> | Twitter/X: /x <url>
Threads: /threads <url> | CapCut: /capcut <url>
Spotify: /spotify <link/judul> | Apple Music: /applemusic <judul>
File: /gdrive, /mf, /terabox, /pd, /krakendl, /sfile down <url>
Lainnya: /pin2 <url>, /pixiv <kata kunci>, /wattpadsearch <judul>, /moewalls <kata kunci>, /nekopoi <judul>, /fetch <link>
/dlhelp <nama>  cara pakai, contoh: /dlhelp tiktok`,
  3: `[3] Tools
/kalk 12*8+5        kalkulator
/cuaca Jakarta      cuaca terkini
/tr en halo apa kabar  translate
/wiki Soekarno      ringkasan Wikipedia
/qr teks            gambar QR
/short link         perpendek URL
/jam wib            wib/wita/wit/tokyo/mekah
/sholat Jakarta     jadwal sholat hari ini
/gempa              gempa terkini BMKG
/gempa list         5 gempa terakhir
/kurs               kurs rupiah hari ini
/kurs 100 SGD       nominal tertentu
/bmi 170 65         cek berat ideal
/umur 17-08-1995    hitung umur
/quran 2:255        ayat + terjemahan
/quran acak         ayat random
/ip example.com     DNS + lokasi server
/libur              cek hari libur nasional`,
  4: `[4] Anime & Manga
Pilih sub menu:
  🎌 Anime — jadwal anime, wallpaper, stiker teks
  📚 Komik/Manga — baca & unduh komik

Ketuk salah satu tombol di atas untuk membuka sub menunya.`,
  anime: `[Anime]
/anime 5               rilisan ongoing
/anime summer 2019     per musim
/anime 12 juni 2025    rilis di tanggal itu
/anime juli 2025       sebulan penuh
/wallpaper 1-5         wallpaper (alias /wp)
/smeme halo sayang     stiker teks
/svgif halo sayang     stiker teks bergerak
/stiker                kirim gambar + caption ini`,
  5: `[5] Fun
/quote /joke /fakta /pantun    hiburan teks
/dadu /koin /suit batu         permainan
/ramal /tebak /jawab /nama Budi   ramalan & kuis`,
  6: `[6] Pengingat
/ingatkan 10m minum obat
/ingatkan 2j rapat
/ingatkan besok 08:00 olahraga
/ingatkan 17/10 20:00 bayar listrik
/ingat list        daftar pengingat
/ingat hapus 3     batalkan nomor 3
/ingat clear       hapus semua
Tanpa tanggal = WIB, maks 400 hari.`,
  7: `[7] Admin Grup
Hanya owner/admin grup. Bot harus admin.
/kick        reply pesan target
/promote     jadikan admin
/demote      cabut admin
/tutup       kunci grup
/buka        buka grup
/tagall pesan   tag anggota
/admin       daftar admin
/info        info grup
/setname Nama Baru
/warn        peringatan manual
/mod antilink on   hapus link otomatis`,
  8: `[8] Owner Menu
/ping     cek bot hidup
/id       lihat ID kamu
/menu     daftar perintah
/panduan  penjelasan tiap fitur

Owner saja:
/owner         menu owner
/owner stats   statistik pemakaian AI
/ai setup      hubungkan AI
/sh perintah   jalankan perintah shell
/broadcast     pesan ke semua chat
/chats         chat terdaftar
/stats         statistik bot
/backup        file database
/restart       restart bot
/sysinfo       RAM disk load VPS
/systop        top proses RAM
/syslog        log bot 30 baris
/sysdisk       folder terbesar`,
  convert: `[Convert File]
/topdf    ubah Word (.docx/.doc) jadi PDF
/todocx   ubah PDF jadi Word (.docx)
Cara pakai: kirim file dengan caption perintahnya.
Contoh: kirim laporan.pdf dengan caption /todocx.
Batas file 20 MB.`,
  comic: `[Komik / Manga]
/komikbaru   rilisan komik terbaru
/komikgenre  pilih genre/tag komik
/komikcari   cari judul komik
/komikcode   cari doujin Nhentai pakai kode (contoh: /komikcode 700223)
/komiksitus  pilih situs target komik
/komikpdf    unduh komik jadi PDF
/komikimg    unduh komik jadi gambar
Situs aktif: Komiku.org.`,
};

const GUIDE_ALL = Object.keys(GUIDE).sort().map((k) => GUIDE[k]).join("\n\n");

const MENU_IMAGES = {
  main: path.join(__dirname, "assets", "menu-main.jpg"),
  1: path.join(__dirname, "assets", "menu-ai.jpg"),
  2: path.join(__dirname, "assets", "menu-download.jpg"),
  3: path.join(__dirname, "assets", "menu-tools.jpg"),
  4: path.join(__dirname, "assets", "menu-fun.jpg"),
  5: path.join(__dirname, "assets", "menu-fun.jpg"),
  6: path.join(__dirname, "assets", "menu-reminder.jpg"),
  7: path.join(__dirname, "assets", "menu-admin.jpg"),
  8: path.join(__dirname, "assets", "menu-other.jpg"),
  anime: path.join(__dirname, "assets", "menu-fun.jpg"),
  convert: path.join(__dirname, "assets", "menu-tools.jpg"),
  comic: path.join(__dirname, "assets", "menu-fun.jpg"),
};
const MENU_BUTTONS = [
  [{ text: "🤖 AI & File", data: "menu:1" }, { text: "⬇️ Download", data: "menu:2" }],
  [{ text: "🛠️ Tools", data: "menu:3" }, { text: "🎌 Anime & Manga", data: "menu:4" }],
  [{ text: "🎮 Fun", data: "menu:5" }, { text: "⏰ Pengingat", data: "menu:6" }],
  [{ text: "👥 Admin Grup", data: "menu:7" }, { text: "👑 Owner Menu", data: "menu:8" }],
  [{ text: "⚙️ Setup AI", data: "menu:ai" }],
];
const MENU_BACK_BUTTON = [[{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }]];
const MENU_1_BUTTONS = [
  [{ text: "⚙️ Setup AI", data: "cmd:aisetup" }, { text: "📊 Status AI", data: "cmd:aistatus" }],
  [{ text: "🔄 Ganti Model", data: "cmd:aiganti" }, { text: "❓ Tanya File", data: "cmd:tanya" }],
  [{ text: "🧹 Hapus Riwayat", data: "cmd:lupa" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }],
];
const MENU_2_BUTTONS = [
  [{ text: "🎬 YouTube Video", data: "dl:ytv" }, { text: "🎵 YouTube MP3", data: "dl:yta" }],
  [{ text: "🎵 TikTok", data: "dl:tiktok" }, { text: "🖼️ TikTok Foto", data: "dl:ttimg" }],
  [{ text: "🔍 Play TikTok", data: "dl:playtiktok" }, { text: "📸 Instagram", data: "dl:ig" }],
  [{ text: "📖 IG Story", data: "dl:igstory" }, { text: "✨ IG Highlight", data: "dl:ighighlight" }],
  [{ text: "👍 Facebook", data: "dl:fb" }, { text: "🐦 Twitter / X", data: "dl:twitter" }],
  [{ text: "🧵 Threads", data: "dl:threads" }, { text: "✂️ CapCut", data: "dl:capcut" }],
  [{ text: "🟢 Spotify", data: "dl:spotify" }, { text: "🍎 Apple Music", data: "dl:applemusic" }],
  [{ text: "💾 GDrive", data: "dl:gdrive" }, { text: "📁 MediaFire", data: "dl:mediafire" }],
  [{ text: "📦 Terabox", data: "dl:terabox" }, { text: "🗂️ PixelDrain", data: "dl:pixeldrain" }],
  [{ text: "🔗 KrakenFiles", data: "dl:krakendl" }, { text: "📄 Sfile", data: "dl:sfile" }],
  [{ text: "📌 Pinterest", data: "dl:pinterest" }, { text: "🎨 Pixiv", data: "dl:pixiv" }],
  [{ text: "📚 Wattpad", data: "dl:wattpad" }, { text: "🖼️ MoeWalls", data: "dl:moewalls" }],
  [{ text: "📖 Nekopoi", data: "dl:nekopoi" }, { text: "📥 Fetch Link", data: "dl:fetch" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }],
];
const MENU_3_BUTTONS = [
  [{ text: "🧮 Kalkulator", data: "cmd:kalk" }, { text: "🌤️ Cuaca", data: "cmd:cuaca" }],
  [{ text: "🔤 Translate", data: "cmd:tr" }, { text: "📖 Wikipedia", data: "cmd:wiki" }],
  [{ text: "🔳 QR", data: "cmd:qr" }, { text: "🔗 Perpendek URL", data: "cmd:short" }],
  [{ text: "🕐 Jam", data: "cmd:jam" }, { text: "🕌 Sholat", data: "cmd:sholat" }],
  [{ text: "🌋 Gempa", data: "cmd:gempa" }, { text: "💱 Kurs", data: "cmd:kurs" }],
  [{ text: "⚖️ BMI", data: "cmd:bmi" }, { text: "🎂 Umur", data: "cmd:umur" }],
  [{ text: "📿 Quran", data: "cmd:quran" }, { text: "🌍 IP", data: "cmd:ip" }],
  [{ text: "🎉 Libur", data: "cmd:libur" }, { text: "🔄 Convert File", data: "menu:convert" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }],
];
const MENU_CONVERT_BUTTONS = [
  [{ text: "📄 PDF → Word (.docx)", data: "cmd:todocx" }, { text: "📝 Word → PDF", data: "cmd:topdf" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:3" }],
];
const MENU_4_BUTTONS = [
  [{ text: "🎌 Anime", data: "menu:anime" }, { text: "📚 Komik/Manga", data: "menu:comic" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }],
];
const MENU_ANIME_BUTTONS = [
  [{ text: "🎌 Jadwal Anime", data: "cmd:anime" }, { text: "🖼️ Wallpaper", data: "cmd:wallpaper" }],
  [{ text: "😝 Smeme", data: "cmd:smeme" }, { text: "🎞️ Sgif", data: "cmd:svgif" }],
  [{ text: "✨ Stiker", data: "cmd:stiker" }],
  [{ text: "⬅️ Kembali", data: "menu:back:4" }],
];
const MENU_COMIC_BUTTONS = [
  [{ text: "🆕 Rilisan Baru", data: "cmd:komikbaru" }, { text: "🌐 Pilih Situs", data: "cmd:komiksitus" }],
  [{ text: "🏷️ Pilih Genre", data: "cmd:komikgenre" }, { text: "🔍 Cari Judul", data: "cmd:komikcari" }],
  [{ text: "🔢 Kode Doujin", data: "cmd:komikcode" }],
  [{ text: "📕 Download PDF", data: "cmd:komikpdf" }, { text: "🖼️ Download Gambar", data: "cmd:komikimg" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:4" }],
];
const MENU_5_BUTTONS = [
  [{ text: "💬 Quote", data: "cmd:quote" }, { text: "😂 Joke", data: "cmd:joke" }],
  [{ text: "💡 Fakta", data: "cmd:fakta" }, { text: "🎭 Pantun", data: "cmd:pantun" }],
  [{ text: "🎲 Dadu", data: "cmd:dadu" }, { text: "🪙 Koin", data: "cmd:koin" }],
  [{ text: "✊ Suit", data: "cmd:suit" }, { text: "🔮 Ramal", data: "cmd:ramal" }],
  [{ text: "❓ Tebak", data: "cmd:tebak" }, { text: "✅ Jawab", data: "cmd:jawab" }],
  [{ text: "📛 Nama", data: "cmd:nama" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }],
];
const MENU_6_BUTTONS = [
  [{ text: "⏰ Buat Pengingat", data: "cmd:ingatkan" }, { text: "📋 Daftar Pengingat", data: "cmd:ingatlist" }],
  [{ text: "🗑️ Hapus Pengingat", data: "cmd:ingathapus" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }],
];
const MENU_7_BUTTONS = [
  [{ text: "👢 Kick", data: "cmd:kick" }, { text: "⬆️ Promote", data: "cmd:promote" }],
  [{ text: "⬇️ Demote", data: "cmd:demote" }, { text: "🔒 Tutup Grup", data: "cmd:tutup" }],
  [{ text: "🔓 Buka Grup", data: "cmd:buka" }, { text: "📢 Tag All", data: "cmd:tagall" }],
  [{ text: "👥 Admin", data: "cmd:admin" }, { text: "ℹ️ Info Grup", data: "cmd:info" }],
  [{ text: "✏️ Set Nama", data: "cmd:setname" }, { text: "⚠️ Warn", data: "cmd:warn" }],
  [{ text: "🛡️ Mod", data: "cmd:mod" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }],
];
const MENU_8_BUTTONS = [
  [{ text: "🏓 Ping", data: "cmd:ping" }, { text: "🆔 ID Saya", data: "cmd:id" }],
  [{ text: "📚 Panduan", data: "cmd:panduan" }, { text: "👑 Owner", data: "cmd:owner" }],
  [{ text: "⚙️ Setup AI", data: "cmd:aisetup" }, { text: "📊 Owner Stats", data: "cmd:ownerstats" }],
  [{ text: "💻 Shell", data: "cmd:sh" }, { text: "📢 Broadcast", data: "cmd:broadcast" }],
  [{ text: "💬 Chat Terdaftar", data: "cmd:chats" }, { text: "📈 Statistik Bot", data: "cmd:stats" }],
  [{ text: "💾 Backup DB", data: "cmd:backup" }, { text: "🖥️ Info VPS", data: "cmd:sysinfo" }],
  [{ text: "⚡ Top Proses", data: "cmd:systop" }, { text: "📜 Log Bot", data: "cmd:syslog" }],
  [{ text: "💽 Disk", data: "cmd:sysdisk" }, { text: "🍪 Cookie YouTube", data: "cmd:cookie" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }],
];
const MENU_8_BUTTONS_PUBLIC = [
  [{ text: "🏓 Ping", data: "cmd:ping" }, { text: "🆔 ID Saya", data: "cmd:id" }],
  [{ text: "📚 Panduan", data: "cmd:panduan" }],
  [{ text: "⬅️ Kembali ke Menu", data: "menu:back:main" }],
];
const HELP = "```" + `MENU ELAINA BOT
==============================

[1] AI dan File
 1. Kirim file -> diringkas AI
 2. File + /tanya (3 menit)
 3. /tanya soal file terakhir

[2] Download dan Musik
 4. /dl link  unduh video
 5. /mp3 link  atau "jadi mp3"

[3] Tools
 6. /kalk 12*8+5
 7. /cuaca Jakarta
 8. /tr en halo apa kabar
 9. /wiki Soekarno
10. /qr teks
11. /short link
12. /jam wib
13. /sholat Jakarta
14. /gempa  gempa terkini
15. /kurs  kurs ke rupiah
16. /bmi 170 65
17. /umur 17-08-1995
18. /quran 2:255
19. /ip example.com
20. /libur  cek hari libur

[4] Anime & Manga
21. /anime 5  (ongoing)
22. /anime summer 2019  (musim)
23. /anime 12 juni 2025  (tanggal)
    /anime juli 2025  (sebulan)
    atau 12/6/2025
24. /wallpaper 1-5  (alias /wp)
25. /smeme halo sayang  (stiker teks)
26. /svgif halo sayang  (stiker teks bergerak)
    gambar + /stiker  (meme)
27. /komikbaru /komikcari /komikpdf /komikimg

[5] Fun
28. /quote /joke /fakta /pantun
29. /dadu /koin /suit batu
30. /ramal /tebak /jawab /nama

[6] Pengingat
31. /ingatkan 10m minum obat
32. /ingat list
33. /ingat hapus 3

[7] Admin Grup
34. /kick /promote /demote
35. /tutup /buka  kunci grup
36. /tagall pesan
37. /admin /info  data grup
38. /setname Nama Baru
39. /warn  peringatan manual
40. /mod  filter kata & link

[8] Owner Menu
41. /ping /id
42. /menu
43. /panduan  cara pakai

Owner: /owner` + "```";

async function main() {
  try { require("./services/downloader").cleanupTmp(); } catch {}
  setInterval(() => { try { store.sweepExpired(); } catch {} }, 60 * 1000);
  const { startTG } = require("./core/tg");
  const tgBot = await startTG(onMessage, onFile);
  const { startWA } = require("./core/wa");
  const ownerChat = (OWNERS.find((o) => o.startsWith("tg:")) || "").slice(3);
  await startWA(onMessage, onFile, { tgBot, ownerChatId: ownerChat });
  require("./core/scheduler").start();
  attachMonitoring(tgBot);
  sweepStartup();
  startSweeper();
  startHealthCheck();
  notifyStartup();
  console.log("Bot jalan (Telegram). Prefix: " + PREFIX);
}

main().catch((e) => { console.error(e); process.exit(1); });
