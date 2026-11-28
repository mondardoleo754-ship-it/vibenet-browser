// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// Scoring kepentingan — PORT 1:1 dari extension VibeNet v2.12.
// Sumber: reference/extension-v2.12/lib.js -> scoreImportance(entry).
//
// ATURAN: kalau mau ubah angka di sini, ubah JUGA di lib.js (atau
// sebaliknya). Skor native dan skor extension harus bisa dibandingkan
// 1:1 — capture lama vs capture baru, endpoint yang sama harus dapat
// skor yang sama. Setiap baris di bawah ada komentar yang nunjukin
// baris padanannya di lib.js.

#ifndef COMPONENTS_VIBENET_VIBENET_SCORING_H_
#define COMPONENTS_VIBENET_VIBENET_SCORING_H_

#include <string>

#include "components/vibenet/vibenet_types.h"

namespace vibenet {

// >= ini = "Penting" (lib.js: IMPORTANT_SCORE = 60).
inline constexpr int kImportantScore = 60;

// Hitung skor 0..100 untuk satu entri. Pure, tanpa I/O, tanpa Chromium.
int ScoreImportance(const VibeNetEntry& entry);

// Sama seperti lib.js isImportant(): score >= 60.
bool IsImportant(const VibeNetEntry& entry);

// Helper yang dipakai ScoreImportance — diekspos supaya bisa diuji
// satuan. Padanan lib.js: isAdDomain(), isStaticUrl().
bool IsAdDomain(const std::string& url);
bool IsStaticUrl(const std::string& url);
// Ambil hostname lowercase dari URL (tanpa port, tanpa path).
// Padanan lib.js: hostOf().
std::string HostOf(const std::string& url);

}  // namespace vibenet

#endif  // COMPONENTS_VIBENET_VIBENET_SCORING_H_
