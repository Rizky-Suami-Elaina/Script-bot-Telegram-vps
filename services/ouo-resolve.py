#!/usr/bin/env python3
"""Resolve shortlink ouo.io/ouo.press -> URL tujuan.

Dipakai bot Telegram (commands/dl.js -> resolveOuo). ouo.io dilindungi
Cloudflare: fetch biasa (undici/curl polos) kena 403, dan alurnya butuh DUA
kali POST form (interstitial -> form kedua -> 302 ke tujuan). curl_cffi
dengan impersonasi Chrome lolos dari VPS (diuji 2026-11-24).

Pakai: python3 ouo-resolve.py <url-ouo>
Keluaran: URL tujuan di stdout, exit 0. Gagal: pesan di stderr, exit 1.
"""
import re
import sys
import time

try:
    from curl_cffi import requests
except ImportError:
    print("curl_cffi tidak terpasang", file=sys.stderr)
    sys.exit(1)


def inputs_of(html):
    d = {}
    for tag in re.findall(r"<input[^>]*>", html, re.I):
        nm = re.search(r"name=[\"']([^\"']+)[\"']", tag)
        vl = re.search(r"value=[\"']([^\"']*)[\"']", tag)
        if nm:
            d[nm.group(1)] = vl.group(1) if vl else ""
    return d


def form_of(html):
    m = re.search(r"<form[^>]+action=\"([^\"]+)\"", html, re.I)
    return m.group(1) if m else None


def abs_url(a, base):
    if a.startswith("http"):
        return a
    if a.startswith("/"):
        return "https://ouo.io" + a
    return "https://ouo.io/" + a


def find_destination(html):
    m = re.search(r"http-equiv=[\"']refresh[\"'][^>]*url=([^\"'\s>]+)", html, re.I)
    if m:
        return m.group(1)
    m = re.search(r"window\.location(?:\.href)?\s*=\s*[\"'](https?:[^\"']+)[\"']", html, re.I)
    if m and "ouo.io" not in m.group(1) and "ouo.press" not in m.group(1):
        return m.group(1)
    m = re.search(r"<a[^>]+id=[\"']btn-main[\"'][^>]+href=\"([^\"]+)\"", html, re.I)
    if m:
        return m.group(1)
    return None


def main():
    if len(sys.argv) < 2:
        print("pakai: ouo-resolve.py <url>", file=sys.stderr)
        return 1
    start_url = sys.argv[1]
    s = requests.Session(impersonate="chrome")
    # GET awal (sekali retry kalau 403 dari Cloudflare)
    r = None
    for attempt in range(2):
        try:
            r = s.get(start_url, timeout=30, allow_redirects=True)
            if r.status_code < 400:
                break
            if r.status_code == 403 and attempt == 0:
                time.sleep(3)
                continue
            break
        except Exception as e:
            if attempt == 0:
                time.sleep(3)
                continue
            print("GET gagal: %s" % e, file=sys.stderr)
            return 1
    if r is None:
        print("GET gagal", file=sys.stderr)
        return 1
    if 300 <= r.status_code < 400 and r.headers.get("location"):
        print(r.headers["location"])
        return 0
    html = r.text
    dest = find_destination(html)
    if dest:
        print(dest)
        return 0
    # Hingga 3x POST form (alurnya: interstitial -> form kedua -> 302 tujuan)
    for _ in range(3):
        action = form_of(html)
        if not action:
            break
        url = abs_url(action, start_url)
        try:
            r2 = s.post(url, data=inputs_of(html), timeout=30, allow_redirects=False)
        except Exception as e:
            print("POST gagal: %s" % e, file=sys.stderr)
            return 1
        loc = r2.headers.get("location")
        if loc:
            print(loc)
            return 0
        html = r2.text
        dest = find_destination(html)
        if dest:
            print(dest)
            return 0
    print("ouo.io tidak bisa di-resolve (tidak ada form/redirect ke tujuan)", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
