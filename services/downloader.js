"use strict";

const { execFile, spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_BYTES = 150 * 1024 * 1024;
const TMP = process.env.DL_TMP || path.join(os.tmpdir(), "wa-tg-dl");

function haveBin(bin) {
  return new Promise((resolve) => {
    execFile("which", [bin], (err) => resolve(!err));
  });
}

async function downloaderReady() {
  return (await haveBin("yt-dlp")) && (await haveBin("ffmpeg"));
}

function run(cmd, args, timeoutMs = 300000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const lines = String(stderr || err.message || "").split("\n");
        const useful = lines.filter((l) => /^(ERROR|WARNING)/.test(l.trim())).join(" ").slice(0, 250)
          || lines.filter((l) => l.trim() && !/^\s*(File |Traceback)/.test(l)).slice(-2).join(" ").slice(0, 250)
          || err.message.slice(0, 250);
        return reject(new Error(useful));
      }
      resolve(stdout);
    });
  });
}

function runWithProgress(cmd, args, timeoutMs, onProgress) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { timeout: timeoutMs });
    let out = "";
    let err = "";
    let lastPct = -1;
    const feed = (chunk) => {
      const s = String(chunk);
      err += s;
      if (!onProgress) return;
      for (const line of s.split(/[\r\n]+/)) {
        const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
        if (m) {
          const p = Math.floor(Number(m[1]));
          if (p !== lastPct) { lastPct = p; try { onProgress(p); } catch {} }
        }
      }
    };
    child.stdout.on("data", (d) => { out += String(d); });
    child.stderr.on("data", feed);
    child.on("error", (e) => reject(e));
    child.on("close", (code) => {
      if (code === 0) return resolve(out);
      const lines = String(err || "").split("\n");
      const useful = lines.filter((l) => /^(ERROR|WARNING)/.test(l.trim())).join(" ").slice(0, 250)
        || lines.filter((l) => l.trim() && !/^\s*(File |Traceback)/.test(l)).slice(-2).join(" ").slice(0, 250)
        || ("exit " + code);
      reject(new Error(useful));
    });
  });
}

async function tiktokFallback(url, onProgress) {
  // Pakai global fetch (ikut proxy cloud ini); https.get langsung tidak lewat proxy dan gagal.
  // tikwm lambat dari sini, beri waktu 45 detik.
  const api = "https://www.tikwm.com/api/?url=" + encodeURIComponent(url);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 45000);
  let j;
  try {
    const r = await fetch(api, { headers: { "User-Agent": "Mozilla/5.0" }, signal: ctl.signal });
    j = await r.json();
  } catch (e) { throw new Error("tikwm timeout/gagal: " + (e.message || e).slice(0, 80)); }
  finally { clearTimeout(t); }
  const play = j?.data?.play || j?.data?.wmplay;
  if (!play) throw new Error("tikwm: video tidak ketemu (" + (j?.msg || "tanpa pesan") + ")");
  const dest = path.join(TMP, "tiktok-" + Date.now() + ".mp4");
  fs.mkdirSync(TMP, { recursive: true });
  const ctl2 = new AbortController();
  const t2 = setTimeout(() => ctl2.abort(), 240000);
  try {
    const r = await fetch(play, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://www.tikwm.com/" }, signal: ctl2.signal });
    if (!r.ok) throw new Error("tikwm unduh gagal (" + r.status + ")");
    const total = Number(r.headers.get("content-length") || 0) || null;
    const reader = r.body.getReader();
    const chunks = [];
    let done = 0;
    for (;;) {
      const { done: d, value } = await reader.read();
      if (d) break;
      chunks.push(value);
      done += value.length;
      if (onProgress && total) {
        try { onProgress(Math.floor((done / total) * 100)); } catch {}
      }
    }
    fs.writeFileSync(dest, Buffer.concat(chunks));
  } finally { clearTimeout(t2); }
  if (fs.statSync(dest).size > MAX_BYTES) {
    safeUnlink(dest);
    throw new Error("hasil 150 MB ke atas, dikirim sebagai link saja");
  }
  return dest;
}

const COOKIES_FILE = path.join(__dirname, "..", "cookies.txt");

async function download(url, asMp3, onProgress) {
  fs.mkdirSync(TMP, { recursive: true });
  const tpl = path.join(TMP, "%(id)s.%(ext)s");
  const proxy = process.env.https_proxy || process.env.HTTPS_PROXY || process.env.http_proxy || process.env.HTTP_PROXY;
  const hasCookies = (() => { try { return fs.existsSync(COOKIES_FILE) && fs.statSync(COOKIES_FILE).size > 0; } catch { return false; } })();
  const base = [
    "--no-playlist",
    "--newline",
    "--retries", "3",
    ...(hasCookies ? ["--cookies", COOKIES_FILE] : []),
    ...(proxy ? ["--proxy", proxy] : []),
    "--js-runtimes", "node",
    "--user-agent", "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
    "--extractor-args", "youtube:player_client=android,web",
    "--max-filesize", "150m",
    "-o", tpl,
  ];
  const args = asMp3
    ? [...base, "-x", "--audio-format", "mp3", "--audio-quality", "0", url]
    : [...base, "-f", "bv*[filesize<150M]+ba/b[filesize<150M]/b", url];
  try {
    await runWithProgress("yt-dlp", args, 300000, onProgress);
  } catch (e) {
    if (/tiktok\.com|vt\.tiktok|vm\.tiktok/i.test(url)) {
      try { return await tiktokFallback(url, onProgress); }
      catch (e2) { throw new Error(e.message + " | cadangan: " + e2.message); }
    }
    throw e;
  }
  const files = fs.readdirSync(TMP).map((f) => path.join(TMP, f));
  if (!files.length) throw new Error("file tidak ketemu setelah download");
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const file = files[0];
  if (fs.statSync(file).size > MAX_BYTES) {
    safeUnlink(file);
    throw new Error("hasil 150 MB ke atas, dikirim sebagai link saja");
  }
  return file;
}

function safeUnlink(p) {
  try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch {}
}

function parseRange(s) {
  const t = String(s || "").trim();
  const num = (x) => {
    const p = String(x || "").trim().split(":").map(Number);
    if (p.some((n) => !isFinite(n) || n < 0)) return null;
    let v = 0;
    for (const n of p) v = v * 60 + n;
    return v;
  };
  let m = t.match(/^(\S+)\s*-\s*(\S*)$/);
  if (m) {
    const a = num(m[1]);
    const b = m[2] ? num(m[2]) : null;
    if (a === null || a > 36000) return null;
    if (b !== null && (b <= a || b > 36000)) return null;
    return { start: a, end: b };
  }
  m = t.match(/^(\S+)$/);
  if (m) {
    const a = num(m[1]);
    if (a === null || a > 36000) return null;
    return { start: a, end: null };
  }
  return null;
}

async function trimAudio(srcPath, range) {
  if (!fs.existsSync(srcPath)) throw new Error("file audio tidak ketemu");
  const args = ["-y", "-i", srcPath];
  if (range && range.start) args.push("-ss", String(range.start));
  if (range && range.end) args.push("-to", String(range.end));
  else if (range && !range.end) args.push("-t", "30");
  const out = srcPath.replace(/\.[a-z0-9]+$/i, "") + "-potong-" + Date.now() + ".mp3";
  args.push("-vn", "-b:a", "192k", out);
  await run("ffmpeg", args, 300000);
  if (!fs.existsSync(out) || fs.statSync(out).size === 0) throw new Error("potong audio gagal");
  return out;
}

async function videoToMp3(srcPath) {
  if (!(await haveBin("ffmpeg"))) throw new Error("ffmpeg belum terpasang di VPS");
  if (!fs.existsSync(srcPath)) throw new Error("file video tidak ketemu");
  if (fs.statSync(srcPath).size > MAX_BYTES) throw new Error("video di atas 150 MB");
  const out = srcPath.replace(/\.[a-z0-9]+$/i, "") + "-" + Date.now() + ".mp3";
  await run("ffmpeg", ["-y", "-i", srcPath, "-vn", "-b:a", "192k", out], 300000);
  if (!fs.existsSync(out) || fs.statSync(out).size === 0) throw new Error("konversi gagal");
  return out;
}

function cleanupTmp() {
  try {
    for (const f of fs.readdirSync(TMP)) safeUnlink(path.join(TMP, f));
  } catch {}
}

module.exports = { downloaderReady, download, videoToMp3, safeUnlink, cleanupTmp, MAX_BYTES, parseRange, trimAudio };
