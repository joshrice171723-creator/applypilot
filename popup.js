// ApplyPilot side panel

const $ = (id) => document.getElementById(id);
const API = 'http://127.0.0.1:8787/api/organization/';
async function loadParticipantDocuments(sessionToken) {
  try {
    const railsResponse = await fetch('http://127.0.0.1:3000/api/organization/participant/documents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionToken }) });
    const railsDocuments = await railsResponse.json();
    if (railsResponse.ok) {
      if (!Array.isArray(railsDocuments)) { const error = new Error('Next Step returned an invalid document catalog.'); error.status = railsResponse.status; throw error; }
      return railsDocuments;
    }
    if (railsResponse.status !== 404) { const error = new Error(railsDocuments.error || 'Could not load Next Step resumes.'); error.status = railsResponse.status; throw error; }
  } catch (error) { if (error?.status) throw error; /* local bridge fallback below */ }
  const response = await fetch(`${API}participant/documents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionToken }) });
  const documents = await response.json();
  if (!response.ok) throw new Error(documents.error || 'Could not load Next Step resumes.');
  return Array.isArray(documents) ? documents : documents.documents || [];
}

$('refreshBtn').addEventListener('click', async () => {
  $('refreshBtn').disabled = true;
  $('refreshBtn').textContent = '↻ Loading…';
  $('status').textContent = 'Refreshing ApplyPilot…';
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: 'APPLYPILOT_RESCAN' }, () => void chrome.runtime.lastError);
    await render();
    $('status').textContent = 'ApplyPilot refreshed.';
  } catch (error) {
    $('status').textContent = error.message;
  } finally {
    $('refreshBtn').disabled = false;
    $('refreshBtn').textContent = '↻ Refresh';
  }
});

$('devUser').addEventListener('change', () => {
  const [email, password] = $('devUser').value.split('|');
  if (email) { $('loginEmail').value = email; $('loginPassword').value = password; }
});

async function render() {
  const { settings = {} } = await chrome.storage.local.get(['settings']);
  const enabled = settings.enabled !== false;
  $('state').textContent = enabled ? 'ApplyPilot is active' : 'ApplyPilot is off';
  $('hint').textContent = enabled ? 'Checking this application page…' : 'Click the ApplyPilot toolbar icon to turn it back on.';
  const { lighthouseSession } = await chrome.storage.local.get(['lighthouseSession']);
  const signedIn = !!lighthouseSession?.token;
  await renderResumes(lighthouseSession);
  $('devUser').style.display = signedIn ? 'none' : 'block';
  $('loginEmail').style.display = signedIn ? 'none' : 'block';
  $('loginPassword').style.display = signedIn ? 'none' : 'block';
  $('loginBtn').style.display = signedIn ? 'none' : 'block';
  $('signedInPanel').style.display = signedIn ? 'block' : 'none';
  $('linkState').textContent = lighthouseSession?.organizationName
    ? `Signed in to ${lighthouseSession.organizationName}`
    : 'Log in to use your Next Step profile and application tracker.';
  $('accountBtn').style.display = lighthouseSession?.token ? 'block' : 'none';
  if (!enabled) return;
  {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      $('hint').textContent = 'ApplyPilot is enabled, but there is no active page.';
      return;
    }
    chrome.tabs.sendMessage(tab.id, { type: 'APPLYPILOT_PAGE_STATE' }, (state) => {
      if (chrome.runtime.lastError || !state?.ok) {
        $('hint').textContent = 'ApplyPilot is enabled, but this page needs a refresh.';
      } else if (state.panel) {
        $('hint').textContent = `Panel active on this page · ${state.count} matching field${state.count === 1 ? '' : 's'}.`;
      } else if (state.count > 0) {
        $('hint').textContent = 'ApplyPilot found fields, but its panel is still loading. Try the page refresh if it does not appear.';
      } else {
        $('hint').textContent = 'No supported application fields found on this page yet.';
      }
    });
  }
}

async function renderResumes(session) {
  const select = $('resumeSelect');
  const state = $('resumeState');
  select.replaceChildren();
  if (!session?.token) {
    select.disabled = true;
    select.append(new Option('Sign in to load resumes…', ''));
    state.textContent = 'Sign in to Next Step to choose an uploaded resume.';
    return;
  }
  try {
    const documents = await loadParticipantDocuments(session.token);
    const resumes = documents.filter((doc) => doc.documentType === 'resume');
    const { selectedResumeId } = await chrome.storage.local.get(['selectedResumeId']);
    select.append(new Option(resumes.length ? 'Choose a Next Step resume…' : 'No uploaded resumes found', ''));
    for (const doc of resumes) select.append(new Option(doc.fileName, doc.id));
    const validSelection = resumes.some((doc) => doc.id === selectedResumeId);
    select.value = validSelection ? selectedResumeId : '';
    if (!validSelection && selectedResumeId) await chrome.storage.local.set({ selectedResumeId: '' });
    select.disabled = !resumes.length;
    state.textContent = resumes.length ? (select.value ? 'This resume will be attached when the page has a resume upload field.' : 'Choose the resume to use for this application.') : 'Upload a PDF, DOC, or DOCX resume in your Next Step account first.';
  } catch (error) {
    select.disabled = true;
    select.append(new Option('Could not load Next Step resumes', ''));
    state.textContent = error.message;
  }
}

$('resumeSelect').addEventListener('change', async () => {
  await chrome.storage.local.set({ selectedResumeId: $('resumeSelect').value || '' });
  $('resumeState').textContent = $('resumeSelect').value ? 'Resume selected for page uploads and approved AI context.' : 'Choose the resume to use for this application.';
});

$('loginBtn').addEventListener('click', async () => {
  const email = $('loginEmail').value.trim();
  const password = $('loginPassword').value;
  if (!email || !password) { $('status').textContent = 'Enter your Next Step email and password.'; return; }
  $('loginBtn').disabled = true;
  try {
    const response = await fetch(`${API}participant/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Next Step login failed.');
    await chrome.storage.local.set({ lighthouseSession: { token: result.token, participantId: result.participant.id, organizationId: result.organization.id, organizationName: result.organization.name, email: result.participant.email, signedInAt: new Date().toISOString() } });
    $('loginPassword').value = '';
    $('status').textContent = 'Signed in to Next Step.';
    await render();
  } catch (error) { $('status').textContent = error.message; }
  finally { $('loginBtn').disabled = false; }
});

$('accountBtn').addEventListener('click', async () => {
  const { lighthouseSession } = await chrome.storage.local.get(['lighthouseSession']);
  const url = lighthouseSession?.token
    ? `http://127.0.0.1:8787/lighthouse.html?session=${encodeURIComponent(lighthouseSession.token)}`
    : 'http://127.0.0.1:8787/lighthouse.html';
  await chrome.tabs.create({ url });
});

$('logoutBtn').addEventListener('click', async () => {
  await chrome.storage.local.remove(['lighthouseSession', 'selectedResumeId']);
  $('status').textContent = 'Logged out of Next Step.';
  await render();
});

chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes.settings) render();
});

render();
