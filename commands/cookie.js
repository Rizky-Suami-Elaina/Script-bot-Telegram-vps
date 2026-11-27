"use strict";
const fs = require("fs");
const path = require("path");

const COOKIES_PATH = path.join(__dirname, "..", "cookies.txt");
const COOKIE_PENDING = new Map();
const COOKIE_TTL = 10 * 60 * 1000;

function setPending(userId) {
  COOKIE_PENDING.set(userId, { ts: Date.now() });
}
function getPending(userId) {
  const p = COOKIE_PENDING.get(userId);
  if (!p) return false;
  if (Date.now() - p.ts > COOKIE_TTL) { COOKIE_PENDING.delete(userId); return false; }
  return true;
}
function clearPending(userId) {
  COOKIE_PENDING.delete(userId);
}
function cookiesPath() {
  return COOKIES_PATH;
}
function hasCookies() {
  try { return fs.existsSync(COOKIES_PATH) && fs.statSync(COOKIES_PATH).size > 0; } catch { return false; }
}
function validateCookies(content) {
  const lines = String(content || "").split("\n");
  let yt = 0;
  for (const l of lines) {
    const t = l.trim();
    if (!t || t.startsWith("#")) continue;
    if (t.includes("youtube.com")) yt++;
  }
  return yt > 0;
}
async function handleCookieFile({ filePath, name, reply }) {
  if (!/\.txt$/i.test(name || "")) {
    await reply("❌ File harus cookies.txt (format .txt).\n\nEkspor cookies YouTube dari browser kamu lalu kirim file .txt-nya di sini. Mode upload cookie masih aktif — silakan kirim file yang benar.");
    return false;
  }
  let content = "";
  try { content = fs.readFileSync(filePath, "utf8"); } catch (e) { await reply("❌ Gagal membaca file: " + e.message); return false; }
  if (!validateCookies(content)) {
    await reply("❌ File ini tidak berisi cookies YouTube.\n\nPastikan kamu mengekspor cookies dari youtube.com (bukan situs lain) dan file-nya format Netscape (.txt). Mode upload cookie masih aktif — silakan kirim file yang benar.");
    return false;
  }
  fs.writeFileSync(COOKIES_PATH, content);
  await reply("✅ Cookies YouTube tersimpan.\n\nBot sekarang memakai cookies ini untuk mengunduh YouTube. Silakan coba /ytv lagi.\n\nCatatan: cookies bisa kedaluwarsa. Kalau nanti YouTube gagal lagi, ekspor ulang cookies dari browser kamu dan kirim lagi ke sini.");
  return true;
}
async function handle(ctx) {
  const m = (ctx.text || "").trim().match(/^\/cookie\b/i);
  if (!m) return null;
  if (ctx.isOwner === false) {
    await ctx.reply("Khusus owner.");
    return true;
  }
  setPending(ctx.userId);
  const has = hasCookies();
  await ctx.reply("🍪 Upload Cookie YouTube\n\n" +
    (has ? "Status: cookies sudah terpasang. Mengirim file baru akan menggantinya.\n\n" : "Status: belum ada cookies. YouTube mungkin diblokir di IP server ini.\n\n") +
    "Cara mendapatkan cookies.txt:\n" +
    "1. Buka YouTube di browser Chrome/Firefox dan pastikan sudah login.\n" +
    "2. Pasang ekstensi \"Get cookies.txt LOCALLY\" lalu ekspor cookies youtube.com.\n" +
    "3. Kirim file cookies.txt ke sini (sebagai dokumen).\n\n" +
    "Mode upload aktif 10 menit. Kirim file cookies.txt-nya sekarang.");
  return true;
}
module.exports = { handle, handleCookieFile, setPending, getPending, clearPending, cookiesPath, hasCookies, validateCookies };
