"use strict";
const FAIL_LIMIT = 5;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const OPEN_MS = 30 * 60 * 1000;
const states = new Map();
function stateFor(platform) {
  const key = String(platform || "unknown");
  let st = states.get(key);
  if (!st) {
    st = { fails: [], openUntil: 0 };
    states.set(key, st);
  }
  return st;
}
function recordFail(platform) {
  const st = stateFor(platform);
  const now = Date.now();
  st.fails = st.fails.filter(function (t) { return now - t < FAIL_WINDOW_MS; });
  st.fails.push(now);
  if (st.fails.length >= FAIL_LIMIT) {
    st.openUntil = now + OPEN_MS;
    st.fails = [];
  }
}
function recordSuccess(platform) {
  const st = stateFor(platform);
  st.fails = [];
  st.openUntil = 0;
}
function isOpen(platform) {
  const st = stateFor(platform);
  if (!st.openUntil) return false;
  if (Date.now() >= st.openUntil) {
    st.openUntil = 0;
    return false;
  }
  return true;
}
module.exports = { recordFail, recordSuccess, isOpen };
