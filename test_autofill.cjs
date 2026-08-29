// Functional test: runs the REAL content.js autofill engine (via jsdom)
// against a fake job-application form, calling its message handlers exactly
// like Chrome would.
//
// Pass 1: saved popup profile present -> saved values win over defaults.
// Pass 2: empty storage (fresh install) -> built-in default_profile.js fills.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require(path.join(__dirname, '..', 'applypilot-testenv', 'node_modules', 'jsdom'));

const src = fs.readFileSync(path.join(__dirname, 'content.js'), 'utf8');
const defaultsSrc = fs.readFileSync(path.join(__dirname, 'default_profile.js'), 'utf8');

// Extract the default profile by evaluating defaultsSrc in isolation
let DEFAULT_PROFILE = {};
(function () {
  const selfStub = {};
  const fn = new Function('self', defaultsSrc);
  fn(selfStub);
  DEFAULT_PROFILE = selfStub.APPLYPILOT_DEFAULT_PROFILE || {};
})();

const PAGE = (stateOptions) => `<!doctype html><html><body>
<h1>Apply — Senior Widget Engineer</h1>
<form>
  <label for="fn">First Name</label><input id="fn" name="first_name" type="text">
  <label for="ln">Last Name</label><input id="ln" name="last_name" type="text">
  <label for="em">Email Address</label><input id="em" name="email" type="email">
  <label for="ph">Phone Number</label><input id="ph" name="phone" type="tel">
  <label for="st">Street</label><input id="st" name="street_address">
  <label for="ct">City</label><input id="ct" name="city">
  <label for="zp">ZIP / Postal Code</label><input id="zp" name="zip">
  <label for="sta">State/Region</label>
  <select id="sta" name="state"><option value=""></option>${stateOptions}</select>
  <label for="li">LinkedIn Profile</label><input id="li" name="linkedin_url">
  <label for="wh">Why do you want to work here?</label><textarea id="wh" name="why"></textarea>
  <label for="cl">Cover Letter</label><textarea id="cl" name="cover_letter"></textarea>
</form>
</body></html>`;

// Pass 3 page: screening questions (radios), an EEO self-ID block, and a
// placeholder-first dropdown — exercises alias matching.
const PAGE_RADIO = `<!doctype html><html><body>
<h1>Apply — Screening Questions</h1>
<form>
  <div class="question">Are you legally authorized to work in the United States?</div>
  <label><input type="radio" name="auth" value="Y">Yes</label>
  <label><input type="radio" name="auth" value="N">No</label>
  <div class="question">Will you now or in the future require sponsorship for employment visa status?</div>
  <label><input type="radio" name="sponsorship" value="Y">Yes</label>
  <label><input type="radio" name="sponsorship" value="N">No</label>
  <div class="question">Have you ever been employed by this company?</div>
  <label><input type="radio" name="prevemp" value="Y">Yes</label>
  <label><input type="radio" name="prevemp" value="N">No</label>
  <fieldset><legend>Voluntary Self Identification</legend>
    <div class="question">What is your gender?</div>
    <label><input type="radio" name="gender" value="M">Male</label>
    <label><input type="radio" name="gender" value="F">Female</label>
    <label><input type="radio" name="gender" value="ND">Prefer not to disclose</label>
  </fieldset>
  <label for="stsel">State</label>
  <select id="stsel" name="state">
    <option value="-1">Choose One</option>
    <option value="TX">Texas</option>
    <option value="OK">Oklahoma</option>
  </select>
</form>
</body></html>`;

function runScenario(name, storageProfile, expect) {
  return new Promise((resolve) => {
    const dom = new JSDOM(PAGE(expect.stateOptions), {
      url: 'https://boards.greenhouse.io/testco/jobs/123',
      pretendToBeVisual: true,
      runScripts: 'outside-only'
    });
    const { window } = dom;

    window.Element.prototype.getClientRects = function () { return [{ width: 10, height: 10 }]; };
    const origCS = window.getComputedStyle.bind(window);
    window.getComputedStyle = (el) => {
      const s = origCS(el);
      return { visibility: 'visible', display: 'block', getPropertyValue: s.getPropertyValue?.bind(s) };
    };

    let messageHandler = null;
    window.chrome = {
      storage: { local: { get: (_k, cb) => cb({ profile: storageProfile }) } },
      runtime: { onMessage: { addListener: (fn) => { messageHandler = fn; } }, sendMessage: () => {} }
    };

    window.eval(defaultsSrc);
    window.eval(src);

    let captured;
    messageHandler({ type: 'APPLYPILOT_FILL' }, {}, (x) => { captured = x; });
    setTimeout(() => {
      const d = window.document;
      const val = (id) => d.getElementById(id)?.value ?? '(missing)';
      const results = {};
      for (const [field, want] of Object.entries(expect.fields)) {
        results[field] = val(field) === want;
      }
      console.log(`\n=== ${name} ===`);
      console.log('FILL response:', JSON.stringify(captured && { ok: captured.ok, filledCount: captured.filledCount }));
      let pass = 0, total = 0;
      for (const [k, ok] of Object.entries(results)) {
        total++; if (ok) pass++;
        if (!ok) console.log(`FAIL  ${k}: got ${JSON.stringify(val(k))}, wanted ${JSON.stringify(expect.fields[k])}`);
        else console.log(`PASS  ${k}`);
      }
      resolve({ pass, total });
    }, 50);
  });
}

(async () => {
  // Pass 1: explicit saved profile wins over baked-in defaults
  const saved = {
    fullName: 'Jordan Rice', firstName: 'Jordan', lastName: 'Rice',
    email: 'jordan@example.com', phone: '(555) 123-4567',
    address: '123 Main St', city: 'Austin', state: 'Texas', stateAbbr: 'TX',
    zip: '78701', country: 'United States',
    linkedin: 'linkedin.com/in/jordanrice',
    whyWorkHere: 'I want to build practical AI tooling.',
    coverLetter: 'Dear hiring team, ...'
  };
  const r1 = await runScenario('Pass 1: saved profile overrides defaults', saved, {
    stateOptions: '<option value="TX">Texas</option><option value="CA">California</option>',
    fields: {
      fn: 'Jordan', ln: 'Rice', em: 'jordan@example.com', ph: '(555) 123-4567',
      st: '123 Main St', ct: 'Austin', zp: '78701', sta: 'TX',
      li: 'linkedin.com/in/jordanrice',
      wh: 'I want to build practical AI tooling.', cl: 'Dear hiring team, ...'
    }
  });

  // Pass 2: fresh install, empty storage -> default_profile.js carries it
  const r2 = await runScenario('Pass 2: empty storage uses built-in default profile', {}, {
    stateOptions: '<option value="OK">Oklahoma</option><option value="TX">Texas</option><option value="CA">California</option>',
    fields: {
      fn: DEFAULT_PROFILE.firstName,
      ln: DEFAULT_PROFILE.lastName,
      em: DEFAULT_PROFILE.email,
      ph: DEFAULT_PROFILE.phone,
      st: DEFAULT_PROFILE.address,
      ct: DEFAULT_PROFILE.city,
      zp: DEFAULT_PROFILE.zip,
      sta: DEFAULT_PROFILE.stateAbbr,
      li: DEFAULT_PROFILE.linkedin,
      wh: DEFAULT_PROFILE.whyWorkHere,
      cl: DEFAULT_PROFILE.coverLetter
    }
  });

  // Pass 3: screening radios, EEO never-touch, placeholder dropdown.
  // Reuses the same jsdom/chrome scaffolding but asserts on checked states.
  const r3 = await new Promise((resolve) => {
    const dom = new JSDOM(PAGE_RADIO, {
      url: 'https://boards.greenhouse.io/testco/jobs/456',
      pretendToBeVisual: true,
      runScripts: 'outside-only'
    });
    const { window } = dom;
    window.Element.prototype.getClientRects = function () { return [{ width: 10, height: 10 }]; };
    const origCS = window.getComputedStyle.bind(window);
    window.getComputedStyle = (el) => {
      const s = origCS(el);
      return { visibility: 'visible', display: 'block', getPropertyValue: s.getPropertyValue?.bind(s) };
    };
    let messageHandler = null;
    window.chrome = {
      storage: { local: { get: (_k, cb) => cb({ profile: {} }) } },
      runtime: { onMessage: { addListener: (fn) => { messageHandler = fn; } }, sendMessage: () => {} }
    };
    window.eval(defaultsSrc);
    window.eval(src);

    let captured3;
    messageHandler({ type: 'APPLYPILOT_FILL' }, {}, (x) => { captured3 = x; });
    setTimeout(() => {
      const d = window.document;
      const chk = (name, val) => !!d.querySelector(`input[name="${name}"][value="${val}"]`).checked;
      const noneChecked = (name) => !d.querySelector(`input[name="${name}"]:checked`);
      const stsel = d.getElementById('stsel').value;

      // The undecided "previous employment" row is what the panel would show:
      // its label must read as the QUESTION, with Yes/No option noise removed.
      const prevempRow = (captured3?.unmapped || []).find((u) => u.radioName === 'prevemp');
      const cleanQ =
        !!prevempRow &&
        /employed by this company/.test(prevempRow.label) &&
        !/^y\b|^n\b|^yes\b|^no\b/i.test(prevempRow.label) &&
        !/yes yes/i.test(prevempRow.label);

      const checks = [
        ['auth=Yes clicked (workAuth)', chk('auth', 'Y') === true],
        ['sponsorship=No clicked (stored answer)', chk('sponsorship', 'N') === true],
        ['prevemp untouched (no stored answer)', noneChecked('prevemp')],
        ['gender untouched (EEO never-guess)', noneChecked('gender')],
        ['state select skipped placeholder', stsel === DEFAULT_PROFILE.stateAbbr && stsel !== '-1'],
        ['panel question reads clean (no Y/N noise)', cleanQ]
      ];
      console.log('\n=== Pass 3: radios + EEO safety + placeholder blacklist ===');
      let pass = 0;
      for (const [k, ok] of checks) {
        if (ok) { pass++; console.log(`PASS  ${k}`); }
        else console.log(`FAIL  ${k}`);
      }
      resolve({ pass, total: checks.length });
    }, 50);
  });

  // Pass 4: regression for the reported fill bugs — "Legal Name" section
  // header used to hijack First/Last via page context, phone parts got the
  // full number everywhere, and Postal Code received the city value.
  const PAGE_BUGS = `<!doctype html><html><body>
<form>
  <div class="section"><h3>Legal Name</h3>
    <label for="fn2">First Name</label><input id="fn2" name="first_name" type="text">
    <label for="ln2">Last Name</label><input id="ln2" name="last_name" type="text">
  </div>
  <label for="ph2">Phone Number</label><input id="ph2" name="phone_number" type="tel">
  <label for="em2">Email</label><input id="em2" name="existing_email" type="email" value="existing@example.com">
  <label for="cc2">Country Phone Code</label><input id="cc2" name="phone_country_code" type="text">
  <label for="ex2">Phone Extension</label><input id="ex2" name="phone_extension" type="text">
  <label for="ct2">City</label><input id="ct2" name="city" type="text">
  <label for="zp2">Postal Code</label><input id="zp2" name="postal_code" type="text">
  <label for="fullnm">Your Name</label><input id="fullnm" name="your_name" type="text">
  <div><h3 id="aria-company-label">Company</h3><input id="aria-company" aria-labelledby="aria-company-label" name="custom_company" type="text"></div>
  <div><h3>LinkedIn Profile</h3><input id="heading-linkedin" name="heading_linkedin" type="text"></div>
</form>
</body></html>`;

  const r4 = await new Promise((resolve) => {
    const dom = new JSDOM(PAGE_BUGS, {
      url: 'https://boards.greenhouse.io/testco/jobs/789',
      pretendToBeVisual: true,
      runScripts: 'outside-only'
    });
    const { window } = dom;
    window.Element.prototype.getClientRects = function () { return [{ width: 10, height: 10 }]; };
    const origCS = window.getComputedStyle.bind(window);
    window.getComputedStyle = (el) => {
      const s = origCS(el);
      return { visibility: 'visible', display: 'block', getPropertyValue: s.getPropertyValue?.bind(s) };
    };
    let messageHandler = null;
    window.chrome = {
      storage: { local: { get: (_k, cb) => cb({ profile: {} }) } },
      runtime: { onMessage: { addListener: (fn) => { messageHandler = fn; } }, sendMessage: () => {} }
    };
    window.eval(defaultsSrc);
    window.eval(src);

    let captured;
    messageHandler({ type: 'APPLYPILOT_FILL' }, {}, (x) => { captured = x; });
    setTimeout(() => {
      const d = window.document;
      const val = (id) => d.getElementById(id)?.value ?? '(missing)';
      const asksExtension = (captured?.unmapped || []).some((u) => u.key === 'phoneExtension');
      const ariaCompany = (captured?.unmapped || []).some((u) => u.label === 'Company');
      const sourceFor = (label) => captured?.filled?.find((entry) => entry.label === label)?.source;
      const checks = [
        ['first=Joshua (not swapped)', val('fn2') === DEFAULT_PROFILE.firstName],
        ['last=Rice (not hijacked by Legal Name)', val('ln2') === DEFAULT_PROFILE.lastName],
        ['phone=full number in main field', val('ph2') === DEFAULT_PROFILE.phone],
        ['existing value is preserved', val('em2') === 'existing@example.com'],
        ['country code=+1 (not the full number)', val('cc2') === '+1'],
        ['extension asked, not guessed', asksExtension && val('ex2') === ''],
        ['postal=73401 (not the city)', val('zp2') === DEFAULT_PROFILE.zip],
        ['city=Ardmore (not the zip)', val('ct2') === DEFAULT_PROFILE.city],
        ['generic Your Name=full name', val('fullnm') === DEFAULT_PROFILE.fullName],
        ['aria-labelledby resolves company', ariaCompany],
        ['heading fallback resolves LinkedIn', val('heading-linkedin') === DEFAULT_PROFILE.linkedin],
        ['completed fields report source', sourceFor('First Name') === 'firstName' && sourceFor('Postal Code') === 'zip'],
        ['tracker receives stable application id', captured?.info?.applicationId === 'greenhouse:boards.greenhouse.io:789']
      ];
      console.log('\n=== Pass 4: reported bug regressions (names / phone parts / postal) ===');
      let pass = 0;
      for (const [k, ok] of checks) {
        if (ok) { pass++; console.log(`PASS  ${k}`); }
        else console.log(`FAIL  ${k}  -> got ${JSON.stringify({
          fn2: val('fn2'), ln2: val('ln2'), ph2: val('ph2'), cc2: val('cc2'),
          ex2: val('ex2'), zp2: val('zp2'), ct2: val('ct2'), fullnm: val('fullnm')
        })}`);
      }
      resolve({ pass, total: checks.length });
    }, 50);
  });

  // Pass 5: a manual work-history answer leaves the attention queue, is
  // associated with the same group as title/dates, and is reused locally.
  const r5 = await new Promise((resolve) => {
    const dom = new JSDOM(`<!doctype html><html><body><form>
      <label for="fn5">First Name</label><input id="fn5" name="first_name">
      <label for="jt5">Job title</label><input id="jt5" name="job_title" required>
      <label for="co5">Company</label><input id="co5" name="company" required>
      <label for="sd5">Start date</label><input id="sd5" name="start_date" required>
      <button type="button">Continue</button>
    </form></body></html>`, {
      url: 'https://boards.greenhouse.io/testco/jobs/999', pretendToBeVisual: true, runScripts: 'outside-only'
    });
    const { window } = dom;
    window.Element.prototype.getClientRects = function () { return [{ width: 10, height: 10 }]; };
    const origCS = window.getComputedStyle.bind(window);
    window.getComputedStyle = (el) => { const s = origCS(el); return { visibility: 'visible', display: 'block', getPropertyValue: s.getPropertyValue?.bind(s) }; };
    const store = { profile: {}, settings: {}, savedAnswers: {} };
    const get = (keys, cb) => {
      const result = {};
      for (const key of Array.isArray(keys) ? keys : Object.keys(keys || {})) result[key] = store[key];
      if (cb) cb(result);
      return Promise.resolve(result);
    };
    window.chrome = { storage: { local: {
      get,
      set: (values, cb) => { Object.assign(store, values); cb?.(); return Promise.resolve(); }
    } }, runtime: { onMessage: { addListener: () => {} }, sendMessage: () => {} } };
    window.eval(defaultsSrc); window.eval(src);
    setTimeout(() => {
      const fill = window.document.querySelector('#ap-fill');
      if (!fill) return resolve({ pass: 0, total: 3 });
      fill.click();
      setTimeout(() => {
        const input = Array.from(window.document.querySelectorAll('#applypilot-panel input.ap-in'))
          .find((candidate) => /Company/i.test(candidate.closest('.ap-need')?.textContent || ''));
        if (!input) return resolve({ pass: 0, total: 3 });
        input.value = 'Acme Home Care';
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
        input.dispatchEvent(new window.Event('change', { bubbles: true }));
        setTimeout(() => {
          const text = window.document.querySelector('#ap-lists')?.textContent || '';
          const moved = /Completed/.test(text) && /Acme Home Care/.test(text) && /user input/.test(text);
          const saved = store.savedAnswers.work_history?.company === 'Acme Home Care';
          const grouped = store.savedAnswers.work_history && Object.keys(store.savedAnswers.work_history).length === 1;
          console.log('\n=== Pass 5: manual grouped answer lifecycle ===');
          for (const [label, ok] of [['manual answer moved to Completed', moved], ['answer saved locally', saved], ['answer stored under work_history group', grouped]]) console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
          if (!saved) console.log('savedAnswers:', JSON.stringify(store.savedAnswers));
          resolve({ pass: [moved, saved, grouped].filter(Boolean).length, total: 3 });
        }, 50);
      }, 100);
    }, 100);
  });

  // Pass 6: credential fields must remain unresolved even when page context
  // mentions email. This prevents a password from inheriting profile data.
  const r6 = await new Promise((resolve) => {
    const dom = new JSDOM(`<!doctype html><html><body><form>
      <div class="login-card"><h2>Sign in with Email</h2>
        <label for="login-email">Email</label><input id="login-email" name="username" type="email" autocomplete="username">
        <label for="login-password">Password</label><input id="login-password" name="password" type="password" autocomplete="current-password">
      </div>
    </form></body></html>`, {
      url: 'http://127.0.0.1:38742/login', pretendToBeVisual: true, runScripts: 'outside-only'
    });
    const { window } = dom;
    window.Element.prototype.getClientRects = function () { return [{ width: 10, height: 10 }]; };
    const origCS = window.getComputedStyle.bind(window);
    window.getComputedStyle = (el) => { const s = origCS(el); return { visibility: 'visible', display: 'block', getPropertyValue: s.getPropertyValue?.bind(s) }; };
    let messageHandler = null;
    window.chrome = {
      storage: { local: { get: (_k, cb) => cb({ profile: { email: 'private@example.com' } }) } },
      runtime: { onMessage: { addListener: (fn) => { messageHandler = fn; } }, sendMessage: () => {} }
    };
    window.eval(defaultsSrc); window.eval(src);
    let captured;
    messageHandler({ type: 'APPLYPILOT_FILL' }, {}, (x) => { captured = x; });
    setTimeout(() => {
      const password = window.document.getElementById('login-password');
      const email = window.document.getElementById('login-email');
      const credentialSkip = (captured?.unmapped || []).some((u) => ['credentials', 'currentPassword'].includes(u.key));
      const checks = [
        ['login email may fill', email.value === 'private@example.com'],
        ['password remains blank', password.value === ''],
        ['password is explicitly unresolved', credentialSkip]
      ];
      console.log('\n=== Pass 6: login credential safety ===');
      let pass = 0;
      for (const [label, ok] of checks) { if (ok) { pass++; console.log(`PASS  ${label}`); } else console.log(`FAIL  ${label}`); }
      resolve({ pass, total: checks.length });
    }, 50);
  });

  // Pass 7: local account creation gets a generated, matching credential;
  // it must never reuse the profile email as a password.
  const r7 = await new Promise((resolve) => {
    const dom = new JSDOM(`<!doctype html><html><body><h1>Create account to continue</h1><form>
      <label for="account-email">Email</label><input id="account-email" type="email" autocomplete="email">
      <label for="account-name">Your name</label><input id="account-name" name="name" autocomplete="name">
      <label for="account-password">Create password</label><input id="account-password" type="password" autocomplete="new-password">
      <label for="account-confirm">Confirm password</label><input id="account-confirm" type="password" autocomplete="new-password">
    </form></body></html>`, { url: 'http://127.0.0.1:38742/account/create', pretendToBeVisual: true, runScripts: 'outside-only' });
    const { window } = dom;
    window.Element.prototype.getClientRects = function () { return [{ width: 10, height: 10 }]; };
    const origCS = window.getComputedStyle.bind(window);
    window.getComputedStyle = (el) => { const s = origCS(el); return { visibility: 'visible', display: 'block', getPropertyValue: s.getPropertyValue?.bind(s) }; };
    const store = { profile: { email: 'synthetic@example.test', fullName: 'Synthetic Participant' }, syntheticAccountCredentials: {} };
    window.chrome = {
      storage: { local: {
        get: (keys, cb) => cb(Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((key) => [key, store[key]]))),
        set: (values, cb) => { Object.assign(store, values); cb?.(); }
      } },
      runtime: { onMessage: { addListener: (fn) => { window.__messageHandler = fn; } }, sendMessage: () => {} }
    };
    window.eval(defaultsSrc); window.eval(src);
    let captured;
    window.__messageHandler({ type: 'APPLYPILOT_FILL' }, {}, (x) => { captured = x; });
    setTimeout(() => {
      const password = window.document.getElementById('account-password').value;
      const confirmation = window.document.getElementById('account-confirm').value;
      const email = window.document.getElementById('account-email').value;
      const checks = [
        ['account email maps to email', email === 'synthetic@example.test'],
        ['generated password is present', password.length >= 12],
        ['confirmation matches generated password', password === confirmation],
        ['generated password is not profile email', password !== email],
        ['credential is stored only under synthetic account key', Object.keys(store.syntheticAccountCredentials).length === 1]
      ];
      console.log('\n=== Pass 7: synthetic account creation credential mapping ===');
      let pass = 0;
      for (const [label, ok] of checks) { if (ok) { pass++; console.log(`PASS  ${label}`); } else console.log(`FAIL  ${label}`); }
      if (!captured?.ok) console.log('FILL response:', JSON.stringify(captured));
      resolve({ pass, total: checks.length });
    }, 50);
  });

  const total = r1.pass + r2.pass + r3.pass + r4.pass + r5.pass + r6.pass + r7.pass,
    all = r1.total + r2.total + r3.total + r4.total + r5.total + r6.total + r7.total;
  console.log(`\nRESULT: ${total}/${all} checks correct across all scenarios`);
  process.exit(total === all ? 0 : 1);
})();
