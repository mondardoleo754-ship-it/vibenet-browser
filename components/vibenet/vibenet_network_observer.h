// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// VibeNetNetworkObserver — jembatan CDP Network domain -> VibeNetEntry.
//
// CARA KERJA (Chromium 105):
//   VibeNetDevToolsAgent memasang observer ini ke DevToolsAgentHost
//   milik satu WebContents, lalu mengirim "Network.enable".
//   Setiap event Network.* yang masuk diterjemahkan di sini menjadi
//   VibeNetEntry dan dimasukkan ke VibeNetSession:
//     requestWillBeSent  -> entri baru (url, method, header, body
//                           request kalau ada di postData)
//     responseReceived   -> status + header response + content-type
//     dataReceived       -> (diabaikan isinya — body diambil utuh
//                           lewat getResponseBody, bukan dari potongan)
//     loadingFinished    -> panggil Network.getResponseBody, lalu
//                           lengkapi entri dan tandai selesai
//     loadingFailed      -> kind ERROR, status 0, pesan error
//     redirectResponse   -> (di dalam responseReceived) entri REDIRECT
//                           + hop baru, sama seperti onBeforeRedirect
//                           di webRequest extension
//     webSocketCreated / webSocketFrameSent / webSocketFrameReceived /
//     webSocketClosed    -> entri WS (frame text disimpan, frame
//                           binary hanya dicatat panjangnya — sama
//                           seperti injected.js extension)
//
// KENAPA CDP, BUKAN PATCH net/ LANGSUNG:
//   - CDP melihat SEMUA konteks yang lewat Network Service: page,
//     worker, service worker, dan frame yang menyimpan referensi
//     fetch asli — persis kasus yang bikin extension v2.9 gagal
//     menangkap body track/finalize move2link.
//   - Tidak perlu ubah net/url_request/ atau net/http/ — patch di
//     sana dalam, rawan pecah tiap rebase, dan butuh paham
//     URLRequestJob / HttpNetworkTransaction dari dalam.
//   - Kekurangan CDP (jujur): response body HANYA bisa diambil
//     setelah loadingFinished (bukan streaming), dan body yang
//     di-serve dari cache / service worker kadang mengembalikan
//     base64Encoded=true atau error "No resource with given
//     identifier" kalau request sudah dibersihkan — saat itu entri
//     tetap disimpan, responseBody-nya "" dengan catatan di
//     status_text. Ini batasan CDP, bukan bug modul ini.
//
// STATUS VERIFIKASI (baca baik-baik):
//   File ini BERGANTUNG ke header Chromium (content/public/browser/
//   devtools_agent_host.h, content/browser/devtools/protocol/
//   network.h, base/json, base/values) yang HANYA ada di checkout
//   Chromium penuh — TIDAK ADA di overlay Kiwi (137 MB) dan TIDAK
//   ADA di VM ini. Jadi file ini BELUM terverifikasi compile di sini.
//   Yang sudah diverifikasi compile di VM: vibenet_types, scoring,
//   session, export (std-only) — lihat components/vibenet/README.md.
//   Verifikasi file ini = langkah pertama di mesin build (gn gen +
//   ninja komponen vibenet), SEBELUM klaim apa pun soal APK.

#ifndef COMPONENTS_VIBENET_VIBENET_NETWORK_OBSERVER_H_
#define COMPONENTS_VIBENET_VIBENET_NETWORK_OBSERVER_H_

#include <functional>
#include <memory>
#include <string>

#include "base/memory/weak_ptr.h"
#include "base/values.h"
#include "components/vibenet/vibenet_session.h"

// (Sengaja TIDAK include devtools_agent_host_client.h di sini:
//  observer adalah penerjemah event murni. Yang jadi
//  DevToolsAgentHostClient adalah VibeNetDevToolsAgent — dia yang
//  parse JSON CDP, lalu meneruskan event ke observer lewat
//  OnProtocolEvent(). Dengan begitu hasil perintah ber-id seperti
//  Network.getResponseBody tidak tersesat di observer.)

namespace vibenet {

// Observer CDP untuk satu tab. Hidup selama tab itu direkam;
// dimatikan saat tab ditutup atau recording dimatikan dari panel.
// Semua method jalan di UI thread (dipanggil agent).
class VibeNetNetworkObserver {
 public:
  // `session` dimiliki VibeNetDevToolsAgent — observer tidak
  // mengambil alih kepemilikan, hanya menulis ke sana.
  VibeNetNetworkObserver(VibeNetSession* session, int tab_id);
  ~VibeNetNetworkObserver() override;

  VibeNetNetworkObserver(const VibeNetNetworkObserver&) = delete;
  VibeNetNetworkObserver& operator=(const VibeNetNetworkObserver&) = delete;

  // Satu event CDP yang sudah di-parse agent: method mis.
  // "Network.requestWillBeSent", params = dict "params"-nya.
  // Event yang tidak dikenal diabaikan (dataReceived dsb. — body
  // diambil utuh lewat getResponseBody).
  void OnProtocolEvent(const std::string& method,
                       const base::Value::Dict& params);
  // Agent host (tab/renderer) mati — sesi tetap disimpan.
  void OnAgentHostClosed();

  // Dipanggil agent setelah Network.getResponseBody kembali.
  // `request_id` = CDP requestId, `body` sudah di-decode (kalau
  // base64Encoded, agent yang decode sebelum memanggil ini).
  void OnResponseBodyReceived(const std::string& request_id,
                              const std::string& body,
                              bool from_cache);

  // Agent memasang callback ini supaya observer bisa minta body
  // saat loadingFinished: callback(requestId) -> agent mengirim
  // Network.getResponseBody -> OnResponseBodyReceived().
  // Tanpa callback, entri tetap tercatat tapi responseBody kosong.
  using RequestBodyCallback = std::function<void(const std::string&)>;
  void SetRequestBodyCallback(RequestBodyCallback callback) {
    request_body_callback_ = std::move(callback);
  }

 private:
  // Satu event CDP (sudah di-parse dari JSON) -> aksi ke sesi.
  void OnRequestWillBeSent(const base::Value::Dict& params);
  void OnResponseReceived(const base::Value::Dict& params);
  void OnLoadingFinished(const base::Value::Dict& params);
  void OnLoadingFailed(const base::Value::Dict& params);
  void OnWebSocketCreated(const base::Value::Dict& params);
  void OnWebSocketFrame(const base::Value::Dict& params, bool outgoing);
  void OnWebSocketClosed(const base::Value::Dict& params);

  // Cari entri yang sedang berjalan berdasarkan CDP requestId.
  // Kalau tidak ada (mis. response datang tanpa requestWillBeSent
  // yang terekam — redirect dari cache), buat entri baru.
  VibeNetEntry* FindOrCreateByRequestId(const std::string& request_id,
                                        const std::string& url);

  VibeNetSession* session_;  // tidak dimiliki observer
  int tab_id_;
  RequestBodyCallback request_body_callback_;
  base::WeakPtrFactory<VibeNetNetworkObserver> weak_factory_{this};
};

}  // namespace vibenet

#endif  // COMPONENTS_VIBENET_VIBENET_NETWORK_OBSERVER_H_
