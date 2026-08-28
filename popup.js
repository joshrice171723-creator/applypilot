// ApplyPilot popup

const $ = (id) => document.getElementById(id);

$('devUser').addEventListener('change', () => {
  const [email, password] = $('devUser').value.split('|');
  if (email) { $('loginEmail').value = email; $('loginPassword').value = password; }
});

async function render() {
  const { settings = {} } = await chrome.storage.local.get(['settings']);
  $('state').textContent = 'ApplyPilot is active';
  $('hint').textContent = 'Checking this application page…';
  const { lighthouseSession } = await chrome.storage.local.get(['lighthouseSession']);
  const signedIn = !!lighthouseSession?.token;
  $('devUser').style.display = signedIn ? 'none' : 'block';
  $('loginEmail').style.display = signedIn ? 'none' : 'block';
  $('loginPassword').style.display = signedIn ? 'none' : 'block';
  $('loginBtn').style.display = signedIn ? 'none' : 'block';
  $('signedInPanel').style.display = signedIn ? 'block' : 'none';
  $('linkState').textContent = lighthouseSession?.organizationName
    ? `Signed in to ${lighthouseSession.organizationName}`
    : 'Log in to use your Lighthouse profile and application tracker.';
  $('accountBtn').style.display = lighthouseSession?.token ? 'block' : 'none';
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

$('accountBtn').addEventListener('click', async () => {
  const { lighthouseSession } = await chrome.storage.local.get(['lighthouseSession']);
  const url = lighthouseSession?.token
    ? `http://127.0.0.1:8787/lighthouse.html?session=${encodeURIComponent(lighthouseSession.token)}`
    : 'http://127.0.0.1:8787/lighthouse.html';
  await chrome.tabs.create({ url });
});

$('logoutBtn').addEventListener('click', async () => {
  await chrome.storage.local.remove('lighthouseSession');
  $('status').textContent = 'Logged out of Lighthouse.';
  await render();
});

render();
