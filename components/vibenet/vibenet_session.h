// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// Sesi capture native — pengganti chrome.storage.local di extension.
// Satu sesi = satu alur browsing (buka link -> redirect -> tujuan),
// nyambung antar tab dan antar navigasi, sama seperti Session di
// lib.js (newSession / SESSIONS_KEY "vibenet_sessions_v2").
//
// Perbedaan dari extension (sengaja):
// - Ring buffer 2000 entri/sesi (extension: 500/tab) — body sudah
//   di-cap, jadi ini aman di memori HP.
// - Dedup dua arah WEBREQ <-> MAIN di sini (port v2.12 lib.js
//   findTwin/dedupeEntries), bukan cuma di export.
// - Tidak ada tulis storage tiap request (extension: debounce 500ms);
//   sesi hidup di memori C++, di-flush ke file JSON saat Export /
//   saat tab ditutup, lewat VibeNetBridge (Java).
// - Threading: semua method dipanggil dari UI thread browser
//   (sama seperti DevToolsAgentHostClient di Chromium 105). JANGAN
//   panggil dari network thread tanpa posting ke UI thread dulu.

#ifndef COMPONENTS_VIBENET_VIBENET_SESSION_H_
#define COMPONENTS_VIBENET_VIBENET_SESSION_H_

#include <cstdint>
#include <string>
#include <vector>

#include "components/vibenet/vibenet_types.h"

namespace vibenet {

// Satu sesi capture. Pemilik: VibeNetDevToolsAgent (satu agent per
// tab aktif). Sesi baru dibuat saat: user tekan "Sesi Baru", user
// buka link dari panel, atau tab baru dibuka dari tab yang sedang
// direkam (opener — sama seperti chrome.tabs.onCreated di extension).
class VibeNetSession {
 public:
  VibeNetSession(std::string id, int64_t start_time_ms, std::string start_url);
  ~VibeNetSession();

  const VibeNetSessionInfo& info() const { return info_; }
  const std::vector<VibeNetEntry>& entries() const { return entries_; }
  // Akses mutable — HANYA untuk observer/agent yang perlu melengkapi
  // entri yang sedang berjalan (status/body datang belakangan).
  // Jangan pakai untuk menambah entri baru (pakai AddEntry).
  std::vector<VibeNetEntry>& mutable_entries() { return entries_; }
  const std::vector<VibeNetHop>& hops() const { return hops_; }
  bool is_recording() const { return is_recording_; }
  void SetRecording(bool recording) { is_recording_ = recording; }

  // Tambah entri baru. Kalau entri ini kembar WEBREQ<->MAIN dengan
  // entri yang sudah ada (port v2.12), digabung ke entri lama dan
  // mengembalikan false (tidak ada baris baru). Kalau tidak ada
  // kembar, entri di-skor (ScoreImportance), di-cap bodinya, lalu
  // disimpan — mengembalikan true.
  // Entri SNAPSHOT dan NAV tidak pernah di-dedup sebagai request.
  bool AddEntry(VibeNetEntry entry);

  // Tambah hop navigasi. Hop yang sama (url + <2 dtk dari hop
  // terakhir) tidak didobel — sama seperti BG_HOP di content.js.
  void AddHop(VibeNetHop hop);

  // Tempel body HTML dokumen ke entri NAV yang cocok (port DOC_HTML
  // v2.8). Mengembalikan true kalau ada NAV yang cocok.
  bool AttachDocumentHtml(const std::string& url,
                          const std::string& html,
                          int64_t timestamp_ms,
                          bool auto_snapshot);

  // Cari entri berdasarkan id (untuk update by-id dari background,
  // mis. DOC_HTML yang datang belakangan). nullptr kalau tidak ada.
  VibeNetEntry* FindById(const std::string& id);

  // Cari kembar terdekat (port lib.js findTwin). nullptr kalau tidak ada.
  VibeNetEntry* FindTwin(const VibeNetEntry& entry);

  // Bersihkan sesi (dipakai tombol "Hapus" / "Sesi Baru").
  void Clear();

  size_t entry_count() const { return entries_.size(); }

  // Buat id entri baru: "vn_<ms>_<rand>". Dipakai observer/agent.
  static std::string NewEntryId(int64_t now_ms);
  // Buat id sesi baru: "sess_<base36 ms>_<rand>" (port lib.js
  // makeSessionId — formatnya SAMA supaya export lama/baru bisa
  // dibandingkan).
  static std::string NewSessionId(int64_t now_ms);

 private:
  VibeNetSessionInfo info_;
  std::vector<VibeNetEntry> entries_;
  std::vector<VibeNetHop> hops_;
  bool is_recording_ = true;
};

}  // namespace vibenet

#endif  // COMPONENTS_VIBENET_VIBENET_SESSION_H_
