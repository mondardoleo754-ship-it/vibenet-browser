// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// VibeNetBridge — jembatan Java <-> C++ (VibeNetDevToolsAgent).
//
// Java (panel) memanggil method di sini; method `native*` diteruskan
// lewat JNI ke agent C++ milik tab aktif. Header JNI
// (vibenet_jni.h) di-GENERATE saat build dari anotasi
// @CalledByNative di bawah — JANGAN tulis header JNI tangan.
//
// Wiring (TODO, di mesin build — lihat components/vibenet/README.md):
//   1. ChromeTabbedActivity / TabHelper membuat SATU agent C++ per
//      WebContents dan memanggil VibeNetBridge.create(nativePointer)
//      dengan pointer agent itu (disimpan sebagai long).
//   2. Saat tab ditutup / WebContents mati, panggil destroy() supaya
//      pointer tidak dipakai lagi (agent C++ sudah dihapus di sana).
//   3. Daftarkan file ini di chrome/android/BUILD.gn (target java).
//
// Threading: method native dipanggil dari UI thread Android.
// Agent C++ juga UI thread — jadi tidak ada hop thread di sini.

package org.chromium.chrome.browser.vibenet;

import org.chromium.base.annotations.CalledByNative;
import org.chromium.base.annotations.JNINamespace;
import org.chromium.base.annotations.NativeMethods;

@JNINamespace("vibenet")
public class VibeNetBridge {
    // Pointer ke VibeNetDevToolsAgent C++ (milik tab). 0 = belum ada
    // agent (tab belum direkam / sudah ditutup).
    private long mNativeVibeNetAgent;
    private boolean mRecording;

    public VibeNetBridge() {}

    // Dipanggil TabHelper saat agent C++ dibuat untuk tab ini.
    @CalledByNative
    public void setNativeAgent(long nativeAgent) {
        mNativeVibeNetAgent = nativeAgent;
    }

    @CalledByNative
    public void clearNativeAgent() {
        mNativeVibeNetAgent = 0;
        mRecording = false;
    }

    public boolean hasAgent() {
        return mNativeVibeNetAgent != 0;
    }

    public boolean isRecording() {
        return mRecording && hasAgent();
    }

    // --- Aksi panel (dipanggil VibeNetPanel) ---

    public boolean startRecording() {
        if (!hasAgent()) return false;
        mRecording = VibeNetBridgeJni.get().startRecording(mNativeVibeNetAgent);
        return mRecording;
    }

    public boolean stopRecording() {
        if (!hasAgent()) return false;
        mRecording = !VibeNetBridgeJni.get().stopRecording(mNativeVibeNetAgent);
        return !mRecording;
    }

    public void newSession(String startUrl) {
        if (!hasAgent()) return;
        VibeNetBridgeJni.get().newSession(mNativeVibeNetAgent, startUrl);
        mRecording = true;
    }

    // Export — kembalikan string JSON/HAR lengkap. Panel yang
    // menulisnya ke file (Downloads/VibeNet/) + share intent.
    // String bisa besar (500 KB body x banyak entri) — jangan
    // dipanggil di luar UI thread tanpa alasan.
    public String exportJson() {
        if (!hasAgent()) return "{}";
        return VibeNetBridgeJni.get().exportJson(mNativeVibeNetAgent);
    }

    public String exportHar() {
        if (!hasAgent()) return "{}";
        return VibeNetBridgeJni.get().exportHar(mNativeVibeNetAgent);
    }

    // --- Status (untuk panel, tanpa panggil native tiap detik) ---

    public int getEntryCount() {
        if (!hasAgent()) return 0;
        return VibeNetBridgeJni.get().getEntryCount(mNativeVibeNetAgent);
    }

    public int getImportantCount() {
        if (!hasAgent()) return 0;
        return VibeNetBridgeJni.get().getImportantCount(mNativeVibeNetAgent);
    }

    public String getSessionId() {
        if (!hasAgent()) return "-";
        return VibeNetBridgeJni.get().getSessionId(mNativeVibeNetAgent);
    }

    // Dipanggil C++ saat sesi berubah (mis. tab baru mewarisi sesi) —
    // panel refresh status. (v1: no-op, panel poll status tiap update.)
    @CalledByNative
    public void onSessionChanged(String sessionId) {}

    @NativeMethods
    interface Natives {
        boolean startRecording(long nativeVibeNetAgent);
        boolean stopRecording(long nativeVibeNetAgent);
        void newSession(long nativeVibeNetAgent, String startUrl);
        String exportJson(long nativeVibeNetAgent);
        String exportHar(long nativeVibeNetAgent);
        int getEntryCount(long nativeVibeNetAgent);
        int getImportantCount(long nativeVibeNetAgent);
        String getSessionId(long nativeVibeNetAgent);
    }
}
