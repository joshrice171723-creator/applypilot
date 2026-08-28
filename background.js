// ApplyPilot — service worker
// Handles "fill + log" requests from the content script badge and keeps
// the tracker tidy (dedupe by URL+company).

importScripts('default_profile.js');

chrome.runtime.onInstalled.addListener(async () => {
  const { profile } = await chrome.storage.local.get(['profile']);
  // Seed on fresh install AND when an older install left an empty profile.
  if (!profile || !Object.keys(profile).length) {
    // Seed storage with the built-in default profile so the popup shows real
    // data immediately. Saved edits always win afterwards.
    await chrome.storage.local.set({
      profile: self.APPLYPILOT_DEFAULT_PROFILE || {},
      settings: { hideBadge: false, paused: false },
      applications: []
    });
  }
});

async function logApplication(info) {
  if (!info || !info.url) return;
  const { applications = [] } = await chrome.storage.local.get(['applications']);
  const key = info.applicationId || `${info.company}|${info.role}|${info.url}`;
  const exists = applications.find((a) => (a.applicationId || `${a.company}|${a.role}|${a.url}`) === key);
  const now = new Date().toISOString();
  if (exists) {
    exists.count = (exists.count || 1) + 1;
    exists.lastFilledAt = now;
  } else {
    applications.unshift({
      company: info.company || 'Unknown',
      role: info.role || 'Unknown role',
      url: info.url,
      applicationId: info.applicationId || '',
      firstSeenAt: now,
      lastFilledAt: now,
      count: 1
    });
  }
  // keep newest first, cap at 500 rows so storage never bloats
  applications.sort((a, b) => (b.lastFilledAt || '').localeCompare(a.lastFilledAt || ''));
  await chrome.storage.local.set({ applications: applications.slice(0, 500) });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'APPLYPILOT_FILL_AND_LOG') {
    (async () => {
      const tabId = sender.tab?.id;
      if (!tabId) return sendResponse({ ok: false, error: 'no tab' });
      chrome.tabs.sendMessage(tabId, { type: 'APPLYPILOT_FILL' }, async (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          return sendResponse({ ok: false, error: chrome.runtime.lastError?.message || 'fill failed' });
        }
        try { await logApplication(res.info); } catch (e) { /* non-fatal */ }
        sendResponse(res);
      });
    })();
    return true; // async response
  }

  if (msg?.type === 'APPLYPILOT_LOG_MANUAL') {
    (async () => {
      try {
        await logApplication(msg.info);
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true;
  }
});
