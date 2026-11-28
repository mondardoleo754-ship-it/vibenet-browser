// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// Implementasi VibeNetDevToolsAgent — agent ADALAH DevToolsAgentHostClient.
//
// Alur pesan CDP (semua di UI thread):
//   Masuk  : DispatchProtocolMessage() parse JSON.
//            - ada "method"  -> observer_->OnProtocolEvent()
//            - ada "id"+"result" -> OnGetResponseBodyResult() (peta
//              pending_get_body_ : id perintah -> requestId)
//   Keluar : SendCommand() kirim {"id","method","params"}.
//            Network.getResponseBody dicatat id-nya di pending_get_body_.
//
// CATATAN API (Chromium 105 — HARUS dicek ulang di mesin build):
// - DevToolsAgentHost::GetOrCreateFor(WebContents*), AttachClient /
//   DetachClient, dan signature DispatchProtocolMessage — di M105
//   bentuknya (agent_host, span<const uint8_t>). Kalau checkout yang
//   dipakai (105 vs 132 — lihat TODO rebase di README root) memakai
//   signature lama (string), sesuaikan DUA tempat ini saja:
//   DispatchProtocolMessage() di bawah dan SendCommand().
//   Desain sesi/export/scoring TIDAK berubah karena perbedaan itu.

#include "components/vibenet/vibenet_devtools_agent.h"

#include "base/base64.h"
#include "base/json/json_reader.h"
#include "base/time/time.h"
#include "components/vibenet/vibenet_export.h"

namespace vibenet {
namespace {

// Cap buffer CDP — body di atas ini tidak di-buffer network service
// dan getResponseBody bisa gagal. 10 MB total / 5 MB per resource
// cukup untuk API JSON; body HTML 500 KB (cap kita) jauh di bawahnya.
constexpr int kMaxTotalBufferSize = 10 * 1024 * 1024;
constexpr int kMaxResourceBufferSize = 5 * 1024 * 1024;

int64_t NowMs() {
  return base::Time::Now().ToJavaTime();
}

}  // namespace

VibeNetDevToolsAgent::VibeNetDevToolsAgent(
    content::WebContents* web_contents)
    : web_contents_(web_contents) {
  const int64_t now = NowMs();
  session_ = std::make_unique<VibeNetSession>(
      VibeNetSession::NewSessionId(now), now,
      web_contents_ ? web_contents_->GetLastCommittedURL().spec() : "");
}

VibeNetDevToolsAgent::~VibeNetDevToolsAgent() {
  Stop();
}

bool VibeNetDevToolsAgent::Start() {
  if (is_recording_ || !web_contents_)
    return is_recording_;
  agent_host_ = content::DevToolsAgentHost::GetOrCreateFor(web_contents_);
  if (!agent_host_)
    return false;
  observer_ = std::make_unique<VibeNetNetworkObserver>(
      session_.get(), /*tab_id=*/0);
  // Observer minta body lewat agent (lihat observer.h).
  observer_->SetRequestBodyCallback(
      [weak = weak_factory_.GetWeakPtr()](const std::string& request_id) {
        if (weak)
          weak->RequestResponseBody(request_id);
      });
  agent_host_->AttachClient(this);
  SendCommand("Network.enable",
              "{\"maxTotalBufferSize\":" +
                  std::to_string(kMaxTotalBufferSize) +
                  ",\"maxResourceBufferSize\":" +
                  std::to_string(kMaxResourceBufferSize) + "}");
  is_recording_ = true;
  session_->SetRecording(true);
  return true;
}

void VibeNetDevToolsAgent::Stop() {
  if (!is_recording_)
    return;
  is_recording_ = false;
  if (session_)
    session_->SetRecording(false);
  if (agent_host_)
    agent_host_->DetachClient(this);
  observer_.reset();
  agent_host_.reset();
  pending_get_body_.clear();
}

void VibeNetDevToolsAgent::NewSession(const std::string& start_url) {
  const bool was_recording = is_recording_;
  Stop();
  const int64_t now = NowMs();
  session_ = std::make_unique<VibeNetSession>(
      VibeNetSession::NewSessionId(now), now, start_url);
  if (was_recording)
    Start();
}

std::string VibeNetDevToolsAgent::ExportJson() {
  if (!session_)
    return "{}";
  return ExportSessionJson(*session_, NowMs());
}

std::string VibeNetDevToolsAgent::ExportHar() {
  if (!session_)
    return "{}";
  return ExportSessionHar(*session_);
}

void VibeNetDevToolsAgent::DispatchProtocolMessage(
    content::DevToolsAgentHost* agent_host,
    base::span<const uint8_t> message) {
  (void)agent_host;
  auto parsed = base::JSONReader::Read(
      base::StringPiece(reinterpret_cast<const char*>(message.data()),
                        message.size()));
  if (!parsed || !parsed->is_dict())
    return;
  const base::Value::Dict& dict = parsed->GetDict();
  // Hasil perintah: {"id": N, "result": {...}}.
  if (auto id = dict.FindInt("id")) {
    auto it = pending_get_body_.find(*id);
    if (it != pending_get_body_.end()) {
      const std::string request_id = it->second;
      pending_get_body_.erase(it);
      if (const base::Value::Dict* result = dict.FindDict("result"))
        OnGetResponseBodyResult(request_id, *result);
      return;
    }
    // Hasil perintah lain (mis. Network.enable) — tidak perlu aksi.
    return;
  }
  // Event: {"method": "Network.xxx", "params": {...}}.
  const std::string* method = dict.FindString("method");
  const base::Value::Dict* params = dict.FindDict("params");
  if (!method || !params || !observer_)
    return;
  observer_->OnProtocolEvent(*method, *params);
}

void VibeNetDevToolsAgent::AgentHostClosed(
    content::DevToolsAgentHost* agent_host) {
  (void)agent_host;
  if (observer_)
    observer_->OnAgentHostClosed();
  // Sesi tetap disimpan — export masih bisa diambil dari panel.
  is_recording_ = false;
  if (session_)
    session_->SetRecording(false);
}

int VibeNetDevToolsAgent::SendCommand(const std::string& method,
                                      const std::string& params_json) {
  if (!agent_host_)
    return -1;
  const int id = next_command_id_++;
  const std::string message = "{\"id\":" + std::to_string(id) +
                              ",\"method\":\"" + method +
                              "\",\"params\":" + params_json + "}";
  agent_host_->DispatchProtocolMessage(
      agent_host_.get(),
      base::span<const uint8_t>(
          reinterpret_cast<const uint8_t*>(message.data()), message.size()));
  return id;
}

void VibeNetDevToolsAgent::RequestResponseBody(
    const std::string& request_id) {
  const int id = SendCommand("Network.getResponseBody",
                             "{\"requestId\":\"" + request_id + "\"}");
  if (id >= 0)
    pending_get_body_[id] = request_id;
}

void VibeNetDevToolsAgent::OnGetResponseBodyResult(
    const std::string& request_id,
    const base::Value::Dict& result) {
  if (!observer_)
    return;
  const std::string* body = result.FindString("body");
  if (!body)
    return;
  const bool base64_encoded = result.FindBool("base64Encoded").value_or(false);
  std::string decoded = *body;
  if (base64_encoded && !base::Base64Decode(*body, &decoded)) {
    // Gagal decode — simpan apa adanya, jangan buang entri.
    decoded = *body;
  }
  observer_->OnResponseBodyReceived(request_id, decoded,
                                    /*from_cache=*/false);
}

}  // namespace vibenet
