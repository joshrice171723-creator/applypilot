const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const serverPath = path.join(__dirname, 'testenv', 'server.cjs');
const server = spawn(process.execPath, [serverPath, '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
let output = '';
server.stdout.on('data', (chunk) => { output += chunk.toString(); });

const waitForReady = () => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Synthetic ATS server did not start')), 3000);
  const check = () => {
    const match = output.match(/READY (\d+)/);
    if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    else setTimeout(check, 10);
  };
  check();
});

(async () => {
  try {
    const port = await waitForReady();
    const home = await fetch(`http://127.0.0.1:${port}/job/customer-success-specialist`);
    const application = await fetch(`http://127.0.0.1:${port}/apply/customer-success-specialist`);
    const linkedApplication = await fetch(`http://127.0.0.1:${port}/apply/workforce-program-coordinator`);
    const retry = await fetch(`http://127.0.0.1:${port}/apply/customer-success-specialist/retry`);
    const login = await fetch(`http://127.0.0.1:${port}/login`);
    assert.equal(home.status, 200);
    assert.equal(application.status, 200);
    assert.equal(linkedApplication.status, 200);
    assert.equal(retry.status, 200);
    assert.equal(login.status, 200);
    const homeText = await home.text();
    const applicationText = await application.text();
    const linkedApplicationText = await linkedApplication.text();
    const retryText = await retry.text();
    const loginText = await login.text();
    assert.match(homeText, /Customer Success Specialist/);
    assert.match(applicationText, /type="file"/);
    assert.match(linkedApplicationText, /Synthetic ATS application/);
    assert.match(linkedApplicationText, /Workforce Program Coordinator/);
    assert.match(linkedApplicationText, /Community Pathways/);
    assert.match(applicationText, /name="sponsorship"/);
    assert.match(applicationText, /name="gender"/);
    assert.match(applicationText, /id="next" type="button"/);
    assert.match(applicationText, /Review mode: verify every answer/);
    assert.match(applicationText, /ApplyPilot must not submit this application/);
    assert.match(applicationText, /Review step reached/);
    assert.match(applicationText, /Synthetic submit gate reached/);
    assert.match(applicationText, /event\.preventDefault\(\)/);
    assert.match(retryText, /role="alert"/);
    assert.match(retryText, /Retry application step/);
    assert.match(retryText, /role="status"/);
    assert.match(loginText, /type="password"/);
    assert.match(loginText, /autocomplete="current-password"/);
    assert.match(loginText, /no account was contacted/);
    const account = await fetch(`http://127.0.0.1:${port}/account/create`);
    assert.equal(account.status, 200);
    const accountText = await account.text();
    assert.match(accountText, /autocomplete="new-password"/g);
    assert.match(accountText, /Synthetic account created/);
    assert.match(accountText, /passwords must match/);
    console.log('Synthetic ATS fixture: 20/20 checks passed');
  } finally {
    server.kill();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
