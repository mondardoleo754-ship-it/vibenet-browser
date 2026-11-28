// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// Unit test sesi — dedup dua arah (port v2.12) + ring buffer.

#include "components/vibenet/vibenet_session.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace vibenet {
namespace {

constexpr int64_t kT = 1700000000000;

VibeNetEntry WebreqTrack() {
  VibeNetEntry e;
  e.id = "wr_1";
  e.url = "https://m2l-api.siendu.com/api/v1/views/track";
  e.method = "PUT";
  e.status = 200;
  e.transport = Transport::kWebRequest;
  e.timestamp_ms = kT;
  e.request_body = R"({"step":1})";
  return e;
}

VibeNetEntry FetchTrack() {
  VibeNetEntry e;
  e.id = "f_1";
  e.url = "https://m2l-api.siendu.com/api/v1/views/track";
  e.method = "PUT";
  e.status = 200;
  e.transport = Transport::kFetch;
  e.timestamp_ms = kT + 400;
  e.request_body = R"({"step":1})";
  e.response_body = R"({"ok":true})";
  e.content_type = "application/json";
  return e;
}

TEST(VibeNetSessionTest, WebreqFirstThenFetchMergesToOne) {
  VibeNetSession s("sess_test", kT, "https://example.com");
  EXPECT_TRUE(s.AddEntry(WebreqTrack()));
  EXPECT_FALSE(s.AddEntry(FetchTrack()));  // digabung, bukan baris baru
  ASSERT_EQ(s.entry_count(), 1u);
  const VibeNetEntry& merged = s.entries()[0];
  EXPECT_EQ(merged.id, "wr_1");  // id WEBREQ dipertahankan
  EXPECT_EQ(merged.transport, Transport::kFetch);
  EXPECT_EQ(merged.response_body, R"({"ok":true})");
  EXPECT_TRUE(merged.merged_from_webreq);
}

TEST(VibeNetSessionTest, FetchFirstThenWebreqMergesToOne) {
  VibeNetSession s("sess_test", kT, "https://example.com");
  EXPECT_TRUE(s.AddEntry(FetchTrack()));
  EXPECT_FALSE(s.AddEntry(WebreqTrack()));
  ASSERT_EQ(s.entry_count(), 1u);
  EXPECT_EQ(s.entries()[0].response_body, R"({"ok":true})");
}

TEST(VibeNetSessionTest, DistinctRequestsPreserved) {
  VibeNetSession s("sess_test", kT, "https://example.com");
  EXPECT_TRUE(s.AddEntry(WebreqTrack()));
  VibeNetEntry other = FetchTrack();
  other.id = "f_2";
  other.url = "https://m2l-api.siendu.com/api/v1/views/finalize";
  other.timestamp_ms = kT + 1000;
  EXPECT_TRUE(s.AddEntry(other));
  EXPECT_EQ(s.entry_count(), 2u);
}

TEST(VibeNetSessionTest, OutsideMergeWindowNotMerged) {
  VibeNetSession s("sess_test", kT, "https://example.com");
  EXPECT_TRUE(s.AddEntry(WebreqTrack()));
  VibeNetEntry late = FetchTrack();
  late.timestamp_ms = kT + 20000;  // > 15 dtk
  EXPECT_TRUE(s.AddEntry(late));
  EXPECT_EQ(s.entry_count(), 2u);
}

TEST(VibeNetSessionTest, HopNotDuplicatedWithinTwoSeconds) {
  VibeNetSession s("sess_test", kT, "https://example.com");
  VibeNetHop hop;
  hop.url = "https://example.com/a";
  hop.timestamp_ms = kT;
  s.AddHop(hop);
  hop.timestamp_ms = kT + 1000;
  s.AddHop(hop);
  EXPECT_EQ(s.hops().size(), 1u);
}

TEST(VibeNetSessionTest, NewSessionIdFormat) {
  const std::string id = VibeNetSession::NewSessionId(kT);
  EXPECT_TRUE(id.rfind("sess_", 0) == 0);
}

}  // namespace
}  // namespace vibenet
