// Copyright 2026 VibeNet Browser contributors.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file (sama seperti Chromium / Kiwi).
//
// VibeNetPanel — panel kontrol recording (pengganti panel ngambang
// extension VibeNet di Kiwi).
//
// v1: Dialog sederhana (bukan panel ngambang drag seperti extension
// v2.9-v2.11 — panel ngambang penuh adalah v1.1). Isinya:
//   - Status: sesi (short id), Merekam/Berhenti, Entri / Penting
//   - Textbox "Buka link" -> buka tab baru + sesi baru (port v2.10)
//   - Tombol: Rekam/Jeda, Sesi Baru, Export JSON, Export HAR, Hapus
//   - Export menulis file ke Downloads/VibeNet/ lalu share intent.
//
// Wiring (TODO, di mesin build): panggil dari menu ChromeTabbedActivity
// (tambah satu item menu "VibeNet" yang memanggil
// new VibeNetPanel(activity, bridge).show()). File ini hanya pakai
// Android SDK + VibeNetBridge — tidak ada dependensi ke kelas Chrome
// lain, supaya gampang dites dan gampang dipindah.
//
// Privasi: panel TIDAK mengirim apa pun ke mana pun. Export hanya
// lewat file lokal + share intent yang dipilih user — sama seperti
// extension (tombol Export -> download file).

package org.chromium.chrome.browser.vibenet;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Environment;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

public class VibeNetPanel {
    private final Activity mActivity;
    private final VibeNetBridge mBridge;
    private TextView mStatusView;

    public VibeNetPanel(Activity activity, VibeNetBridge bridge) {
        mActivity = activity;
        mBridge = bridge;
    }

    public void show() {
        LinearLayout layout = new LinearLayout(mActivity);
        layout.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * mActivity.getResources().getDisplayMetrics().density);
        layout.setPadding(pad, pad, pad, pad);

        mStatusView = new TextView(mActivity);
        layout.addView(mStatusView);

        // Textbox "Buka link" (port v2.10 extension).
        final EditText urlBox = new EditText(mActivity);
        urlBox.setHint("Tempel link (mis. move2link.co/8ca083f)");
        layout.addView(urlBox);

        Button openBtn = new Button(mActivity);
        openBtn.setText("Buka & Rekam (tab baru)");
        openBtn.setOnClickListener(v -> {
            String url = urlBox.getText().toString().trim();
            if (url.isEmpty()) {
                toast("Tempel link dulu");
                return;
            }
            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                url = "https://" + url;
            }
            // Sesi baru untuk tab baru — bridge di tab baru dibuat
            // TabHelper saat tab itu mulai direkam (lihat README).
            mBridge.newSession(url);
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            mActivity.startActivity(intent);
            refreshStatus();
        });
        layout.addView(openBtn);

        addButton(layout, "Rekam / Jeda", v -> {
            if (mBridge.isRecording()) mBridge.stopRecording();
            else mBridge.startRecording();
            refreshStatus();
        });
        addButton(layout, "Sesi Baru", v -> {
            mBridge.newSession("");
            refreshStatus();
            toast("Sesi baru dimulai");
        });
        addButton(layout, "Export JSON (v2)", v -> exportFile("json", mBridge.exportJson()));
        addButton(layout, "Export HAR (1.2)", v -> exportFile("har", mBridge.exportHar()));

        refreshStatus();
        new AlertDialog.Builder(mActivity)
                .setTitle("VibeNet — Native Scrape")
                .setView(layout)
                .setPositiveButton("Tutup", null)
                .show();
    }

    private void addButton(LinearLayout layout, String text, View.OnClickListener l) {
        Button b = new Button(mActivity);
        b.setText(text);
        b.setOnClickListener(l);
        layout.addView(b);
    }

    private void refreshStatus() {
        if (mStatusView == null) return;
        String state = mBridge.isRecording() ? "Merekam" : "Berhenti";
        mStatusView.setText("Sesi: " + mBridge.getSessionId()
                + "\nStatus: " + state
                + "\nEntri: " + mBridge.getEntryCount()
                + "  Penting: " + mBridge.getImportantCount());
    }

    private void exportFile(String ext, String content) {
        try {
            File dir = new File(
                    Environment.getExternalStoragePublicDirectory(
                            Environment.DIRECTORY_DOWNLOADS), "VibeNet");
            if (!dir.exists()) dir.mkdirs();
            String name = "vibenet-" + System.currentTimeMillis() + "." + ext;
            File file = new File(dir, name);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(content.getBytes(StandardCharsets.UTF_8));
            }
            toast("Disimpan: Downloads/VibeNet/" + name);
            Intent share = new Intent(Intent.ACTION_SEND);
            share.setType("application/json");
            share.putExtra(Intent.EXTRA_STREAM, Uri.fromFile(file));
            mActivity.startActivity(
                    Intent.createChooser(share, "Bagikan export VibeNet"));
        } catch (Exception e) {
            toast("Gagal export: " + e.getMessage());
        }
    }

    private void toast(String msg) {
        Toast.makeText(mActivity, msg, Toast.LENGTH_SHORT).show();
    }
}
