"use strict";
const OWNER_ID = String(process.env.OWNER_ID || "8149094801");
const NL = String.fromCharCode(10);
let botRef = null;
let ownerChatId = OWNER_ID;
const notified = new Map();
function ramMB() {
  return Math.round(process.memoryUsage().rss / 1024 / 1024);
}
function notifyKey(err) {
  const msg = String((err && (err.message || err)) || "unknown");
  return msg.slice(0, 120);
}
async function sendOwner(text) {
  if (!botRef || !botRef.api || !botRef.api.sendMessage) return;
  try {
    await botRef.api.sendMessage(ownerChatId, text);
  } catch (e) {}
}
function reportError(source, err, targetUrl) {
  const key = source + ":" + notifyKey(err);
  const now = Date.now();
  const last = notified.get(key) || 0;
  if (now - last < 15 * 60 * 1000) return;
  notified.set(key, now);
  const msg = String((err && (err.message || err)) || "unknown");
  console.error("[monitor][" + source + "]", err);
  const lines = [];
  lines.push("🚨 Error LoliBot");
  lines.push("Sumber: " + source);
  if (targetUrl) lines.push("URL: " + targetUrl);
  lines.push("Error: " + msg.slice(0, 500));
  lines.push("RAM: " + ramMB() + " MB");
  lines.push("Waktu: " + new Date().toISOString());
  sendOwner(lines.join(NL));
}
function attachMonitoring(bot, chatId) {
  botRef = bot;
  if (chatId) ownerChatId = String(chatId);
  if (bot && bot.catch) {
    bot.catch(function (err) {
      reportError("bot.catch", err && err.error ? err.error : err, "");
    });
  }
  process.on("uncaughtException", function (err) {
    reportError("uncaughtException", err, "");
  });
  process.on("unhandledRejection", function (err) {
    reportError("unhandledRejection", err, "");
  });
}
async function notifyStartup() {
  const lines = [];
  lines.push("LoliBot aktif kembali");
  lines.push("Waktu: " + new Date().toISOString());
  lines.push("RAM: " + ramMB() + " MB");
  await sendOwner(lines.join(NL));
}
async function checkOne(name, url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 10000);
  try {
    const res = await fetch(url, { method: "HEAD", signal: ctrl.signal, redirect: "follow" });
    if (res && (res.status === 405 || res.status === 403)) {
      const res2 = await fetch(url, { method: "GET", signal: ctrl.signal, redirect: "follow", headers: { Range: "bytes=0-1023" } });
      return { name: name, ok: res2 && res2.ok, status: res2 ? res2.status : 0 };
    }
    return { name: name, ok: res && res.ok, status: res ? res.status : 0 };
  } catch (e) {
    return { name: name, ok: false, status: 0, error: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}
function startHealthCheck() {
  const targets = [
    { name: "komiku.org", url: "https://komiku.org/" },
    { name: "komikindo.ch", url: "https://komikindo.ch/" },
    { name: "nhentai.net", url: "https://nhentai.net/" },
    { name: "doujin.desu.xxx", url: "https://doujin.desu.xxx/" },
    { name: "API nhentai", url: "https://nhentai.net/api/gallery/1" }
  ];
  const prev = new Map();
  async function run() {
    const failed = [];
    for (const t of targets) {
      const r = await checkOne(t.name, t.url, 10000);
      const wasOk = prev.get(t.name);
      prev.set(t.name, r.ok);
      if (!r.ok) failed.push(t.name + " (status " + r.status + ")");
      else if (wasOk === false) failed.push(t.name + " pulih");
    }
    if (failed.length > 0) {
      const lines = ["🩺 Health check LoliBot"].concat(failed);
      lines.push("Waktu: " + new Date().toISOString());
      await sendOwner(lines.join(NL));
    }
  }
  setInterval(function () { run(); }, 6 * 60 * 60 * 1000);
  return run;
}
module.exports = { attachMonitoring, pasangMonitoring: attachMonitoring, notifyStartup, startHealthCheck };
