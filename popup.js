// ApplyPilot — comparison switch popup

const $ = (id) => document.getElementById(id);

async function render() {
  const { settings = {} } = await chrome.storage.local.get(['settings']);
  const paused = !!settings.paused;
  $('state').textContent = paused ? 'Simplify mode is active' : 'ApplyPilot is active';
  $('hint').textContent = paused
    ? 'ApplyPilot is hidden on job pages so you can test Simplify.'
    : 'Checking this application page…';
  $('switchBtn').textContent = paused ? 'Switch back to ApplyPilot' : 'Switch to Simplify';
  $('switchBtn').classList.toggle('resume', paused);
  const { lighthouseSession } = await chrome.storage.local.get(['lighthouseSession']);
  $('linkState').textContent = lighthouseSession?.organizationName
    ? `Signed in to ${lighthouseSession.organizationName}`
    : 'Log in to use your Lighthouse profile and application tracker.';
  if (!paused) {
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

$('loginBtn').addEventListener('click', async () => {
  const email = $('loginEmail').value.trim();
  const password = $('loginPassword').value;
  if (!email || !password) { $('status').textContent = 'Enter your Lighthouse email and password.'; return; }
  $('loginBtn').disabled = true;
  try {
    const response = await fetch('http://127.0.0.1:8787/api/organization/participant/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Lighthouse login failed.');
    await chrome.storage.local.set({ lighthouseSession: { token: result.token, participantId: result.participant.id, organizationId: result.organization.id, organizationName: result.organization.name, email: result.participant.email, signedInAt: new Date().toISOString() } });
    $('loginPassword').value = '';
    $('status').textContent = 'Signed in to Lighthouse.';
    await render();
  } catch (error) { $('status').textContent = error.message; }
  finally { $('loginBtn').disabled = false; }
});

$('switchBtn').addEventListener('click', async () => {
  const { settings = {} } = await chrome.storage.local.get(['settings']);
  const paused = !settings.paused;
  await chrome.storage.local.set({ settings: { ...settings, paused } });
  $('status').textContent = paused ? 'Simplify mode enabled.' : 'ApplyPilot mode enabled.';
  await render();
});

render();
