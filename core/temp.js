"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const BASE = path.join(os.tmpdir(), "lolibot");
function jobPath(jobId) {
  return path.join(BASE, String(jobId));
}
function makeJobDir(jobId) {
  const dir = jobPath(jobId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function cleanupJobDir(jobId) {
  const dir = jobPath(jobId);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) {}
}
function sweepStartup() {
  try {
    if (!fs.existsSync(BASE)) return;
    const entries = fs.readdirSync(BASE);
    for (const name of entries) {
      try {
        fs.rmSync(path.join(BASE, name), { recursive: true, force: true });
      } catch (e) {}
    }
  } catch (e) {}
}
function startSweeper() {
  setInterval(function () {
    try {
      if (!fs.existsSync(BASE)) return;
      const now = Date.now();
      const entries = fs.readdirSync(BASE);
      for (const name of entries) {
        const dir = path.join(BASE, name);
        try {
          const stat = fs.statSync(dir);
          if (now - stat.mtimeMs > 60 * 60 * 1000) {
            fs.rmSync(dir, { recursive: true, force: true });
          }
        } catch (e) {}
      }
    } catch (e) {}
  }, 30 * 60 * 1000);
}
module.exports = { makeJobDir, cleanupJobDir, sweepStartup, startSweeper };
