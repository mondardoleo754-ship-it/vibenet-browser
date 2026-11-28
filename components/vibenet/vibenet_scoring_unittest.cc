// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// Unit test scoring — port kasus dari extension v2.12 (lib.js).
// Dijalankan di host build: vibenet_unittests (lihat BUILD.gn).
// Nilai yang diharapkan dihitung tangan dari lib.js scoreImportance()
// — kalau lib.js berubah, ubah JUGA angka di sini (dan sebaliknya).

#include "components/vibenet/vibenet_scoring.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace vibenet {
namespace {

VibeNetEntry TrackEntry() {
  VibeNetEntry e;
  e.url = "https://m2l-api.siendu.com/api/v1/views/track";
  e.method = "PUT";
  e.status = 200;
  e.transport = Transport::kFetch;
  e.content_type = "application/json";
  e.request_headers = {{"Authorization", "Bearer x"},
                       {"Content-Type", "application/json"}};
  e.request_body = R"({"token":"abc","csrf_token":"def","imps":[1]})";
  e.response_body = R"({"ok":true})";
  return e;
}

TEST(VibeNetScoringTest, TrackPutScores100) {
  // json +30, /api/ (+20, sekali — bukan per pola), PUT +15,
  // header auth +20, token di body +15 = 100 (clamp).
  EXPECT_EQ(ScoreImportance(TrackEntry()), 100);
  EXPECT_TRUE(IsImportant(TrackEntry()));
}

TEST(VibeNetScoringTest, StaticImageScoresZero) {
  VibeNetEntry e;
  e.url = "https://example.com/logo.png";
  e.method = "GET";
  e.status = 200;
  e.content_type = "image/png";
  EXPECT_EQ(ScoreImportance(e), 0);
}

TEST(VibeNetScoringTest, AdDomainPenalized) {
  VibeNetEntry e;
  e.url = "https://www.doubleclick.net/api/track";
  e.method = "GET";
  e.status = 200;
  e.content_type = "application/json";
  // json +30, /api/ +20, ad -40 = 10.
  EXPECT_EQ(ScoreImportance(e), 10);
  EXPECT_FALSE(IsImportant(e));
}

TEST(VibeNetScoringTest, RedirectAndError) {
  VibeNetEntry e;
  e.url = "https://example.com/go";
  e.method = "GET";
  e.status = 302;
  e.kind = "REDIRECT";
  // 3xx +15, kind REDIRECT +15 = 30.
  EXPECT_EQ(ScoreImportance(e), 30);
}

TEST(VibeNetScoringTest, EmptyUrlScoresZero) {
  VibeNetEntry e;
  EXPECT_EQ(ScoreImportance(e), 0);
}

TEST(VibeNetScoringTest, HostOfStripsPortAndPath) {
  EXPECT_EQ(HostOf("https://sub.example.com:8443/a/b?x=1"),
            "sub.example.com");
  EXPECT_EQ(HostOf("bukan-url"), "");
}

}  // namespace
}  // namespace vibenet
