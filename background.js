// ApplyPilot — service worker
// Handles "fill + log" requests from the content script badge and keeps
// the tracker tidy (dedupe by URL+company).

importScripts('default_profile.js');

chrome.runtime.onInstalled.addListener(async () => {
  const { profile } = await chrome.storage.local.get(['profile']);
  // Seed on fresh install AND when an older install left an empty profile.
  if (!profile || !Object.keys(profile).length) {
    // Seed storage with the built-in default profile so ApplyPilot has real
    // data immediately. Saved edits always win afterwards.
    await chrome.storage.local.set({
      profile: self.APPLYPILOT_DEFAULT_PROFILE || {},
      settings: { hideBadge: false, enabled: true },
      applications: []
    });
  }
  const { settings = {} } = await chrome.storage.local.get(['settings']);
  await chrome.storage.local.set({ settings: { ...settings, enabled: true, hideBadge: false } });
});

// The toolbar icon only shows or hides the dark in-page ApplyPilot panel.
// It never opens a Chrome popup or side panel.
chrome.action.onClicked.addListener(async () => {
  const { settings = {} } = await chrome.storage.local.get(['settings']);
  const collapsed = !settings.panelCollapsed;
  await chrome.storage.local.set({ settings: { ...settings, enabled: true, hideBadge: false, panelCollapsed: collapsed } });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: 'APPLYPILOT_SET_COLLAPSED', collapsed }, () => void chrome.runtime.lastError);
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

async function fetchSelectedResumeFromRails(sessionToken, documentId) {
  const accessResponse = await fetch('http://127.0.0.1:3000/api/organization/participant/documents/access', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionToken, documentId }) });
  const access = await accessResponse.json();
  if (!accessResponse.ok) { const error = new Error(access.error || 'Could not authorize the selected Next Step resume.'); error.status = accessResponse.status; throw error; }
  const downloadResponse = await fetch('http://127.0.0.1:3000/api/organization/participant/documents/download', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionToken, capability: access.capability }) });
  if (!downloadResponse.ok) { const failure = await downloadResponse.json(); const error = new Error(failure.error || 'Could not download the selected Next Step resume.'); error.status = downloadResponse.status; throw error; }
  const bytes = new Uint8Array(await downloadResponse.arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { ...access.document, dataBase64: btoa(binary) };
}

async function fetchSelectedResume(sessionToken, documentId) {
  try {
    return await fetchSelectedResumeFromRails(sessionToken, documentId);
  } catch (railsError) {
    // Only use the compatibility bridge when Rails is unavailable or has not
    // shipped the short-lived capability. Never hide an expired session or denied scope
    // behind a second document authority.
    if (railsError.status && railsError.status !== 404) throw railsError;
    const response = await fetch('http://127.0.0.1:8787/api/organization/participant/documents/get', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionToken, documentId }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || railsError.message || 'Could not load the selected Next Step resume.');
    return result;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'APPLYPILOT_GET_SELECTED_RESUME' || msg?.type === 'APPLYPILOT_GET_AI_RESUME_CONTEXT') {
    (async () => {
      try {
        const { lighthouseSession, selectedResumeId } = await chrome.storage.local.get(['lighthouseSession', 'selectedResumeId']);
        if (!lighthouseSession?.token || !selectedResumeId) return sendResponse({ ok: true, resume: null });
        const result = await fetchSelectedResume(lighthouseSession.token, selectedResumeId);
        sendResponse({ ok: true, resume: result });
      } catch (error) { sendResponse({ ok: false, error: String(error.message || error) }); }
    })();
    return true;
  }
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

  if (msg?.type === 'APPLYPILOT_RECORD_LOCAL_REVIEW') {
    (async () => {
      const pageUrl = String(sender.url || sender.tab?.url || '');
      let parsed;
      try { parsed = new URL(pageUrl); } catch { return sendResponse({ ok: false, error: 'Review checkpoint requires a valid page.' }); }
      if (!/^(127\.0\.0\.1|localhost)$/.test(parsed.hostname) || parsed.port !== '38742') {
        return sendResponse({ ok: false, error: 'Review checkpoint is limited to the local synthetic ATS.' });
      }
      const opportunityId = parsed.searchParams.get('opportunityId');
      if (!opportunityId || !/^[A-Za-z0-9_-]{1,120}$/.test(opportunityId)) {
        return sendResponse({ ok: false, error: 'Synthetic opportunity identity is missing.' });
      }
      try {
        const { lighthouseSession } = await chrome.storage.local.get(['lighthouseSession']);
        if (!lighthouseSession?.token) return sendResponse({ ok: false, error: 'Sign in to Next Step before saving review progress.' });
        const response = await fetch('http://127.0.0.1:3000/api/organization/participant/jobs/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionToken: lighthouseSession.token, jobId: opportunityId }) });
        const result = await response.json();
        if (!response.ok) return sendResponse({ ok: false, error: result.error || 'Could not save review progress.' });
        sendResponse({ ok: true, job: result.job });
      } catch (error) { sendResponse({ ok: false, error: String(error.message || error) }); }
    })();
    return true;
  }

  if (msg?.type === 'APPLYPILOT_GET_LOCAL_REVIEW_STATE') {
    (async () => {
      const pageUrl = String(sender.url || sender.tab?.url || '');
      let parsed;
      try { parsed = new URL(pageUrl); } catch { return sendResponse({ ok: false, error: 'Checkpoint recovery requires a valid page.' }); }
      if (!/^(127\.0\.0\.1|localhost)$/.test(parsed.hostname) || parsed.port !== '38742') {
        return sendResponse({ ok: false, error: 'Checkpoint recovery is limited to the local synthetic ATS.' });
      }
      const opportunityId = parsed.searchParams.get('opportunityId');
      if (!opportunityId || !/^[A-Za-z0-9_-]{1,120}$/.test(opportunityId)) {
        return sendResponse({ ok: false, error: 'Synthetic opportunity identity is missing.' });
      }
      try {
        const { lighthouseSession } = await chrome.storage.local.get(['lighthouseSession']);
        if (!lighthouseSession?.token) return sendResponse({ ok: false, error: 'Sign in to Next Step to recover review progress.' });
        const response = await fetch('http://127.0.0.1:3000/api/organization/participant/jobs/review-state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionToken: lighthouseSession.token, jobId: opportunityId }) });
        const result = await response.json();
        if (!response.ok) return sendResponse({ ok: false, error: result.error || 'Could not recover review progress.' });
        sendResponse({ ok: true, job: result.job });
      } catch (error) { sendResponse({ ok: false, error: String(error.message || error) }); }
    })();
    return true;
  }

  if (msg?.type === 'APPLYPILOT_RECORD_SYNTHETIC_ACCOUNT') {
    (async () => {
      const pageUrl = String(sender.url || sender.tab?.url || '');
      let parsed;
      try { parsed = new URL(pageUrl); } catch { return sendResponse({ ok: false, error: 'Account checkpoint requires a valid page.' }); }
      if (!/^(127\.0\.0\.1|localhost)$/.test(parsed.hostname) || parsed.port !== '38742' || !/^\/account\//.test(parsed.pathname)) {
        return sendResponse({ ok: false, error: 'Account checkpoints are limited to the local synthetic ATS.' });
      }
      const siteKey = `${parsed.hostname}:${parsed.port}${parsed.pathname}`;
      const status = msg.status === 'created' ? 'created' : 'failed';
      try {
        const { lighthouseSession } = await chrome.storage.local.get(['lighthouseSession']);
        if (!lighthouseSession?.token) return sendResponse({ ok: false, error: 'Sign in to Next Step before saving account progress.' });
        const response = await fetch('http://127.0.0.1:3000/api/organization/participant/application-accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionToken: lighthouseSession.token, siteKey, status }) });
        const result = await response.json();
        if (!response.ok) return sendResponse({ ok: false, error: result.error || 'Could not save account progress.' });
        sendResponse({ ok: true, account: result.account });
      } catch (error) { sendResponse({ ok: false, error: String(error.message || error) }); }
    })();
    return true;
  }
});
