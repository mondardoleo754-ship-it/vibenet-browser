// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// VibeNet native — tipe data bersama.
// File ini SENGAJA hanya pakai C++ standar (tanpa header Chromium),
// supaya logika inti (scoring, sesi, export) bisa diuji compile +
// unit test di mesin mana pun, tanpa checkout Chromium.
// Lapisan yang butuh Chromium (DevTools, JNI) hidup di file
// vibenet_network_observer.* dan vibenet_devtools_agent.* saja,
// dan mereka hanya memakai tipe di sini.
//
// Format entri = format export JSON v2 extension VibeNet
// (reference/extension-v2.12/lib.js + content.js):
//   {version: 2, exportedAt, session, hops, entries}
// Field inti HARUS sama persis supaya capture native bisa
// dibandingkan 1:1 dengan capture extension lama. Field tambahan
// native ditandai (requestId CDP, mergedFromWebreq, dll).

#ifndef COMPONENTS_VIBENET_VIBENET_TYPES_H_
#define COMPONENTS_VIBENET_VIBENET_TYPES_H_

#include <cstdint>
#include <string>
#include <utility>
#include <vector>

namespace vibenet {

// Satu header HTTP: (nama, nilai). Urutan dipertahankan seperti
// datang dari network — jangan diubah jadi map, karena header yang
// sama bisa muncul dua kali (mis. Set-Cookie).
using HeaderList = std::vector<std::pair<std::string, std::string>>;

// Transport — dari mana entri ini direkam. "WEBREQ" dipertahankan
// sebagai nilai legacy supaya hasil merge dengan jejak extension
// masih bisa dibaca; native CDP memakai FETCH/XHR/WS/dll.
enum class Transport {
  kFetch,
  kXhr,
  kWebSocket,
  kBeacon,
  kWebRequest,  // WEBREQ — entri dari network layer (bukan MAIN world)
  kNavigation,  // NAV — navigasi dokumen main-frame
  kSnapshot,    // SNAPSHOT — potret HTML dokumen (bukan request)
  kOther,
};

std::string TransportToString(Transport t);
Transport TransportFromString(const std::string& s);

// Satu entri traffic. Semua string body sudah dipotong di cap
// (lihat kMaxRequestBodyChars / kMaxResponseBodyChars) sebelum
// disimpan — jangan pernah simpan body tanpa batas.
struct VibeNetEntry {
  std::string id;            // unik per sesi, mis. "vn_<ms>_<rand>"
  std::string kind;          // "NAV" | "COMPLETED" | "REDIRECT" | "ERROR" | ""
  Transport transport = Transport::kOther;
  std::string url;
  std::string method = "GET";  // selalu uppercase
  int status = 0;              // 0 = belum selesai / error network
  std::string status_text;     // mis. "HTTP 200"
  int64_t timestamp_ms = 0;    // epoch ms, sama seperti Date.now() di JS
  int tab_id = -1;
  std::string session_id;
  std::string request_id;  // requestId CDP — kunci merge request/response
  std::string resource_type;  // "Document" | "XHR" | "Fetch" | "WebSocket" | ...
  HeaderList request_headers;
  HeaderList response_headers;
  std::string request_body;   // "" kalau tidak ada body
  std::string response_body;  // "" kalau tidak ada / tidak terbaca
  std::string content_type;   // lowercase, dari header Content-Type
  std::string page_url;       // URL halaman saat request terjadi
  int score = 0;              // 0..100, lihat vibenet_scoring.h
  bool is_important = false;  // score >= kImportantScore
  bool has_auth = false;      // ada header auth/token/cookie
  bool is_json = false;       // content-type JSON atau body JSON
  bool merged_from_webreq = false;  // hasil merge WEBREQ + MAIN (v2.12)
  bool is_snapshot = false;         // entri SNAPSHOT (DOC_HTML)
  int64_t doc_html_at_ms = 0;       // kapan body HTML terakhir ditempel
};

// Satu hop navigasi — rantai halaman yang dilewati sesi ini.
// Sama seperti `hops` di export v2 extension.
struct VibeNetHop {
  std::string url;
  std::string transition_type;  // "link" | "reload" | "typed" | ...
  int tab_id = -1;
  int64_t timestamp_ms = 0;
  int64_t duration_from_prev_ms = 0;
};

// Satu sesi capture — sama seperti `session` di export v2.
struct VibeNetSessionInfo {
  std::string id;  // mis. "sess_<base36 ms>_<rand>"
  int64_t start_time_ms = 0;
  std::string start_url;
};

// Cap — SAMA dengan extension v2.12 (lib.js), jangan diubah sepihak:
// ubah di sini berarti hasil native tidak lagi sebanding dengan
// capture extension lama.
//   MAX_BODY_REQUEST = 50.000, MAX_BODY_HTML/JSON = 500.000
inline constexpr size_t kMaxRequestBodyChars = 50000;
inline constexpr size_t kMaxResponseBodyChars = 500000;
// Native boleh simpan LEBIH BANYAK entri dari extension (extension:
// 500/tab, 200 bgEvents). 2000 entri/sesi masih aman di memori HP
// karena tiap body sudah di-cap di atas.
inline constexpr size_t kMaxEntriesPerSession = 2000;
inline constexpr size_t kMaxHopsPerSession = 200;
// Window merge WEBREQ <-> MAIN — SAMA dengan MERGE_WINDOW_MS lib.js.
inline constexpr int64_t kMergeWindowMs = 15000;
// Marker potong body — SAMA dengan lib.js / injected.js.
std::string TruncateBody(const std::string& body, size_t limit);

}  // namespace vibenet

#endif  // COMPONENTS_VIBENET_VIBENET_TYPES_H_
