// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// VibeNetDevToolsAgent — pemilik sesi + pemasang observer CDP.
//
// Satu agent per tab yang direkam. Tugasnya:
//   1. Attach ke DevToolsAgentHost milik WebContents tab itu
//      (content::DevToolsAgentHost::GetOrCreateFor(web_contents)).
//   2. Kirim "Network.enable" (+ "Page.enable" kalau DOM snapshot
//      diaktifkan — v1: Page.enable MATI dulu, DOM snapshot diambil
//      lewat JavaScript di renderer saat navigasi, lihat README).
//   3. Teruskan event CDP ke VibeNetNetworkObserver.
//   4. Jawab Network.getResponseBody: kirim perintah, terima hasil,
//      decode base64 kalau perlu, teruskan ke observer.
//   5. Sediakan sesi ke Java bridge (VibeNetBridge): Start/Stop,
//      NewSession, ExportJson, ExportHar.
//
// THREADING (Chromium 105): semua method di sini jalan di UI thread.
// DevToolsAgentHostClient::DispatchProtocolMessage juga UI thread.
// JANGAN panggil dari IO thread.
//
// STATUS VERIFIKASI: sama seperti observer — file ini bergantung ke
// header Chromium penuh dan BELUM terverifikasi compile di VM ini.
// Lihat components/vibenet/README.md § "Yang belum terverifikasi".

#ifndef COMPONENTS_VIBENET_VIBENET_DEVTOOLS_AGENT_H_
#define COMPONENTS_VIBENET_VIBENET_DEVTOOLS_AGENT_H_

#include <memory>
#include <string>

#include <map>

#include "base/memory/weak_ptr.h"
#include "components/vibenet/vibenet_network_observer.h"
#include "components/vibenet/vibenet_session.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/devtools_agent_host_client.h"
#include "content/public/browser/web_contents.h"

namespace vibenet {

// Agent untuk satu WebContents. Dibuat saat tab mulai direkam,
// dihancurkan saat tab ditutup (WebContentsObserver di Chrome
// memanggil Destroy saat WebContentsDestroyed — wiring itu ada di
// chrome/browser, lihat README § Integrasi).
// Agent ADALAH DevToolsAgentHostClient-nya: dia yang menerima
// semua pesan CDP (event + hasil perintah), parse JSON-nya, lalu:
//   - pesan "method"  -> observer_->OnProtocolEvent()
//   - pesan "id"+"result" (hasil Network.getResponseBody) ->
//     OnGetResponseBodyResult() via peta id -> requestId.
class VibeNetDevToolsAgent : public content::DevToolsAgentHostClient {
 public:
  explicit VibeNetDevToolsAgent(content::WebContents* web_contents);
  ~VibeNetDevToolsAgent();

  VibeNetDevToolsAgent(const VibeNetDevToolsAgent&) = delete;
  VibeNetDevToolsAgent& operator=(const VibeNetDevToolsAgent&) = delete;

  // Mulai merekam tab ini: attach + Network.enable. Mengembalikan
  // false kalau WebContents sudah mati / attach gagal.
  bool Start();
  // Berhenti merekam (detach). Sesi TIDAK dihapus — export masih bisa.
  void Stop();

  VibeNetSession* session() { return session_.get(); }
  const VibeNetSession* session() const { return session_.get(); }
  bool is_recording() const { return is_recording_; }

  // Sesi baru untuk tab ini (tombol "Sesi Baru" / buka link baru).
  // Sesi lama dibuang (sudah di-export? itu urusan panel — panel
  // menanyakan dulu sebelum memanggil ini).
  void NewSession(const std::string& start_url);

  // Export — string JSON/HAR lengkap, siap ditulis Java bridge.
  std::string ExportJson();
  std::string ExportHar();

  // Dipanggil observer saat loadingFinished: kirim getResponseBody.
  void RequestResponseBody(const std::string& request_id);

  // content::DevToolsAgentHostClient.
  void DispatchProtocolMessage(content::DevToolsAgentHost* agent_host,
                               base::span<const uint8_t> message) override;
  void AgentHostClosed(content::DevToolsAgentHost* agent_host) override;

 private:
  // Kirim satu perintah CDP, kembalikan id perintahnya (untuk
  // mencocokkan respons). Pesan: {"id": N, "method": "...",
  // "params": {...}}.
  int SendCommand(const std::string& method, const std::string& params_json);

  // Respons getResponseBody — hasil di-decode dan diteruskan ke
  // observer. `request_id` diambil dari peta pending_get_body_.
  void OnGetResponseBodyResult(const std::string& request_id,
                               const base::Value::Dict& result);

  content::WebContents* web_contents_;  // tidak dimiliki agent
  scoped_refptr<content::DevToolsAgentHost> agent_host_;
  std::unique_ptr<VibeNetSession> session_;
  std::unique_ptr<VibeNetNetworkObserver> observer_;
  bool is_recording_ = false;
  int next_command_id_ = 1;
  // id perintah getResponseBody yang masih menunggu hasil ->
  // requestId CDP-nya.
  std::map<int, std::string> pending_get_body_;
  base::WeakPtrFactory<VibeNetDevToolsAgent> weak_factory_{this};
};

}  // namespace vibenet

#endif  // COMPONENTS_VIBENET_VIBENET_DEVTOOLS_AGENT_H_
