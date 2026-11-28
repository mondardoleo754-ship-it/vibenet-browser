// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// Unit test export — format JSON v2 + HAR 1.2.

#include "components/vibenet/vibenet_export.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace vibenet {
namespace {

constexpr int64_t kT = 1700000000000;

VibeNetSession MakeSession() {
  VibeNetSession s("sess_test", kT, "https://example.com/start");
  VibeNetEntry e;
  e.url = "https://m2l-api.siendu.com/api/v1/views/track";
  e.method = "PUT";
  e.status = 200;
  e.transport = Transport::kFetch;
  e.timestamp_ms = kT + 100;
  e.request_body = R"({"token":"abc"})";
  e.response_body = R"({"ok":true})";
  e.content_type = "application/json";
  s.AddEntry(e);
  VibeNetHop hop;
  hop.url = "https://example.com/start";
  hop.transition_type = "link";
  hop.timestamp_ms = kT;
  s.AddHop(hop);
  return s;
}

TEST(VibeNetExportTest, JsonEscapeHandlesQuotes) {
  EXPECT_EQ(JsonEscape("a\"b\\c\nd"), "\"a\\\"b\\\\c\\nd\"");
}

TEST(VibeNetExportTest, Iso8601UtcFormat) {
  // 1700000000000 ms = 2023-11-14T22:13:20.000Z
  EXPECT_EQ(Iso8601Utc(kT), "2023-11-14T22:13:20.000Z");
}

TEST(VibeNetExportTest, JsonV2Shape) {
  VibeNetSession s = MakeSession();
  const std::string json = ExportSessionJson(s, kT + 1000);
  EXPECT_NE(json.find("\"version\":2"), std::string::npos);
  EXPECT_NE(json.find("sess_test"), std::string::npos);
  EXPECT_NE(json.find("views/track"), std::string::npos);
  EXPECT_NE(json.find("\"isImportant\":true"), std::string::npos);
  EXPECT_NE(json.find("\"hops\""), std::string::npos);
}

TEST(VibeNetExportTest, HarShape) {
  VibeNetSession s = MakeSession();
  const std::string har = ExportSessionHar(s);
  EXPECT_NE(har.find("\"version\":\"1.2\""), std::string::npos);
  EXPECT_NE(har.find("\"creator\":{\"name\":\"VibeNet\""), std::string::npos);
  EXPECT_NE(har.find("\"method\":\"PUT\""), std::string::npos);
  EXPECT_NE(har.find("\"status\":200"), std::string::npos);
}

TEST(VibeNetExportTest, DedupeForExportKeepsOne) {
  VibeNetEntry webreq;
  webreq.id = "wr_1";
  webreq.url = "https://example.com/api/x";
  webreq.method = "POST";
  webreq.timestamp_ms = kT;
  webreq.transport = Transport::kWebRequest;
  VibeNetEntry fetch = webreq;
  fetch.id = "f_1";
  fetch.timestamp_ms = kT + 200;
  fetch.transport = Transport::kFetch;
  fetch.response_body = "{}";
  const std::vector<VibeNetEntry> in = {webreq, fetch};
  const std::vector<VibeNetEntry> out = DedupeEntriesForExport(in);
  ASSERT_EQ(out.size(), 1u);
  EXPECT_EQ(out[0].id, "wr_1");
}

}  // namespace
}  // namespace vibenet
