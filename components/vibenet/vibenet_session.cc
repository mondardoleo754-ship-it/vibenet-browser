// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).

#include "components/vibenet/vibenet_session.h"

#include <algorithm>
#include <cctype>
#include <cstdlib>

#include "components/vibenet/vibenet_scoring.h"

namespace vibenet {
namespace {

// Rand kecil untuk id — cukup untuk id entri/sesi (bukan keamanan).
std::string RandSuffix() {
  static const char kChars[] = "abcdefghijklmnopqrstuvwxyz0123456789";
  std::string out;
  for (int i = 0; i < 6; ++i)
    out += kChars[std::rand() % (sizeof(kChars) - 1)];
  return out;
}

std::string ToBase36(int64_t value) {
  static const char kDigits[] = "0123456789abcdefghijklmnopqrstuvwxyz";
  if (value <= 0)
    return "0";
  std::string out;
  while (value > 0) {
    out += kDigits[value % 36];
    value /= 36;
  }
  std::reverse(out.begin(), out.end());
  return out;
}

}  // namespace

VibeNetSession::VibeNetSession(std::string id,
                               int64_t start_time_ms,
                               std::string start_url) {
  info_.id = std::move(id);
  info_.start_time_ms = start_time_ms;
  info_.start_url = std::move(start_url);
}

VibeNetSession::~VibeNetSession() = default;

std::string VibeNetSession::NewEntryId(int64_t now_ms) {
  return "vn_" + std::to_string(now_ms) + "_" + RandSuffix();
}

std::string VibeNetSession::NewSessionId(int64_t now_ms) {
  return "sess_" + ToBase36(now_ms) + "_" + RandSuffix();
}

VibeNetEntry* VibeNetSession::FindById(const std::string& id) {
  for (auto& e : entries_) {
    if (e.id == id)
      return &e;
  }
  return nullptr;
}

VibeNetEntry* VibeNetSession::FindTwin(const VibeNetEntry& entry) {
  // Port lib.js findTwin(): satu WEBREQ + satu MAIN, url+method sama,
  // selisih <= kMergeWindowMs, tab sama, yang TERDEKAT yang menang.
  if (entry.transport == Transport::kSnapshot)
    return nullptr;
  VibeNetEntry* best = nullptr;
  int64_t best_dt = kMergeWindowMs + 1;
  for (auto& r : entries_) {
    if (r.url != entry.url)
      continue;
    if (r.transport == Transport::kSnapshot)
      continue;
    if (r.method != entry.method)
      continue;
    const int64_t dt = r.timestamp_ms > entry.timestamp_ms
                           ? r.timestamp_ms - entry.timestamp_ms
                           : entry.timestamp_ms - r.timestamp_ms;
    if (dt > kMergeWindowMs || dt >= best_dt)
      continue;
    const bool r_is_webreq = r.transport == Transport::kWebRequest;
    const bool e_is_webreq = entry.transport == Transport::kWebRequest;
    if (r_is_webreq == e_is_webreq)
      continue;
    if (r.tab_id != -1 && entry.tab_id != -1 && r.tab_id != entry.tab_id)
      continue;
    best = &r;
    best_dt = dt;
  }
  return best;
}

bool VibeNetSession::AddEntry(VibeNetEntry entry) {
  if (entry.id.empty())
    entry.id = NewEntryId(entry.timestamp_ms);
  if (entry.session_id.empty())
    entry.session_id = info_.id;
  if (entry.tab_id == -1)
    entry.tab_id = 0;
  // Cap body — SAMA seperti extension (50 KB request, 500 KB response).
  entry.request_body =
      TruncateBody(entry.request_body, kMaxRequestBodyChars);
  entry.response_body =
      TruncateBody(entry.response_body, kMaxResponseBodyChars);

  // Dedup dua arah (v2.12). SNAPSHOT tidak pernah di-merge sebagai
  // request — dia dokumen, bukan kembar request.
  if (entry.transport != Transport::kSnapshot) {
    if (VibeNetEntry* twin = FindTwin(entry)) {
      if (entry.transport != Transport::kWebRequest &&
          twin->transport == Transport::kWebRequest) {
        // MAIN datang belakangan — upgrade baris WEBREQ di tempat.
        const std::string keep_id = twin->id;
        if (entry.status != 0)
          twin->status = entry.status;
        if (!entry.status_text.empty())
          twin->status_text = entry.status_text;
        if (!entry.kind.empty())
          twin->kind = entry.kind;
        twin->transport = entry.transport;
        twin->merged_from_webreq = true;
        if (!entry.request_body.empty())
          twin->request_body = entry.request_body;
        if (!entry.response_body.empty())
          twin->response_body = entry.response_body;
        if (!entry.content_type.empty())
          twin->content_type = entry.content_type;
        if (!entry.page_url.empty())
          twin->page_url = entry.page_url;
        for (const auto& h : entry.request_headers)
          twin->request_headers.push_back(h);
        for (const auto& h : entry.response_headers)
          twin->response_headers.push_back(h);
        twin->id = keep_id;
        twin->score = ScoreImportance(*twin);
        twin->is_important = twin->score >= kImportantScore;
        return false;
      }
      if (entry.transport == Transport::kWebRequest &&
          twin->transport != Transport::kWebRequest) {
        // WEBREQ datang belakangan — tempel ke baris MAIN.
        if (entry.status != 0)
          twin->status = entry.status;
        if (!entry.status_text.empty())
          twin->status_text = entry.status_text;
        if (twin->request_body.empty() && !entry.request_body.empty())
          twin->request_body = entry.request_body;
        for (const auto& h : entry.response_headers)
          twin->response_headers.push_back(h);
        twin->score = ScoreImportance(*twin);
        twin->is_important = twin->score >= kImportantScore;
        return false;
      }
    }
  }

  entry.score = ScoreImportance(entry);
  entry.is_important = entry.score >= kImportantScore;
  // has_auth / is_json — dihitung di sini supaya export tidak perlu
  // hitung ulang (extension menghitungnya di scoreEntry()).
  for (const auto& h : entry.request_headers) {
    std::string kl = h.first;
    for (auto& c : kl)
      c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    if (kl.find("authorization") != std::string::npos ||
        kl.find("token") != std::string::npos ||
        kl.find("cookie") != std::string::npos) {
      entry.has_auth = true;
      break;
    }
  }
  {
    std::string ct = entry.content_type;
    for (auto& c : ct)
      c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    entry.is_json = ct.find("json") != std::string::npos;
  }

  entries_.push_back(std::move(entry));
  if (entries_.size() > kMaxEntriesPerSession) {
    // Ring buffer: buang yang PALING LAMA (ujung belakang — entries_
    // disimpan urut waktu naik, jadi hapus dari depan).
    entries_.erase(entries_.begin(),
                   entries_.begin() + (entries_.size() -
                                       kMaxEntriesPerSession));
  }
  return true;
}

void VibeNetSession::AddHop(VibeNetHop hop) {
  if (!hops_.empty()) {
    const VibeNetHop& last = hops_.back();
    // Hop sama dalam <2 dtk tidak didobel (port BG_HOP content.js).
    if (last.url == hop.url &&
        (hop.timestamp_ms - last.timestamp_ms) < 2000) {
      return;
    }
    hop.duration_from_prev_ms = hop.timestamp_ms - last.timestamp_ms;
  }
  hops_.push_back(std::move(hop));
  if (hops_.size() > kMaxHopsPerSession)
    hops_.erase(hops_.begin(),
                hops_.begin() + (hops_.size() - kMaxHopsPerSession));
}

bool VibeNetSession::AttachDocumentHtml(const std::string& url,
                                        const std::string& html,
                                        int64_t timestamp_ms,
                                        bool auto_snapshot) {
  // Cari NAV yang cocok — persis dulu (url sama), fallback NAV
  // terbaru di tab ini dalam 120 dtk (port DOC_HTML v2.8).
  VibeNetEntry* target = nullptr;
  for (auto it = entries_.rbegin(); it != entries_.rend(); ++it) {
    if (it->kind == "NAV" && it->url == url) {
      target = &(*it);
      break;
    }
  }
  if (!target) {
    for (auto it = entries_.rbegin(); it != entries_.rend(); ++it) {
      if (it->kind == "NAV" &&
          (timestamp_ms - it->timestamp_ms) <= 120000 &&
          (timestamp_ms - it->timestamp_ms) >= -120000) {
        target = &(*it);
        break;
      }
    }
  }
  if (!target)
    return false;
  // Hanya simpan yang TERBARU (docHtmlAt) — body kosong tidak pernah
  // menghapus body yang sudah ada (port v2.8).
  if (target->doc_html_at_ms == 0 || timestamp_ms >= target->doc_html_at_ms) {
    target->response_body = TruncateBody(html, kMaxResponseBodyChars);
    target->doc_html_at_ms = timestamp_ms;
    if (auto_snapshot)
      target->is_snapshot = true;
    if (target->content_type.empty())
      target->content_type = "text/html";
  }
  return true;
}

void VibeNetSession::Clear() {
  entries_.clear();
  hops_.clear();
}

}  // namespace vibenet
