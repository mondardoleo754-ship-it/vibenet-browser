// VibeNet AI v2 — popup
// v2: tampilkan info sesi aktif (shortId + hop) + tombol Sesi Baru.

function getActiveTabId(cb) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    cb(tabs && tabs[0] ? tabs[0].id : null);
  });
}

function refreshSessionInfo() {
  getActiveTabId((tabId) => {
    if (tabId == null) return;
    chrome.runtime.sendMessage({ action: "GET_SESSION_INFO", tabId }, (res) => {
      if (!res || !res.ok) return;
      document.getElementById("sessionIdText").textContent = res.shortId || "-";
      document.getElementById("sessionHopsText").textContent = String(res.hopCount || 0);
      document.getElementById("sessionBgText").textContent = String(res.bgEventCount || 0);
    });
  });
}

document.getElementById("togglePanelBtn").addEventListener("click", () => {
  chrome.runtime.sendMessage({ action: "TOGGLE_PANEL_FROM_POPUP" }, () => {
    window.close();
  });
});

document.getElementById("newSessionBtn").addEventListener("click", () => {
  getActiveTabId((tabId) => {
    chrome.runtime.sendMessage({ action: "NEW_SESSION", tabId }, () => {
      const btn = document.getElementById("newSessionBtn");
      btn.textContent = "✅ Sesi Baru Dimulai!";
      setTimeout(() => {
        btn.textContent = "🆕 Sesi Baru (reset rantai capture)";
        refreshSessionInfo();
      }, 1200);
    });
  });
});

document.getElementById("clearStorageBtn").addEventListener("click", () => {
  chrome.storage.local.remove(["vibenet_PersistedLogs"], () => {
    const btn = document.getElementById("clearStorageBtn");
    btn.textContent = "✅ Log Berhasil Dibersihkan!";
    setTimeout(() => {
      btn.textContent = "🗑 Bersihkan Log Tersimpan";
    }, 1500);
  });
});

refreshSessionInfo();
