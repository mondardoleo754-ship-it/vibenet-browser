// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// Export sesi — JSON v2 (kompatibel extension) + HAR 1.2.
// File ini SENGAJA hanya pakai C++ standar: JSON dirakit manual
// dengan escaping yang benar, supaya bisa diuji di luar Chromium.
// Di build Chromium, hasilnya string yang sama — Java bridge
// (VibeNetBridge) tinggal menulisnya ke file / share intent.
// JANGAN ganti format JSON v2 tanpa bump versi di sini DAN di
// extension — tool yang baca export (AI prompt generator, REA,
// script analisis capture) bergantung ke field ini.

#ifndef COMPONENTS_VIBENET_VIBENET_EXPORT_H_
#define COMPONENTS_VIBENET_VIBENET_EXPORT_H_

#include <string>
#include <vector>

#include "components/vibenet/vibenet_session.h"

namespace vibenet {

// Escape satu string jadi literal JSON ("..." dengan \", \\, \n,
// \u00XX untuk kontrol). Dipakai semua serializer di bawah.
std::string JsonEscape(const std::string& s);

// Format waktu epoch-ms jadi ISO 8601 UTC ("2026-11-28T18:00:00.123Z").
// Dipakai exportedAt (JSON v2) dan startedDateTime (HAR).
std::string Iso8601Utc(int64_t timestamp_ms);

// Export JSON v2 — FORMAT SAMA dengan content.js buildAndDownload():
//   {version: 2, exportedAt, session: {id, startTime, startUrl},
//    hops: [...], entries: [...]}
// entries diurutkan TERBARU dulu (sama seperti requests di content.js).
// Field per entri: id, kind, transport, url, method, status,
// statusText, timestamp, tabId, sessionId, requestHeaders,
// responseHeaders, requestBody, responseBody, contentType, pageUrl,
// score, isImportant, hasAuth, isJson (+ native: requestId,
// mergedFromWebreq kalau true).
std::string ExportSessionJson(const VibeNetSession& session,
                              int64_t exported_at_ms);

// Export HAR 1.2 — format standar yang bisa dibuka di DevTools /
// mitmproxy / REA inspect_web_network_capture. Satu entri HAR per
// VibeNetEntry (SNAPSHOT di-skip — bukan request network).
//   {log: {version: "1.2", creator: {name: "VibeNet", version: "1.0"},
//          entries: [{startedDateTime, time, request: {...},
//                     response: {...}, timings: {...}}]}}
std::string ExportSessionHar(const VibeNetSession& session);

// Dedup final sebelum export — port lib.js dedupeEntries().
// Dipanggil ExportSessionJson/Har secara internal; diekspos supaya
// bisa diuji satuan. Mengembalikan salinan entries yang sudah bersih.
std::vector<VibeNetEntry> DedupeEntriesForExport(
    const std::vector<VibeNetEntry>& entries);

}  // namespace vibenet

#endif  // COMPONENTS_VIBENET_VIBENET_EXPORT_H_
