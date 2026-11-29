"use strict";
function pickMessage(err, platform) {
  const raw = (err && (err.message || err.description || err)) || "";
  const text = String(raw);
  const code = err && (err.status || err.statusCode || err.code || (err.response && err.response.status));
  const lower = text.toLowerCase();
  if (lower.includes("timed out") || lower.includes("timeout") || lower.includes("etimedout") || lower.includes("econnaborted") || code === 408 || code === 504) {
    return "Permintaan ke " + platform + " kehabisan waktu. Coba lagi sebentar lagi ya.";
  }
  if (code === 403 || lower.includes("403") || lower.includes("cloudflare") || lower.includes("turnstile") || lower.includes("not a bot") || lower.includes("just a moment") || lower.includes("attention required")) {
    return "Akses ke " + platform + " sedang diblokir (verifikasi bot). Coba lagi nanti ya.";
  }
  if (code === 429 || lower.includes("429") || lower.includes("too many requests") || lower.includes("rate limit")) {
    return "Terlalu banyak permintaan ke " + platform + ". Tunggu sebentar lalu coba lagi ya.";
  }
  if (code === 404 || lower.includes("404") || lower.includes("not found") || lower.includes("privat") || lower.includes("private")) {
    return "Konten di " + platform + " tidak ditemukan atau bersifat privat. Periksa lagi link atau kodenya ya.";
  }
  if (lower.includes("enospc") || lower.includes("no space left") || lower.includes("disk penuh") || lower.includes("out of memory") || lower.includes("heap out of memory")) {
    return "Penyimpanan server sedang penuh. Coba lagi nanti ya.";
  }
  return "Maaf, " + platform + " sedang bermasalah. Coba lagi sebentar lagi ya.";
}
async function handleUserError(ctx, err, platform) {
  const label = platform || "layanan";
  console.error("[user-error][" + label + "]", err);
  const text = pickMessage(err, label);
  try {
    await ctx.reply("❌ " + text);
  } catch (e) {
    try {
      await ctx.send("❌ " + text);
    } catch (e2) {}
  }
}
module.exports = { handleUserError };
