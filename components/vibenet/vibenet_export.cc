// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).

#include "components/vibenet/vibenet_export.h"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <ctime>

namespace vibenet {
namespace {

std::string HeadersJson(const HeaderList& headers) {
  std::string out = "{";
  bool first = true;
  for (const auto& h : headers) {
    if (!first)
      out += ",";
    first = false;
    out += JsonEscape(h.first);
    out += ":";
    out += JsonEscape(h.second);
  }
  out += "}";
  return out;
}

std::string HeadersHarJson(const HeaderList& headers) {
  std::string out = "[";
  bool first = true;
  for (const auto& h : headers) {
    if (!first)
      out += ",";
    first = false;
    out += "{\"name\":";
    out += JsonEscape(h.first);
    out += ",\"value\":";
    out += JsonEscape(h.second);
    out += "}";
  }
  out += "]";
  return out;
}

std::string HeaderValue(const HeaderList& headers,
                        const std::string& name_lower) {
  for (const auto& h : headers) {
    std::string kl = h.first;
    for (auto& c : kl)
      c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    if (kl == name_lower)
      return h.second;
  }
  return "";
}

std::string EntryJson(const VibeNetEntry& e) {
  std::string out = "{";
  out += "\"id\":" + JsonEscape(e.id);
  out += ",\"kind\":" + JsonEscape(e.kind);
  out += ",\"transport\":" + JsonEscape(TransportToString(e.transport));
  out += ",\"url\":" + JsonEscape(e.url);
  out += ",\"method\":" + JsonEscape(e.method);
  out += ",\"status\":" + std::to_string(e.status);
  out += ",\"statusText\":" + JsonEscape(e.status_text);
  out += ",\"timestamp\":" + std::to_string(e.timestamp_ms);
  out += ",\"tabId\":" + std::to_string(e.tab_id);
  out += ",\"sessionId\":" + JsonEscape(e.session_id);
  out += ",\"requestHeaders\":" + HeadersJson(e.request_headers);
  out += ",\"responseHeaders\":" + HeadersJson(e.response_headers);
  out += ",\"requestBody\":" + JsonEscape(e.request_body);
  out += ",\"responseBody\":" + JsonEscape(e.response_body);
  out += ",\"contentType\":" + JsonEscape(e.content_type);
  out += ",\"pageUrl\":" + JsonEscape(e.page_url);
  out += ",\"score\":" + std::to_string(e.score);
  out += ",\"isImportant\":";
  out += e.is_important ? "true" : "false";
  out += ",\"hasAuth\":";
  out += e.has_auth ? "true" : "false";
  out += ",\"isJson\":";
  out += e.is_json ? "true" : "false";
  // Field native tambahan — tidak ada di export extension, tapi
  // tidak merusak pembaca JSON v2 (mereka mengabaikan field baru).
  if (!e.request_id.empty())
    out += ",\"requestId\":" + JsonEscape(e.request_id);
  if (e.merged_from_webreq)
    out += ",\"mergedFromWebreq\":true";
  if (e.is_snapshot)
    out += ",\"isSnapshot\":true";
  out += "}";
  return out;
}

}  // namespace

std::string JsonEscape(const std::string& s) {
  std::string out = "\"";
  for (unsigned char c : s) {
    switch (c) {
      case '"':
        out += "\\\"";
        break;
      case '\\':
        out += "\\\\";
        break;
      case '\b':
        out += "\\b";
        break;
      case '\f':
        out += "\\f";
        break;
      case '\n':
        out += "\\n";
        break;
      case '\r':
        out += "\\r";
        break;
      case '\t':
        out += "\\t";
        break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out += static_cast<char>(c);
        }
    }
  }
  out += "\"";
  return out;
}

std::string Iso8601Utc(int64_t timestamp_ms) {
  const std::time_t sec =
      static_cast<std::time_t>(timestamp_ms / 1000);
  const int millis = static_cast<int>(timestamp_ms % 1000);
  std::tm tm_utc = {};
#if defined(_WIN32)
  gmtime_s(&tm_utc, &sec);
#else
  gmtime_r(&sec, &tm_utc);
#endif
  char buf[128];  // output nyata 25 char; 128 supaya -Wformat-truncation diam
  std::snprintf(buf, sizeof(buf), "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
                tm_utc.tm_year + 1900, tm_utc.tm_mon + 1, tm_utc.tm_mday,
                tm_utc.tm_hour, tm_utc.tm_min, tm_utc.tm_sec, millis);
  return buf;
}

std::vector<VibeNetEntry> DedupeEntriesForExport(
    const std::vector<VibeNetEntry>& entries) {
  // Port lib.js dedupeEntries(): untuk tiap pasangan kembar
  // WEBREQ+MAIN, simpan satu — MAIN menang, id WEBREQ dipertahankan.
  // Input di sini sudah hasil merge live (session.AddEntry), jadi
  // fungsi ini hampir selalu no-op; dia jaring pengaman terakhir.
  std::vector<VibeNetEntry> out;
  for (const auto& e : entries) {
    if (e.url.empty())
      continue;
    bool dropped = false;
    for (size_t i = 0; i < out.size(); ++i) {
      VibeNetEntry& twin = out[i];
      if (twin.url != e.url || twin.method != e.method)
        continue;
      if (twin.transport == Transport::kSnapshot ||
          e.transport == Transport::kSnapshot)
        continue;
      const int64_t dt = twin.timestamp_ms > e.timestamp_ms
                             ? twin.timestamp_ms - e.timestamp_ms
                             : e.timestamp_ms - twin.timestamp_ms;
      if (dt > kMergeWindowMs)
        continue;
      const bool twin_webreq = twin.transport == Transport::kWebRequest;
      const bool e_webreq = e.transport == Transport::kWebRequest;
      if (twin_webreq == e_webreq)
        continue;
      if (!e_webreq && twin_webreq) {
        // e MAIN, twin WEBREQ -> ganti twin dengan e, id dipertahankan.
        const std::string keep_id = twin.id;
        twin = e;
        twin.id = keep_id;
        twin.merged_from_webreq = true;
      }
      // e WEBREQ, twin MAIN -> buang e.
      dropped = true;
      break;
    }
    if (!dropped)
      out.push_back(e);
  }
  return out;
}

std::string ExportSessionJson(const VibeNetSession& session,
                              int64_t exported_at_ms) {
  const VibeNetSessionInfo& info = session.info();
  std::vector<VibeNetEntry> entries =
      DedupeEntriesForExport(session.entries());
  // Terbaru dulu — sama seperti requests di content.js.
  std::sort(entries.begin(), entries.end(),
            [](const VibeNetEntry& a, const VibeNetEntry& b) {
              return a.timestamp_ms > b.timestamp_ms;
            });
  std::string out = "{";
  out += "\"version\":2";
  out += ",\"exportedAt\":" + JsonEscape(Iso8601Utc(exported_at_ms));
  out += ",\"session\":{\"id\":" + JsonEscape(info.id);
  out += ",\"startTime\":" + std::to_string(info.start_time_ms);
  out += ",\"startUrl\":" + JsonEscape(info.start_url);
  out += "}";
  out += ",\"hops\":[";
  bool first = true;
  for (const auto& h : session.hops()) {
    if (!first)
      out += ",";
    first = false;
    out += "{\"url\":" + JsonEscape(h.url);
    out += ",\"transitionType\":" + JsonEscape(h.transition_type);
    out += ",\"tabId\":" + std::to_string(h.tab_id);
    out += ",\"timestamp\":" + std::to_string(h.timestamp_ms);
    out += "}";
  }
  out += "],\"entries\":[";
  first = true;
  for (const auto& e : entries) {
    if (!first)
      out += ",";
    first = false;
    out += EntryJson(e);
  }
  out += "]}";
  return out;
}

std::string ExportSessionHar(const VibeNetSession& session) {
  std::vector<VibeNetEntry> entries =
      DedupeEntriesForExport(session.entries());
  std::sort(entries.begin(), entries.end(),
            [](const VibeNetEntry& a, const VibeNetEntry& b) {
              return a.timestamp_ms < b.timestamp_ms;
            });
  std::string out = "{\"log\":{\"version\":\"1.2\",\"creator\":{\"name\":"
                    "\"VibeNet\",\"version\":\"1.0\"},\"entries\":[";
  bool first = true;
  for (const auto& e : entries) {
    if (e.transport == Transport::kSnapshot)
      continue;
    if (!first)
      out += ",";
    first = false;
    // Query string dari URL.
    std::string query = "[]";
    const size_t q = e.url.find('?');
    if (q != std::string::npos) {
      query = "[";
      const std::string qs = e.url.substr(q + 1);
      size_t pos = 0;
      bool qfirst = true;
      while (pos <= qs.size()) {
        const size_t amp = qs.find('&', pos);
        const std::string pair =
            qs.substr(pos, amp == std::string::npos ? std::string::npos
                                                    : amp - pos);
        const size_t eq = pair.find('=');
        if (!qfirst)
          query += ",";
        qfirst = false;
        query += "{\"name\":";
        query += JsonEscape(eq == std::string::npos ? pair
                                                    : pair.substr(0, eq));
        query += ",\"value\":";
        query += JsonEscape(eq == std::string::npos
                                ? ""
                                : pair.substr(eq + 1));
        query += "}";
        if (amp == std::string::npos)
          break;
        pos = amp + 1;
      }
      query += "]";
    }
    out += "{\"startedDateTime\":" +
           JsonEscape(Iso8601Utc(e.timestamp_ms));
    out += ",\"time\":0";
    out += ",\"request\":{\"method\":" + JsonEscape(e.method);
    out += ",\"url\":" + JsonEscape(e.url);
    out += ",\"httpVersion\":\"HTTP/1.1\"";
    out += ",\"headers\":" + HeadersHarJson(e.request_headers);
    out += ",\"queryString\":" + query;
    out += ",\"cookies\":[]";
    if (!e.request_body.empty()) {
      out += ",\"postData\":{\"mimeType\":";
      out += JsonEscape(HeaderValue(e.request_headers, "content-type"));
      out += ",\"text\":" + JsonEscape(e.request_body);
      out += "}";
    }
    out += "},\"response\":{\"status\":" + std::to_string(e.status);
    out += ",\"statusText\":" + JsonEscape(e.status_text);
    out += ",\"httpVersion\":\"HTTP/1.1\"";
    out += ",\"headers\":" + HeadersHarJson(e.response_headers);
    out += ",\"cookies\":[]";
    out += ",\"content\":{\"size\":" +
           std::to_string(e.response_body.size());
    out += ",\"mimeType\":" + JsonEscape(e.content_type);
    out += ",\"text\":" + JsonEscape(e.response_body);
    out += "}},\"cache\":{},\"timings\":{\"send\":0,\"wait\":0,\"receive\":0}}";
  }
  out += "]}}";
  return out;
}

}  // namespace vibenet
