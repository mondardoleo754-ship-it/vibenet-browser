// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// Port 1:1 lib.js scoreImportance(). Baca komentar per baris —
// angka dan urutannya mengikuti lib.js persis, termasuk urutan
// "json dulu, baru text/javascript" dan "3xx dulu, baru >=400".

#include "components/vibenet/vibenet_scoring.h"

#include <algorithm>
#include <cctype>
#include <regex>

namespace vibenet {
namespace {

// lib.js AUTH_KEYWORDS — dicek sebagai substring di NAMA header,
// case-insensitive (nama header di-lowercase dulu di sana).
const char* kAuthKeywords[] = {
    "authorization", "token", "csrf",    "xsrf",   "api-key",
    "apikey",        "x-api", "signature", "sign",  "nonce",
    "bearer",        "session", "cookie",
};

// lib.js AD_DOMAINS — salin persis. Tambah domain baru di sini
// DAN di lib.js, supaya skor tetap sama di dua sisi.
const char* kAdDomains[] = {
    "doubleclick.net",     "googletagservices.com", "googlesyndication.com",
    "google-analytics.com", "googletagmanager.com", "mgid.com",
    "c.mgid.com",          "adtrafficquality.google", "dtscout.com",
    "t.dtscout.com",       "fedoq.com",             "mrktmtrcs.net",
    "a.mrktmtrcs.net",     "facebook.net",          "connect.facebook.net",
    "hotjar.com",          "clarity.ms",            "criteo.com",
    "taboola.com",         "outbrain.com",          "adsystem.com",
    "adnxs.com",           "moatads.com",           "scorecardresearch.com",
    "quantserve.com",      "adsrvr.org",            "rlcdn.com",
    "demdex.net",          "mathtag.com",           "crwdcntrl.net",
    "everesttech.net",     "omtrdc.net",            "2o7.net",
    "tiqcdn.com",          "tealiumiq.com",         "segment.io",
    "amplitude.com",       "mixpanel.com",          "fullstory.com",
    "intercom.io",         "drift.com",             "hubspot.com",
    "hs-analytics.net",    "ads-twitter.com",       "analytics.twitter.com",
    "linkedin.com",        "licdn.com",             "pinterest.com",
    "pinimg.com",          "snapchat.com",          "tiktok.com",
    "byteoversea.com",
};

std::string ToLower(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(),
                 [](unsigned char c) { return std::tolower(c); });
  return s;
}

bool Contains(const std::string& haystack, const std::string& needle) {
  return haystack.find(needle) != std::string::npos;
}

// Cari header berdasarkan nama (case-insensitive). Mengembalikan
// true kalau ada — dipakai untuk Set-Cookie.
bool HasResponseHeader(const VibeNetEntry& entry, const std::string& name) {
  const std::string want = ToLower(name);
  for (const auto& h : entry.response_headers) {
    if (ToLower(h.first) == want)
      return true;
  }
  return false;
}

}  // namespace

std::string HostOf(const std::string& url) {
  // Ambil host dari "scheme://host[:port]/path". Gagal parse -> "".
  const size_t scheme = url.find("://");
  if (scheme == std::string::npos)
    return "";
  const size_t start = scheme + 3;
  size_t end = url.find_first_of("/?#", start);
  if (end == std::string::npos)
    end = url.size();
  std::string host = url.substr(start, end - start);
  // Buang port dan bracket IPv6.
  const size_t colon = host.rfind(':');
  if (colon != std::string::npos)
    host = host.substr(0, colon);
  if (!host.empty() && host.front() == '[' && host.back() == ']')
    host = host.substr(1, host.size() - 2);
  return ToLower(host);
}

bool IsAdDomain(const std::string& url) {
  const std::string host = HostOf(url);
  if (host.empty())
    return false;
  for (const char* d : kAdDomains) {
    const std::string dom(d);
    if (host == dom || (host.size() > dom.size() + 1 &&
                        host.compare(host.size() - dom.size() - 1,
                                     dom.size() + 1, "." + dom) == 0)) {
      return true;
    }
  }
  return false;
}

bool IsStaticUrl(const std::string& url) {
  // lib.js STATIC_EXT_REGEX:
  // /\.(png|jpg|jpeg|gif|svg|webp|ico|woff|woff2|ttf|eot|css|mp4|mp3|
  //   webm|avif|bmp|otf|map)(\?.*)?$/i
  static const std::regex kStaticExt(
      "\\.(png|jpg|jpeg|gif|svg|webp|ico|woff|woff2|ttf|eot|css|mp4|mp3|"
      "webm|avif|bmp|otf|map)(\\?.*)?$",
      std::regex::icase);
  return std::regex_search(url, kStaticExt);
}

int ScoreImportance(const VibeNetEntry& entry) {
  if (entry.url.empty())
    return 0;
  int score = 0;
  const std::string url_lower = ToLower(entry.url);
  const std::string method = ToLower(entry.method);
  // lib.js pakai method uppercase untuk banding; di sini lowercase,
  // hasilnya sama.
  const std::string ct = ToLower(entry.content_type);
  const int status = entry.status;
  const std::string transport = TransportToString(entry.transport);

  // --- Sinyal positif (urutan = lib.js) ---
  // lib.js: json +30, else text/ atau javascript +5.
  if (Contains(ct, "json")) {
    score += 30;
  } else if (Contains(ct, "text/") || Contains(ct, "javascript")) {
    score += 5;
  }

  // lib.js: path (sebelum "?") mengandung /api/ / graphql / /v1/ / /v2/ -> +20.
  const std::string path = url_lower.substr(0, url_lower.find('?'));
  if (Contains(path, "/api/") || Contains(path, "graphql") ||
      Contains(path, "/v1/") || Contains(path, "/v2/")) {
    score += 20;
  }

  // lib.js: POST/PUT/PATCH/DELETE -> +15.
  if (method == "post" || method == "put" || method == "patch" ||
      method == "delete") {
    score += 15;
  }

  // lib.js: ada header request yang namanya mengandung keyword auth -> +20.
  bool has_auth_header = false;
  for (const auto& h : entry.request_headers) {
    const std::string kl = ToLower(h.first);
    for (const char* kw : kAuthKeywords) {
      if (Contains(kl, kw)) {
        has_auth_header = true;
        break;
      }
    }
    if (has_auth_header)
      break;
  }
  if (has_auth_header)
    score += 20;

  // lib.js: Set-Cookie di response -> +15.
  if (HasResponseHeader(entry, "set-cookie"))
    score += 15;

  // lib.js: redirect 3xx +15, error >=400 +10.
  if (status >= 300 && status < 400) {
    score += 15;
  } else if (status >= 400) {
    score += 10;
  }

  // lib.js: token di URL (token= / auth / session) ATAU kunci
  // token/jwt/csrf/session/api-key di body JSON -> +15.
  // Regex lib.js: /"[^"]*(token|jwt|csrf|session|api[_-]?key)[^"]*"\s*:/i
  static const std::regex kTokenKey(
      "\"[^\"]*(token|jwt|csrf|session|api[_-]?key)[^\"]*\"\\s*:",
      std::regex::icase);
  const std::string body = entry.request_body + " " + entry.response_body;
  if (Contains(url_lower, "token=") || Contains(url_lower, "auth") ||
      Contains(url_lower, "session") || std::regex_search(body, kTokenKey)) {
    score += 15;
  }

  // lib.js: WS +10, BEACON +5.
  if (transport == "WS")
    score += 10;
  if (transport == "BEACON")
    score += 5;

  // lib.js: kind NAV/REDIRECT +15, ERROR +10.
  if (entry.kind == "NAV" || entry.kind == "REDIRECT")
    score += 15;
  if (entry.kind == "ERROR")
    score += 10;

  // --- Sinyal negatif (noise) ---
  if (IsAdDomain(entry.url))
    score -= 40;
  if (IsStaticUrl(entry.url))
    score -= 30;

  if (score < 0)
    score = 0;
  if (score > 100)
    score = 100;
  return score;
}

bool IsImportant(const VibeNetEntry& entry) {
  return ScoreImportance(entry) >= kImportantScore;
}

}  // namespace vibenet
