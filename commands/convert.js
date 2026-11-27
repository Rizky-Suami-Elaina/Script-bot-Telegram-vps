const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");

const CONVERT_PENDING = new Map();
const CONVERT_TTL_MS = 10 * 60 * 1000;

function setPending(userId, target) {
  CONVERT_PENDING.set(String(userId), { target, ts: Date.now() });
}

function getPending(userId) {
  const v = CONVERT_PENDING.get(String(userId));
  if (!v) return null;
  if (Date.now() - v.ts > CONVERT_TTL_MS) { CONVERT_PENDING.delete(String(userId)); return null; }
  return v.target;
}

function clearPending(userId) {
  CONVERT_PENDING.delete(String(userId));
}

function convertDocument(inputPath, target) {
  return new Promise((resolve, reject) => {
    const outdir = fs.mkdtempSync(path.join(os.tmpdir(), "wa-tg-conv-"));
    const base = path.basename(inputPath).replace(/\.[^.]+$/, "") + "." + target;
    const out = path.join(outdir, base);
    const done = (err) => {
      if (err || !fs.existsSync(out)) {
        try { fs.rmSync(outdir, { recursive: true, force: true }); } catch {}
        return reject(new Error("konversi gagal: " + String((err && err.message) || "file hasil tidak ketemu").slice(0, 150)));
      }
      resolve({ out, outdir });
    };
    if (target === "docx") {
      const helper = path.join(__dirname, "..", "services", "pdf2docx-convert.py");
      execFile("python3", [helper, inputPath, out], { timeout: 180000, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => done(err ? new Error(String(stderr || err.message).slice(0, 150)) : null));
      return;
    }
    execFile("soffice", ["--headless", "--convert-to", target, "--outdir", outdir, inputPath], { timeout: 180000, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => done(err ? new Error(String(stderr || err.message).slice(0, 150)) : null));
  });
}

async function handleConvertFile({ filePath, name, target, reply, replyFile }) {
  if (target === "pdf" && !/\.(docx?|odt|rtf|txt)$/i.test(name || "")) {
    await reply("File yang dikirim bukan Word. Kirim file Word (.docx/.doc/.odt) untuk diubah jadi PDF.");
    return false;
  }
  if (target === "docx" && !/\.pdf$/i.test(name || "")) {
    await reply("File yang dikirim bukan PDF. Kirim file PDF untuk diubah jadi Word (.docx).");
    return false;
  }
  await reply("Mengonversi " + (name || "file") + " ke " + target.toUpperCase() + ", tunggu sebentar...");
  let res = null;
  try {
    res = await convertDocument(filePath, target);
    const outName = path.basename(res.out);
    await replyFile(res.out, "Hasil konversi: " + outName);
    return true;
  } catch (e) {
    await reply("Gagal konversi: " + String(e.message || e).slice(0, 200));
    return false;
  } finally {
    if (res) { try { fs.rmSync(res.outdir, { recursive: true, force: true }); } catch {} }
    try { fs.unlinkSync(filePath); } catch {}
  }
}

async function handle(ctx) {
  const text = (ctx.text || "").trim();
  if (/^\/todocx(\s|$)/i.test(text)) {
    setPending(ctx.userId, "docx");
    await ctx.reply(`Mode ubah PDF jadi Word aktif.

Silakan kirim file PDF-nya, bot akan membalas file .docx hasil konversi.
Tidak perlu ketik perintah lagi.

Batas file 20 MB.`);
    return true;
  }
  if (/^\/topdf(\s|$)/i.test(text)) {
    setPending(ctx.userId, "pdf");
    await ctx.reply(`Mode ubah Word jadi PDF aktif.

Silakan kirim file Word (.docx/.doc/.odt)-nya, bot akan membalas file .pdf hasil konversi.
Tidak perlu ketik perintah lagi.

Batas file 20 MB.`);
    return true;
  }
  return null;
}

module.exports = { handle, handleConvertFile, convertDocument, setPending, getPending, clearPending };
