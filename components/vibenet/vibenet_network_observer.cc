// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// Implementasi VibeNetNetworkObserver. Baca header-nya dulu —
// di sana ada penjelasan CDP vs patch net/ dan status verifikasi.
//
// Catatan implementasi (Chromium 105):
// - Pesan CDP adalah JSON: {"method": "Network.xxx",
//   "params": {...}}. Di-parse dengan base::JSONReader.
// - requestId CDP adalah string opaque — JANGAN diasumsikan formatnya.
// - Header CDP berbentuk {"name": "...", "value": "..."} di dalam
//   "headers" (dict) atau "request.headers" — keduanya ditangani.
// - getResponseBody dikirim agent (bukan observer) — observer hanya
//   menerima hasilnya lewat OnResponseBodyReceived() supaya satu
//   tempat yang tahu cara decode base64 (base::Base64Decode).
// - Redirect: responseReceived yang membawa "redirectResponse"
//   berarti request lama selesai (status 3xx) dan request BARU akan
//   datang dengan requestId yang sama + "redirectHasExtraInfo".
//   Di sini: entri lama ditandai REDIRECT + hop, lalu entri baru
//   dibuat untuk URL tujuan. Ini port onBeforeRedirect extension.

#include "components/vibenet/vibenet_network_observer.h"

#include "base/strings/string_util.h"
#include "base/time/time.h"
#include "components/vibenet/vibenet_scoring.h"

namespace vibenet {
namespace {

// Ambil string dari dict CDP, "" kalau tidak ada / bukan string.
std::string GetString(const base::Value::Dict& dict, const char* key) {
  const std::string* value = dict.FindString(key);
  return value ? *value : std::string();
}

int GetInt(const base::Value::Dict& dict, const char* key) {
  auto value = dict.FindInt(key);
  return value.has_value() ? value.value() : 0;
}

// Header CDP: dict {"Nama": "nilai"} -> HeaderList. Urutan dict
// base::Value tidak dijamin — untuk kebutuhan RE ini cukup, karena
// yang penting nama+nilai, bukan urutan persis di wire.
HeaderList ParseHeaders(const base::Value::Dict* headers_dict) {
  HeaderList out;
  if (!headers_dict)
    return out;
  for (const auto [name, value] : *headers_dict) {
    if (value.is_string())
      out.emplace_back(name, value.GetString());
  }
  return out;
}

std::string MethodUpper(const std::string& method) {
  return base::ToUpperASCII(method.empty() ? "GET" : method);
}

}  // namespace

VibeNetNetworkObserver::VibeNetNetworkObserver(VibeNetSession* session,
                                               int tab_id)
    : session_(session), tab_id_(tab_id) {}

VibeNetNetworkObserver::~VibeNetNetworkObserver() = default;

void VibeNetNetworkObserver::OnProtocolEvent(
    const std::string& method,
    const base::Value::Dict& params) {
  if (!session_ || !session_->is_recording())
    return;
  if (method == "Network.requestWillBeSent") {
    OnRequestWillBeSent(params);
  } else if (method == "Network.responseReceived") {
    OnResponseReceived(params);
  } else if (method == "Network.loadingFinished") {
    OnLoadingFinished(params);
  } else if (method == "Network.loadingFailed") {
    OnLoadingFailed(params);
  } else if (method == "Network.webSocketCreated") {
    OnWebSocketCreated(params);
  } else if (method == "Network.webSocketFrameSent") {
    OnWebSocketFrame(params, /*outgoing=*/true);
  } else if (method == "Network.webSocketFrameReceived") {
    OnWebSocketFrame(params, /*outgoing=*/false);
  } else if (method == "Network.webSocketClosed") {
    OnWebSocketClosed(params);
  }
  // Event lain sengaja diabaikan — body diambil utuh lewat
  // getResponseBody (lihat OnLoadingFinished + agent).
}

void VibeNetNetworkObserver::OnAgentHostClosed() {
  // Tab / renderer mati — sesi tetap disimpan (tidak dihapus),
  // supaya export masih bisa diambil dari panel. Agent yang
  // memutuskan apakah sesi ini dilanjutkan atau ditutup.
}

VibeNetEntry* VibeNetNetworkObserver::FindOrCreateByRequestId(
    const std::string& request_id,
    const std::string& url) {
  for (auto& e : session_->mutable_entries()) {
    if (!e.request_id.empty() && e.request_id == request_id)
      return &e;
  }
  VibeNetEntry entry;
  entry.request_id = request_id;
  entry.url = url;
  entry.tab_id = tab_id_;
  entry.session_id = session_->info().id;
  entry.timestamp_ms = base::Time::Now().ToJavaTime();
  session_->AddEntry(std::move(entry));
  // AddEntry bisa merge (dedup) — cari lagi entri hasil merge.
  for (auto& e : session_->mutable_entries()) {
    if (!e.request_id.empty() && e.request_id == request_id)
      return &e;
  }
  return nullptr;
}

void VibeNetNetworkObserver::OnRequestWillBeSent(
    const base::Value::Dict& params) {
  const std::string request_id = GetString(params, "requestId");
  const base::Value::Dict* request = params.FindDict("request");
  if (!request || request_id.empty())
    return;
  const std::string url = GetString(*request, "url");
  VibeNetEntry entry;
  entry.request_id = request_id;
  entry.url = url;
  entry.method = MethodUpper(GetString(*request, "method"));
  entry.tab_id = tab_id_;
  entry.session_id = session_->info().id;
  entry.timestamp_ms = base::Time::Now().ToJavaTime();
  entry.page_url = GetString(params, "documentURL");
  entry.resource_type = GetString(params, "type");
  if (const base::Value::Dict* headers = request->FindDict("headers"))
    entry.request_headers = ParseHeaders(headers);
  // postData = request body (sudah string di CDP; kalau
  // postDataEntries, itu multipart — simpan ringkasannya saja).
  entry.request_body = GetString(*request, "postData");
  // Redirect: request ini adalah lanjutan dari redirect sebelumnya.
  if (params.FindDict("redirectResponse")) {
    entry.kind = "REDIRECT";
    VibeNetHop hop;
    hop.url = url;
    hop.transition_type = "redirect";
    hop.tab_id = tab_id_;
    hop.timestamp_ms = entry.timestamp_ms;
    session_->AddHop(std::move(hop));
  }
  session_->AddEntry(std::move(entry));
}

void VibeNetNetworkObserver::OnResponseReceived(
    const base::Value::Dict& params) {
  const std::string request_id = GetString(params, "requestId");
  const base::Value::Dict* response = params.FindDict("response");
  if (!response || request_id.empty())
    return;
  const std::string url = GetString(*response, "url");
  VibeNetEntry* entry = FindOrCreateByRequestId(request_id, url);
  if (!entry)
    return;
  entry->status = GetInt(*response, "status");
  entry->status_text = GetString(*response, "statusText");
  if (const base::Value::Dict* headers = response->FindDict("headers"))
    entry->response_headers = ParseHeaders(headers);
  entry->content_type = GetString(*response, "mimeType");
  if (entry->status >= 300 && entry->status < 400)
    entry->kind = "REDIRECT";
  entry->score = ScoreImportance(*entry);
  entry->is_important = entry->score >= kImportantScore;
}

void VibeNetNetworkObserver::OnLoadingFinished(
    const base::Value::Dict& params) {
  const std::string request_id = GetString(params, "requestId");
  if (request_id.empty())
    return;
  // Minta body ke agent — agent mengirim Network.getResponseBody
  // dan hasilnya kembali lewat OnResponseBodyReceived(). Kalau
  // callback belum dipasang, entri tetap tercatat tanpa body.
  if (request_body_callback_)
    request_body_callback_(request_id);
}

void VibeNetNetworkObserver::OnLoadingFailed(
    const base::Value::Dict& params) {
  const std::string request_id = GetString(params, "requestId");
  if (request_id.empty())
    return;
  VibeNetEntry* entry = FindOrCreateByRequestId(request_id, "");
  if (!entry)
    return;
  entry->kind = "ERROR";
  entry->status = 0;
  entry->status_text = GetString(params, "errorText");
  if (params.FindBool("canceled").value_or(false))
    entry->status_text += " (canceled)";
  entry->score = ScoreImportance(*entry);
  entry->is_important = entry->score >= kImportantScore;
}

void VibeNetNetworkObserver::OnResponseBodyReceived(
    const std::string& request_id,
    const std::string& body,
    bool from_cache) {
  if (!session_)
    return;
  for (auto& e : session_->mutable_entries()) {
    if (e.request_id == request_id) {
      // Body sudah di-cap di AddEntry, tapi hasil getResponseBody
      // datang belakangan — cap ulang di sini juga.
      e.response_body = TruncateBody(body, kMaxResponseBodyChars);
      if (from_cache)
        e.status_text += " (from cache)";
      e.score = ScoreImportance(e);
      e.is_important = e.score >= kImportantScore;
      break;
    }
  }
}

void VibeNetNetworkObserver::OnWebSocketCreated(
    const base::Value::Dict& params) {
  const std::string request_id = GetString(params, "requestId");
  const std::string url = GetString(params, "url");
  if (request_id.empty())
    return;
  VibeNetEntry entry;
  entry.request_id = request_id;
  entry.url = url;
  entry.method = "GET";
  entry.transport = Transport::kWebSocket;
  entry.tab_id = tab_id_;
  entry.session_id = session_->info().id;
  entry.timestamp_ms = base::Time::Now().ToJavaTime();
  entry.status_text = "WebSocket Created";
  session_->AddEntry(std::move(entry));
}

void VibeNetNetworkObserver::OnWebSocketFrame(
    const base::Value::Dict& params,
    bool outgoing) {
  const std::string request_id = GetString(params, "requestId");
  const base::Value::Dict* response = params.FindDict("response");
  if (!response || request_id.empty())
    return;
  VibeNetEntry* entry = FindOrCreateByRequestId(request_id, "");
  if (!entry)
    return;
  // Frame text disimpan apa adanya (di-cap); frame binary / opcode
  // 2 hanya dicatat panjangnya — sama seperti injected.js extension
  // ("[Binary WebSocket Frame]").
  const int opcode = GetInt(*response, "opcode");
  std::string payload = GetString(*response, "payloadData");
  if (opcode == 2) {
    payload = "[Binary WebSocket Frame, " +
              std::to_string(payload.size()) + " chars]";
  }
  const std::string line =
      (outgoing ? ">> " : "<< ") + payload + "\n";
  entry->response_body =
      TruncateBody(entry->response_body + line, kMaxResponseBodyChars);
  entry->score = ScoreImportance(*entry);
  entry->is_important = entry->score >= kImportantScore;
}

void VibeNetNetworkObserver::OnWebSocketClosed(
    const base::Value::Dict& params) {
  const std::string request_id = GetString(params, "requestId");
  if (request_id.empty())
    return;
  for (auto& e : session_->mutable_entries()) {
    if (e.request_id == request_id) {
      e.status_text = "WebSocket Closed";
      break;
    }
  }
}

}  // namespace vibenet
