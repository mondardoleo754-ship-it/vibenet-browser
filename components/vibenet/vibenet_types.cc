// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).

// Implementasi kecil vibenet_types.h — hanya std, tanpa Chromium.

#include "components/vibenet/vibenet_types.h"

namespace vibenet {

std::string TransportToString(Transport t) {
  switch (t) {
    case Transport::kFetch:
      return "FETCH";
    case Transport::kXhr:
      return "XHR";
    case Transport::kWebSocket:
      return "WS";
    case Transport::kBeacon:
      return "BEACON";
    case Transport::kWebRequest:
      return "WEBREQ";
    case Transport::kNavigation:
      return "NAV";
    case Transport::kSnapshot:
      return "SNAPSHOT";
    case Transport::kOther:
      return "OTHER";
  }
  return "OTHER";
}

Transport TransportFromString(const std::string& s) {
  if (s == "FETCH")
    return Transport::kFetch;
  if (s == "XHR")
    return Transport::kXhr;
  if (s == "WS")
    return Transport::kWebSocket;
  if (s == "BEACON")
    return Transport::kBeacon;
  if (s == "WEBREQ")
    return Transport::kWebRequest;
  if (s == "NAV")
    return Transport::kNavigation;
  if (s == "SNAPSHOT")
    return Transport::kSnapshot;
  return Transport::kOther;
}

std::string TruncateBody(const std::string& body, size_t limit) {
  if (body.size() <= limit)
    return body;
  // Marker SAMA seperti lib.js truncateBody():
  //   "... [TRUNCATED BY VIBENET: Total N chars]"
  return body.substr(0, limit) + "\n... [TRUNCATED BY VIBENET: Total " +
         std::to_string(body.size()) + " chars]";
}

}  // namespace vibenet
