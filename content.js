// ApplyPilot — content script
// Detects form fields on any page, matches them to the saved profile,
// and fills them. Also powers the "Fill" button, badge, and tracker logging.

(() => {
  if (window.__applypilotLoaded) return;
  window.__applypilotLoaded = true;

  const JOB_BOARDS = {
    greenhouse: /greenhouse\.io|grnh\.se/i,
    lever: /lever\.co/i,
    workday: /myworkdayjobs\.com|wd\d+\.myworkday/i,
    ashby: /ashbyhq\.com/i,
    smartrecruiters: /smartrecruiters\.com/i,
    workable: /workable\.com/i,
    icims: /icims\.com/i,
    taleo: /taleo\.net/i,
    bamboohr: /bamboohr\.com/i,
    jobvite: /jobvite\.com/i
  };

  function detectBoard() {
    const href = location.href;
    for (const [name, re] of Object.entries(JOB_BOARDS)) {
      if (re.test(href)) return name;
    }
    return 'generic';
  }

  // ---------- field discovery ----------

  const VISIBLE_SEL =
    'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([disabled]),' +
    'textarea:not([disabled]),select:not([disabled])';

  function isVisible(el) {
    if (!el.getClientRects().length) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  }

  function labelFor(el) {
    // 1. <label for=id>
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l) return l.textContent || '';
    }
    // 2. wrapping label
    let n = el.closest('label');
    if (n) return (n.textContent || '') + ' ' + (el.getAttribute('aria-label') || '');
    // 3. Explicit accessible naming is more reliable than nearby page text.
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim();
      if (text) return text;
    }
    // 4. aria-label / placeholder / title / name
    const direct = el.getAttribute('aria-label') || el.placeholder || el.title || el.name || '';
    if (direct) return direct;
    // 5. Heading/legend fallback for custom ATS controls without labels.
    const container = el.closest('fieldset, section, [role="group"], li, div');
    const heading = container?.querySelector('h1,h2,h3,h4,h5,h6,legend');
    if (heading && heading !== el) return heading.textContent || '';
    return (
      el.getAttribute('aria-label') || el.placeholder || el.title || el.name || ''
    );
  }

  function questionContext(el) {
    // For custom ATS widgets: walk up a few parents and grab nearby text that
    // reads like the question being asked.
    let node = el;
    for (let i = 0; i < 6 && node && node !== document.body; i++) {
      node = node.parentElement;
      if (!node) break;
      const txt = (node.innerText || '')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      if (txt.length >= 2) return txt.slice(0, 4).join(' | ');
    }
    return '';
  }

  function discover() {
    const out = [];
    document.querySelectorAll(VISIBLE_SEL).forEach((el) => {
      if (!isVisible(el)) return;
      if (el.closest('#applypilot-panel')) return; // our own UI is never a form field
      const rec = {
        el,
        tag: el.tagName.toLowerCase(),
        type: (el.type || '').toLowerCase(),
        label: labelFor(el),
        name: el.name || '',
        id: el.id || '',
        ph: el.placeholder || '',
        autocomplete: el.autocomplete || el.getAttribute('autocomplete') || '',
        required: !!(el.required || el.closest('[class*="required"]')),
        ctx: ''
      };
      if (!rec.label) rec.label = '';
      // Custom dropdown widgets (Greenhouse/Lever/Workday render fake selects)
      const dd = el.closest('[data-testid], [role="listbox"], .select__control');
      if (dd) rec.ctx = questionContext(dd) || rec.ctx;
      else rec.ctx = questionContext(el);
      out.push(rec);
    });
    return out;
  }

  // ---------- matching ----------

  function norm(s) {
    return (s || '')
      .toLowerCase()
      .replace(/[_\-]+/g, ' ')
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // ---------- section classification ----------
  // Ordered keyword matching maps a whole
  // question block to one category; first match wins so order = priority).
  // We use it to tag each field's context, improving match confidence for
  // ambiguous hints like bare "name" or "location".
  const SECTION_RULES = [
    { key: 'demographics', pats: ['eeo', 'equal employment', 'self identification', 'voluntary disclosure', 'demographic', 'diversity'] },
    { key: 'work_auth', pats: ['work authorization', 'employment eligibility', 'right to work', 'authorized to work', 'sponsorship', 'sponsor', 'visa', 'immigration'] },
    { key: 'birthday', pats: ['date of birth', 'birth date', 'dob'] },
    { key: 'education', pats: ['education', 'school', 'university', 'college', 'degree', 'graduation'] },
    { key: 'dates', pats: ['date', 'dates', 'availability', 'available to start', 'start date', 'end date'] },
    { key: 'experience', pats: ['work history', 'employment history', 'employer', 'current company', 'resume'] },
    { key: 'address', pats: ['address', 'mailing', 'residence', 'where you live'] },
    { key: 'identity', pats: ['legal name', 'preferred name'] }
  ];

  // The question text above a field decides its section; classify once per
  // question instead of guessing per-field from weak attribute names.
  function classifySection(questionText) {
    const t = norm(questionText);
    if (!t) return null;
    for (const r of SECTION_RULES) {
      if (r.pats.some((p) => t.includes(p))) return r.key;
    }
    return null;
  }

  // Each rule: profile key + patterns tested against a field's text hints.
  // Order matters — first hit wins, so SPECIFIC rules come first: zip before
  // address/city (a "postal code" field must never receive the city value),
  // and the generic "name" (fullName) rule stays LAST or it swallows First/Last.
  const RULES = [
    { key: 'firstName', pats: ['first name', 'given name', 'fname', 'forename'] },
    { key: 'lastName', pats: ['last name', 'surname', 'family name', 'lname'] },
    { key: 'email', pats: ['email'] },
    { key: 'phone', pats: ['phone', 'mobile', 'cell', 'telephone'] },
    { key: 'zip', pats: ['zip code', 'zipcode', 'zip', 'postal code', 'postcode', 'postal'] },
    { key: 'address', pats: ['street address', 'address line 1', 'address1', 'mailing address', 'home address', 'street'] },
    { key: 'address2', pats: ['address line 2', 'address2', 'apt', 'unit'] },
    { key: 'city', pats: ['city', 'town'] },
    { key: 'state', pats: ['state', 'province', 'region'] },
    { key: 'country', pats: ['country'] },
    { key: 'linkedin', pats: ['linkedin'] },
    { key: 'website', pats: ['website', 'portfolio', 'github', 'personal site', 'url'] },
    { key: 'location', pats: ['location', 'where are you based', 'current location'] },
    { key: 'fullName', pats: ['full name', 'your name', 'complete name', 'name'] }
  ];

  const TEXTAREA_RULES = [
    { key: 'whyWorkHere', pats: ['why do you want to work', 'why this company', 'why us', 'what attracts you'] },
    { key: 'coverLetter', pats: ['cover letter'] },
    { key: 'additionalInfo', pats: ['additional information', 'anything else', 'additional comments', 'is there anything'] },
    { key: 'summary', pats: ['summary', 'describe your experience', 'tell us about yourself', 'self description'] }
  ];

  function hints(f) {
    return [f.label, f.name, f.id, f.ph, f.ctx].map(norm).filter(Boolean).join(' | ');
  }

  // Keep fields that belong to one work-history entry together. The group is
  // deliberately based on explicit field language, not position alone, so a
  // title, employer, and its dates can be saved/reused as one user-provided
  // record without treating unrelated application questions as a match.
  const WORK_HISTORY_RE = /\b(job title|job position|position title|employer|company name|company|start date|end date|employment date|date started|date ended|currently work(?:ing)?)\b/i;
  function fieldGroup(f) {
    const h = hints(f);
    const section = classifySection(f.ctx);
    if (WORK_HISTORY_RE.test(h) || section === 'experience') return 'work_history';
    if (section === 'education') return 'education_history';
    return '';
  }
  function fieldAnswerKey(f) {
    return norm(f.label || f.name || f.id).slice(0, 120);
  }

  function localAccountOrigin() {
    return /^(127\.0\.0\.1|localhost)$/.test(location.hostname) &&
      ((location.port === '38742' && /^\/account\//.test(location.pathname)) ||
        (location.port === '8787' && /lighthouse\.html$/.test(location.pathname)));
  }

  function accountFormIntent() {
    if (!localAccountOrigin()) return '';
    const text = norm(document.body?.innerText || '');
    const hasCurrent = document.querySelector('[autocomplete="current-password"]') || /current password/.test(text);
    const hasNew = document.querySelector('[autocomplete="new-password"]') || /create account|create password|register|join workspace|sign up/.test(text);
    if (hasCurrent && hasNew) return 'mixed';
    if (hasCurrent || /sign in|log in|login/.test(text)) return 'login';
    if (hasNew) return 'create';
    return '';
  }

  function credentialFieldKind(f) {
    const strong = [f.autocomplete, f.label, f.name, f.id, f.ph].map(norm).filter(Boolean).join(' | ');
    if (f.autocomplete === 'current-password' || /current password|sign in|log in|login/.test(strong)) return 'current';
    if (f.autocomplete === 'new-password' || /create password|new password|confirm password|password confirmation|register/.test(strong)) return 'new';
    return 'unknown';
  }

  function matchRule(text, pats) {
    for (const p of pats) {
      if (text.includes(p)) return true;
    }
    return false;
  }

  // Stable re-find selector for a field, so panel answers survive SPA
  // remounts (React/Vue routinely replace the original DOM node).
  function selFor(el) {
    try {
      if (el.id) return '#' + CSS.escape(el.id);
      if (el.name) return '[name="' + el.name + '"]';
    } catch (e) { /* ignore */ }
    return '';
  }

  // Two-pass matching across field aliases.
  // Pass 1 tries only SPECIFIC rules — each names one exact profile key.
  // The generic catch-alls ("name", "location") run only if nothing specific
  // matched. Within a pass, hint tiers go strongest-first: the field's OWN
  // label, then name/id, then placeholder; surrounding page text is LAST and
  // only breaks ties. This kills the "Legal Name" section header hijacking
  // First/Last, and Postal Code never loses to the address/city rules.
  const SPECIFIC_RULES = RULES.filter((r) => r.key !== 'fullName' && r.key !== 'location');
  const GENERIC_RULES = RULES.filter((r) => r.key === 'fullName' || r.key === 'location');
  function scanRules(rules, tiers) {
    for (const tier of tiers) {
      for (const t of tier) {
        for (const r of rules) {
          if (matchRule(t, r.pats)) return r;
        }
      }
    }
    return null;
  }
  function bestRule(f) {
    const tiers = [[f.label], [f.name, f.id], [f.ph], [f.ctx]].map((a) =>
      a.map(norm).filter(Boolean)
    );
    return scanRules(SPECIFIC_RULES, tiers) || scanRules(GENERIC_RULES, tiers);
  }

  function pickProfileValue(key, profile) {
    if (key === 'fullName') {
      return (
        profile.fullName ||
        [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim()
      );
    }
    return profile[key] || '';
  }

  function readSavedAnswers() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(['savedAnswers'], (result) => resolve(result?.savedAnswers || {}));
      } catch (e) {
        resolve({});
      }
    });
  }

  function localSyntheticPassword() {
    const key = `${location.host}${location.pathname}`.slice(0, 180);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(['syntheticAccountCredentials'], (result) => {
          const credentials = { ...(result?.syntheticAccountCredentials || {}) };
          if (!credentials[key]) {
            credentials[key] = `Synthetic-${Math.random().toString(36).slice(2, 12)}-9!`;
            chrome.storage.local.set({ syntheticAccountCredentials: credentials }, () => resolve(credentials[key]));
          } else resolve(credentials[key]);
        });
      } catch (error) { resolve(''); }
    });
  }

  function rememberAnswer(group, answerKey, value) {
    if (!group || !answerKey || !String(value || '').trim()) return;
    try {
      chrome.storage.local.get(['savedAnswers'], (result) => {
        const savedAnswers = { ...(result?.savedAnswers || {}) };
        savedAnswers[group] = { ...(savedAnswers[group] || {}), [answerKey]: String(value).slice(0, 1000) };
        chrome.storage.local.set({ savedAnswers });
      });
    } catch (e) { /* local persistence is best effort; page filling still works */ }
  }

  function classify(fields, profile) {
    const plan = [];
    const used = new Set();
    const accountIntent = accountFormIntent();
    for (const f of fields) {
      const h = hints(f);
      let matched = null;
      const group = fieldGroup(f);
      const answerKey = fieldAnswerKey(f);

      if (accountIntent && (f.autocomplete === 'one-time-code' || /invite code|invitation code|access code/.test(norm(h)))) {
        plan.push({ f, value: '', kind: 'skip-unmapped', mapKey: 'inviteCode', group, answerKey });
        continue;
      }

      // EEO self-identification sections are never auto-filled, whatever the
      // widget type (text follow-ups like "describe your disability" included).
      if (EEO_RE.test(h)) {
        plan.push({ f, value: '', kind: 'skip-unmapped', mapKey: 'eeo_self_identification', group, answerKey });
        continue;
      }

      if (f.tag === 'textarea') {
        matched = TEXTAREA_RULES.find((r) => matchRule(h, r.pats));
        if (matched && profile[matched.key]) {
          plan.push({ f, value: profile[matched.key], kind: 'text', source: matched.key, group, answerKey });
          used.add(f);
        } else if (matched) {
          plan.push({ f, value: '', kind: 'skip-unmapped', mapKey: matched.key, group, answerKey });
        }
        continue;
      }

      if (f.tag === 'select') {
        continue; // handled in fill phase via smart select
      }

      if (f.type === 'checkbox') {
        continue; // consent boxes: never auto-tick without the user asking
      }

      // Passwords and other credential fields are never profile data. Stop
      // before contextual matching so a surrounding "Email" label cannot
      // cause a password input to inherit the email profile value.
      if (f.type === 'password') {
        const credentialKind = credentialFieldKind(f);
        plan.push({ f, value: '', kind: credentialKind === 'new' && localAccountOrigin() && accountIntent !== 'login' ? 'credential' : 'skip-unmapped', mapKey: credentialKind === 'current' ? 'currentPassword' : 'credentials', credentialKind, group, answerKey });
        continue;
      }

      // Phone sub-fields never receive the full number (split
      // them): an extension box gets only stored extension digits, a country
      // dial-code box gets "+1". Unstored parts ask in the panel — no guess.
      const strongH = [f.label, f.name, f.id, f.ph].map(norm).filter(Boolean).join(' | ');
      if (/\bext\b|\bextension\b/.test(strongH)) {
        const ext = String(profile.phoneExt || '').trim();
        if (ext) { plan.push({ f, value: ext, kind: 'text', source: 'phoneExt', group, answerKey }); used.add(f); }
        else plan.push({ f, value: '', kind: 'skip-unmapped', mapKey: 'phoneExtension', group, answerKey });
        continue;
      }
      if (/\bcountry\b/.test(strongH) && (/\bcode\b/.test(strongH) || /\bdial\b/.test(strongH))) {
        const dial = { us: '+1', usa: '+1' }[norm(profile.countryAbbr || profile.country)];
        if (dial) { plan.push({ f, value: dial, kind: 'text', source: 'countryAbbr', group, answerKey }); used.add(f); }
        else plan.push({ f, value: '', kind: 'skip-unmapped', mapKey: 'phoneCountryCode', group, answerKey });
        continue;
      }

      // Type shortcuts read STRONG hints only — a page-context mention of
      // "email"/"phone" must not capture an unrelated field.
      if (f.type === 'email' || matchRule(strongH, ['email'])) {
        if (profile.email) { plan.push({ f, value: profile.email, kind: 'text', source: 'email', group, answerKey }); used.add(f); }
        continue;
      }
      if (f.type === 'tel' || matchRule(strongH, ['phone', 'mobile', 'cell', 'telephone'])) {
        if (profile.phone) { plan.push({ f, value: profile.phone, kind: 'text', source: 'phone', group, answerKey }); used.add(f); }
        continue;
      }
      if (f.type === 'url' && profile.website) {
        plan.push({ f, value: profile.website, kind: 'text', source: 'website', group, answerKey }); used.add(f); continue;
      }

      // Two-pass keyword matching with hint tiers (see bestRule above).
      const rule = bestRule(f);
      if (rule) {
        const v = pickProfileValue(rule.key, profile);
        if (v) { plan.push({ f, value: v, kind: 'text', source: rule.key, group, answerKey }); used.add(f); }
        else plan.push({ f, value: '', kind: 'skip-unmapped', mapKey: rule.key, group, answerKey });
        matched = rule;
      }
      if (!matched && (f.type === 'text' || f.type === '')) {
        plan.push({ f, value: '', kind: 'unknown', group, answerKey });
      }
    }
    return { plan, used };
  }

  // ---------- filling ----------

  function setNativeValue(el, value) {
    const proto =
      el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  // React/Vue apps ignore native setters unless we poke the framework too.
  function reactSafeFill(el, value) {
    const tracker = el._valueTracker;
    if (tracker) tracker.setValue(String(el.value ?? ''));
    setNativeValue(el, value);
    if (String(el.value ?? '') !== String(value)) {
      // Some controlled widgets reject one native setter event. Use a bounded
      // typing-style fallback so those widgets receive key/input/change
      // events without guessing or bypassing the page's own controls.
      el.focus?.();
      const text = String(value);
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, '');
      for (const character of text.slice(0, 1000)) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: character, bubbles: true }));
        setter.call(el, String(el.value || '') + character);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: character, inputType: 'insertText' }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: character, bubbles: true }));
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur?.();
    }
  }

  function fillSelect(sel, value, profile) {
    // Placeholder options are never valid answers (from the
    // blacklist: "Make a selection", "Please Select", "Loading...", etc.)
    const PLACEHOLDER_RE = /^(make a selection|please select|select\b|choose\b|pick one|no results|loading|searching|month$|year$)/;
    const opts = Array.from(sel.options)
      .filter((x) => meaningfulSelectOption(x, PLACEHOLDER_RE))
      .map((o) => ({
        o,
        t: norm(o.textContent),
        v: norm(o.value)
      }));
    if (sel.multiple) return false;
    const target = norm(value);
    if (!target) return false;

    let hit =
      opts.find((x) => x.t === target || x.v === target) ||
      opts.find((x) => x.t.startsWith(target) || x.v === target) ||
      opts.find((x) => x.t.includes(target) || x.v.includes(target));

    // state/country: try full name <-> abbreviation both ways using profile extras
    if (!hit && (profile.stateAbbr || profile.countryAbbr)) {
      const abbrs = [profile.stateAbbr, profile.countryAbbr].filter(Boolean).map(norm);
      hit = opts.find((x) => abbrs.includes(x.t) || abbrs.includes(x.v));
    }
    if (!hit && /state/.test(hints({ label: sel.name, id: sel.id, ph: '', name: sel.name, id2: '' }))) {
      // two-letter code fallback
      const code = norm(value).replace(/[^a-z]/g, '').slice(0, 2);
      if (code.length === 2) hit = opts.find((x) => x.t === code || x.v === code);
    }
    if (!hit) return false;
    if (sel.value === hit.o.value) return true;
    sel.value = hit.o.value;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function meaningfulSelectOption(option, placeholderRe) {
    const value = String(option?.value || '').trim();
    const text = String(option?.textContent || '').trim();
    if (!value || !text) return false;
    if (placeholderRe.test(norm(text))) return false;
    // Several ATS date controls use value="0" for their visually blank
    // placeholder. It is not a completed month/year selection.
    if (/^(?:0|-1)$/.test(value) && /^(?:0|month|year)$/i.test(text)) return false;
    return true;
  }

  function selectedSelectOption(sel) {
    const option = sel?.options?.[sel.selectedIndex];
    const placeholderRe = /^(make a selection|please select|select\b|choose\b|pick one|no results|loading|searching|month$|year$)/;
    return meaningfulSelectOption(option, placeholderRe) ? option : null;
  }

  // ---------- yes/no radio groups ----------
    // Safety model:
  //  1. EEO/demographic questions are NEVER auto-answered (disclosure, not evidence).
  //  2. A group is only clicked when its question maps to an explicit stored
  //     answer. Question phrasing inverts truth ("Are you authorized?" vs "Do
  //     you need sponsorship?") so a bare yes/no is never guessed.
  //  3. Each option's own label must agree with the intended answer before the
  //     click ("Yes"/"No" alone is not enough unless the question is decisive).
  const EEO_RE = /eeo|equal employment|self identif|voluntary|demographic|diversity|gender|race|ethnic|hispanic|lgbtq?|sexual orientation|transgender|veteran status detail|disability/i;

  // [questionPattern, profileKey] — every ApplyPilot screening key shares the
  // question's polarity (requiresSponsorship:false ⇒ answer "No" to "do you
  // require sponsorship"), so no inversion is applied. If a future key ever
  // reads opposite to its question, flip the answer here explicitly.
  const RADIO_RULES = [
    [/sponsor|visa|immigration/, 'requiresSponsorship'],
    [/work.?authoriz|right to work|legally authorized|authorized to work/, 'workAuth'],
    [/veteran/, 'veteran'],
    [/relocat/, 'relocate'],
    [/over (18|21)|are you (18|21)/, 'over18']
  ];

  // Shared polarity word lists — used by the auto-filler AND by the panel's
  // manual Yes/No buttons so both always pick the same way.
  const YES_WORDS = ['yes', 'true', 'authorized', 'eligible', 'citizen', 'do not require', "don't require", 'does not require'];
  const NO_WORDS = ['no', 'false', 'require sponsorship', 'requires sponsorship', 'need sponsorship', 'not authorized'];

  function radioOptionText(r) {
    return [
      r.value,
      r.labels && r.labels[0] && r.labels[0].textContent,
      r.closest('label') && r.closest('label').textContent,
      r.parentElement && r.parentElement.textContent
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
  }

  function questionForGroup(groupName) {
    // Locate the group's first radio without CSS.escape (jsdom-safe).
    let any = null;
    for (const r of document.querySelectorAll('input[type="radio"]')) {
      if (r.name === groupName) { any = r; break; }
    }
    if (!any) return '';
    // Collect question text: programmatic label, then up to 4 ancestor levels,
    // grabbing up to 3 previous siblings at each level (catches the common
    // "<div class=question>…?</div><label><input…></label>" shape).
    // textContent throughout so jsdom/headless DOMs behave like Chrome.
    const parts = [];
    parts.push(labelFor(any));
    let node = any.parentElement;
    for (let lvl = 0; lvl < 4 && node && node !== document.body; lvl++) {
      if (node.tagName === 'LABEL') parts.push(node.textContent);
      let sib = node.previousElementSibling;
      for (let s = 0; s < 3 && sib; s++) {
        const t = (sib.textContent || '').trim();
        if (t) parts.push(t);
        sib = sib.previousElementSibling;
      }
      node = node.parentElement;
    }
    parts.push(questionContext(any));
    // Drop option-label noise ("Y", "Yes", "No", "Y Yes") and duplicates so
    // the question shown in the panel reads as the QUESTION — not the answer
    // buttons sitting under it. Longest fragment leads.
    const seen = new Set();
    const clean = [];
    for (let raw of parts) {
      let t = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      if (/^(?:(?:y|n|yes|no|true|false)[\s,.!?]*)+$/i.test(t)) continue;
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      clean.push(t);
    }
    clean.sort((a, b) => b.length - a.length);
    return clean.join(' | ').slice(0, 400);
  }

  // Returns 'filled' | 'undecided' | 'skipped'
  function fillRadioGroup(groupName, profile, report) {
    const q = questionForGroup(groupName);
    if (!q.trim()) return 'undecided';
    if (EEO_RE.test(q)) {
      report.eeo.push((q.match(/[^|]+/) || ['EEO question'])[0].trim().slice(0, 60));
      return 'skipped';
    }
    const radios = Array.from(
      document.querySelectorAll(`input[type=radio][name="${CSS.escape(groupName)}"]`)
    );
    const existing = radios.find((radio) => radio.checked);
    if (existing) {
      report.filled.push({ label: ('radio: ' + q).slice(0, 90), value: radioOptionText(existing), source: 'already on page', group: fieldGroup({ label: q, ctx: q }) });
      return 'filled';
    }
    let rule = null;
    for (const r of RADIO_RULES) {
      if (r[0].test(q)) { rule = r; break; }
    }
    if (!rule) {
      report.unmapped.push({ label: q.slice(0, 90), key: null, radioName: groupName, group: fieldGroup({ label: q, ctx: q }), answerKey: norm(q).slice(0, 120) });
      return 'undecided';
    }
    const [, key, invert] = rule;
    const wantTruthy = invert ? !profile[key] : !!profile[key];
    if (profile[key] === undefined || profile[key] === null) {
      report.unmapped.push({ label: q.slice(0, 90), key, radioName: groupName, group: fieldGroup({ label: q, ctx: q }), answerKey: norm(q).slice(0, 120) });
      return 'undecided';
    }
    const YES = YES_WORDS;
    const NO = NO_WORDS;
    let target = null;
    for (const r of radios) {
      const t = radioOptionText(r);
      const yesHit = YES.some((w) => t.includes(w));
      const noHit = NO.some((w) => t.includes(w));
      // decisive: exactly one polarity matches AND no word of the opposite one
      const decisive = wantTruthy ? yesHit && !noHit : noHit && !yesHit;
      if (decisive) { target = r; break; }
    }
    // Bare Yes/No pairs: with only two options, pick by position once the
    // question matched a rule and the two labels disagree on polarity.
    if (!target && radios.length === 2) {
      const texts = radios.map(radioOptionText);
      const aYes = YES.some((w) => texts[0].includes(w)) && !NO.some((w) => texts[0].includes(w));
      const bYes = YES.some((w) => texts[1].includes(w)) && !NO.some((w) => texts[1].includes(w));
      if (aYes !== bYes) target = wantTruthy ? radios[aYes ? 0 : 1] : radios[bYes ? 0 : 1];
    }
    if (!target) {
      report.unmapped.push({ label: q.slice(0, 90), key, radioName: groupName, group: fieldGroup({ label: q, ctx: q }), answerKey: norm(q).slice(0, 120) });
      return 'undecided';
    }
    target.click();
    report.filled.push({ label: ('radio: ' + q).slice(0, 90), value: wantTruthy ? 'Yes' : 'No', source: key || 'saved profile', group: fieldGroup({ label: q, ctx: q }) });
    return 'filled';
  }

  function fillAllRadioGroups(profile, report) {
    const names = [];
    document
      .querySelectorAll('input[type=radio]')
      .forEach((r) => { if (!names.includes(r.name)) names.push(r.name); });
    for (const name of names) {
      try { fillRadioGroup(name, profile, report); } catch (e) { /* keep going */ }
    }
  }

  async function autofill(profile) {
    const fields = discover();
    const { plan } = classify(fields, profile);
    const stored = await readSavedAnswers();
    const filled = [];
    const unmapped = [];
    const eeo = [];
    let generatedPassword = '';
    if (plan.some((item) => item.kind === 'credential')) generatedPassword = await localSyntheticPassword();

    for (const item of plan) {
      const { f, value, kind } = item;
      if (kind === 'credential') {
        if (!generatedPassword) unmapped.push({ label: f.label || f.name || 'Create password', key: 'generatedCredential', group: item.group, answerKey: item.answerKey, el: f.el, sel: selFor(f.el) });
        else {
          reactSafeFill(f.el, generatedPassword);
          filled.push({ label: (f.label || f.name || 'Create password').slice(0, 60), value: 'generated local credential', source: 'synthetic account credential', group: 'credentials' });
        }
        continue;
      }
      if (kind !== 'text') {
        const remembered = item.group && item.answerKey && stored[item.group]?.[item.answerKey];
        if (remembered) {
          reactSafeFill(f.el, remembered);
          filled.push({ label: (f.label || f.name || 'field').slice(0, 60), value: remembered, source: 'saved application answer', group: item.group });
        } else if (String(f.el.value || '').trim()) {
          filled.push({ label: (f.label || f.name || 'field').slice(0, 60), value: f.el.value, source: 'already on page', group: item.group });
        } else if (kind === 'skip-unmapped') unmapped.push({ label: f.label || f.name || '(field)', key: item.mapKey, group: item.group, answerKey: item.answerKey, el: f.el, sel: selFor(f.el) });
        else if (kind === 'unknown') unmapped.push({ label: f.label || f.name || '(field)', key: null, group: item.group, answerKey: item.answerKey, el: f.el, sel: selFor(f.el) });
        continue;
      }
      try {
        if (String(f.el.value || '').trim()) {
          filled.push({ label: (f.label || f.name || f.ph || 'field').slice(0, 60), value: f.el.value, source: 'already on page', group: item.group });
          continue;
        }
        reactSafeFill(f.el, value);
        filled.push({ label: (f.label || f.name || f.ph || 'field').slice(0, 60), value, source: item.source || 'saved profile', group: item.group });
      } catch (e) {
        /* keep going */
      }
    }

    // native <select>s
    document.querySelectorAll('select:not([disabled])').forEach((sel) => {
      if (!isVisible(sel) || sel.multiple) return;
      const probe = { label: labelFor(sel), name: sel.name, id: sel.id, ph: '', ctx: questionContext(sel) };
      const group = fieldGroup(probe);
      const answerKey = fieldAnswerKey(probe);
      const options = Array.from(sel.options)
        .filter((option) => meaningfulSelectOption(option, /^(make a selection|please select|select\b|choose\b|pick one|no results|loading|searching|month$|year$)/))
        .map((option) => ({ value: option.value, label: (option.textContent || option.value).trim().slice(0, 100) }));
      const label = selectQuestionLabel(probe);
      // EEO dropdowns (gender/race/... self-identification) are never filled.
      if (EEO_RE.test(hints(probe))) {
        eeo.push(label.slice(0, 60));
        return;
      }
      const r = bestRule(probe);
      const selected = selectedSelectOption(sel);
      if (r) {
        const v = pickProfileValue(r.key, profile);
        if (selected) {
          filled.push({ label: label.slice(0, 60), value: selected.textContent || selected.value, source: 'already on page', group });
        } else if (v && fillSelect(sel, v, profile)) {
          filled.push({ label: label.slice(0, 60), value: v, source: r.key, group });
        } else if (v) {
          unmapped.push({ label: label.slice(0, 90), key: r.key, controlType: 'select', options, group, answerKey, el: sel, sel: selFor(sel) });
        }
      } else if (selected) {
        filled.push({ label: label.slice(0, 60), value: selected.textContent || selected.value, source: 'already on page', group });
      } else if (options.length) {
        // Keep unsupported blank dropdowns visible so dates and other
        // user-owned answers are never silently omitted from attention.
        unmapped.push({ label: label.slice(0, 90), key: null, controlType: 'select', options, group, answerKey, el: sel, sel: selFor(sel) });
      }
    });

    // yes/no radio groups (sponsorship, work auth, veteran, ...) with the
    // never-guess safety model; EEO groups land in `eeo` for manual review.
    fillAllRadioGroups(profile, { filled, unmapped, eeo });

    // Attach only the explicitly selected Next Step resume to a clearly
    // labeled resume/CV upload control. Other file inputs remain untouched.
    const resumeInputs = Array.from(document.querySelectorAll('input[type=file]:not([disabled])'))
      .filter((input) => isVisible(input) && /resume|curriculum vitae|\bcv\b/i.test(labelFor(input) + ' ' + questionContext(input)));
    if (resumeInputs.length) {
      try {
        const selected = await new Promise((resolve) => chrome.runtime.sendMessage({ type: 'APPLYPILOT_GET_SELECTED_RESUME' }, resolve));
        if (selected?.resume?.dataBase64 && typeof DataTransfer === 'function') {
          const binary = atob(selected.resume.dataBase64);
          const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
          const file = new File([bytes], selected.resume.fileName, { type: selected.resume.mimeType || 'application/octet-stream', lastModified: Date.parse(selected.resume.updatedAt || '') || Date.now() });
          for (const input of resumeInputs) {
            const transfer = new DataTransfer();
            transfer.items.add(file);
            input.files = transfer.files;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            filled.push({ label: (labelFor(input) || 'Resume upload').slice(0, 60), value: selected.resume.fileName, source: 'selected Next Step resume', group: 'documents' });
          }
        } else if (!selected?.resume && resumeInputs.some((input) => !input.files?.length)) {
          unmapped.push({ label: 'Resume upload', key: 'selectedResume', group: 'documents', answerKey: 'selectedResume' });
        }
      } catch (error) { /* resume retrieval is best effort; keep ordinary fields moving */ }
    }

    return { filledCount: filled.length, filled, unmapped, eeo };
  }

  function selectQuestionLabel(probe) {
    const direct = String(probe.label || probe.name || probe.id || 'dropdown').replace(/\s+/g, ' ').trim();
    const context = String(probe.ctx || '').replace(/\s+/g, ' ').trim();
    if (!context || norm(context) === norm(direct)) return direct;
    const section = classifySection(context);
    if (section === 'education' || section === 'dates') return `${context} — ${direct}`.slice(0, 120);
    return direct;
  }

  function countMatchable(profile) {
    const fields = discover();
    const { plan } = classify(fields, profile);
    return plan.filter((p) => p.kind === 'text').length;
  }

  function pageApplicationInfo() {
    // Best-effort company/role extraction for the tracker.
    let company = '';
    let role = '';
    const ogSite = document.querySelector('meta[property="og:site_name"]');
    if (ogSite) company = ogSite.content || '';
    const t = document.title || '';
    const m =
      t.match(/^\s*(.+?)\s*[-–|]\s*(?:Job|Career|Apply|Position)/i) ||
      t.match(/Apply\s*[-–|]\s*(.+?)\s*$/i);
    role = m ? m[1].trim() : '';
    if (/greenhouse|lever|workday|ashby/i.test(location.href)) {
      const h1 = document.querySelector('h1, .job-title, [data-testid="job-title"]');
      if (h1 && !role) role = h1.textContent.trim().split('\n')[0];
      const c = document.querySelector('.company-name, [data-testid="company-name"]');
      if (c && !company) company = c.textContent.trim();
    }
    if (!company) company = location.hostname.replace(/^www\./, '');
    // Group revisits to one ATS posting despite changing tracking parameters.
    // This stays local tracker metadata and is never sent to a remote service.
    const host = location.hostname.replace(/^www\./, '').toLowerCase();
    const cleanPath = location.pathname.replace(/\/+$/, '');
    const greenhouse = location.href.match(/(?:\/jobs\/|[?&]token=)([A-Za-z0-9_-]+)/i);
    const lever = location.href.match(/\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)(?:[/?#]|$)/i);
    const jobKey = greenhouse?.[1] || (detectBoard() === 'lever' && lever ? `${lever[1]}/${lever[2]}` : cleanPath || '/');
    const localOpportunityId = /^(127\.0\.0\.1|localhost)$/.test(host) ? new URLSearchParams(location.search).get('opportunityId') : '';
    const applicationId = `${detectBoard()}:${host}:${jobKey}${localOpportunityId ? `:${localOpportunityId}` : ''}`.slice(0, 240);
    return { url: location.href, applicationId, company: company.slice(0, 80), role: role.slice(0, 120) };
  }

  function localSyntheticOpportunityId() {
    if (!/^(127\.0\.0\.1|localhost)$/.test(location.hostname) || location.port !== '38742') return '';
    const id = new URLSearchParams(location.search).get('opportunityId') || '';
    return /^[A-Za-z0-9_-]{1,120}$/.test(id) ? id : '';
  }

  let localReviewCheckpointSent = false;
  function recordLocalReviewCheckpoint() {
    if (localReviewCheckpointSent || !localSyntheticOpportunityId()) return;
    localReviewCheckpointSent = true;
    try {
      chrome.runtime.sendMessage({ type: 'APPLYPILOT_RECORD_LOCAL_REVIEW' }, (result) => {
        const status = document.querySelector('#applypilot-panel #ap-status');
        if (!status) return;
        if (chrome.runtime.lastError || !result?.ok) {
          localReviewCheckpointSent = false;
          status.textContent = `Review reached · ${result?.error || chrome.runtime.lastError?.message || 'save failed; retry by returning to review'}`;
        } else {
          status.textContent = 'Review checkpoint saved in Next Step · submit remains manual.';
        }
      });
    } catch (error) {
      localReviewCheckpointSent = false;
      const status = document.querySelector('#applypilot-panel #ap-status');
      if (status) status.textContent = `Review reached · ${String(error.message || error).slice(0, 100)}`;
    }
  }

  function watchLocalSyntheticReview() {
    if (!localSyntheticOpportunityId()) return;
    const check = () => {
      const note = document.querySelector('#review-note');
      if (note && !note.hidden) recordLocalReviewCheckpoint();
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true });
  }

  function watchSyntheticAccountOutcome() {
    if (!localAccountOrigin() || location.port !== '38742' || !/^\/account\//.test(location.pathname)) return;
    const send = () => {
      const text = norm(document.querySelector('#account-status')?.textContent || '');
      if (!text) return;
      const status = /synthetic account created/.test(text) ? 'created' : /account creation failed/.test(text) ? 'failed' : '';
      if (!status || document.documentElement.dataset.applypilotAccountStatus === status) return;
      document.documentElement.dataset.applypilotAccountStatus = status;
      try { chrome.runtime.sendMessage({ type: 'APPLYPILOT_RECORD_SYNTHETIC_ACCOUNT', status }, () => {}); } catch (error) { /* visible page status remains authoritative */ }
    };
    new MutationObserver(send).observe(document.querySelector('#account-status') || document.body, { childList: true, characterData: true, subtree: true });
    send();
  }

  function recoverLocalReviewCheckpoint() {
    if (!localSyntheticOpportunityId()) return;
    try {
      chrome.runtime.sendMessage({ type: 'APPLYPILOT_GET_LOCAL_REVIEW_STATE' }, (result) => {
        const status = document.querySelector('#applypilot-panel #ap-status');
        const resume = document.querySelector('#applypilot-panel #ap-resume-review');
        if (!status || !resume) return;
        if (chrome.runtime.lastError || !result?.ok) {
          if (result?.error) status.textContent = `Checkpoint unavailable · ${result.error}`;
          return;
        }
        if (!result.job?.applicationReviewStartedAt) return;
        resume.hidden = false;
        status.textContent = 'Saved review checkpoint found · refresh recovery is ready.';
        resume.onclick = () => {
          const next = document.querySelector('#next');
          const note = document.querySelector('#review-note');
          if (!next || next.disabled || !note) { status.textContent = 'Review recovery is unavailable on this page. Use the retry route.'; return; }
          next.click();
          resume.hidden = true;
          status.textContent = 'Review checkpoint resumed · submit remains manual.';
        };
      });
    } catch (error) {
      const status = document.querySelector('#applypilot-panel #ap-status');
      if (status) status.textContent = `Checkpoint unavailable · ${String(error.message || error).slice(0, 100)}`;
    }
  }

  // ---------- messaging ----------

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'APPLYPILOT_SET_COLLAPSED') {
      const panel = document.getElementById('applypilot-panel');
      const collapsed = !!msg.collapsed;
      if (panel) {
        const isCollapsed = panel.dataset.collapsed === '1';
        if (isCollapsed !== collapsed) panel.querySelector('#ap-min')?.click();
        sendResponse({ ok: true });
      } else {
        panelCheck().then(() => sendResponse({ ok: true })).catch((error) => sendResponse({ ok: false, error: String(error) }));
      }
      return true;
    }
    if (msg?.type === 'APPLYPILOT_SET_PANEL_VISIBILITY') {
      if (msg.visible === false) removePanel();
      else { lastAutofillKey = ''; panelCheck().then(() => sendResponse({ ok: true })).catch((error) => sendResponse({ ok: false, error: String(error) })); }
      if (msg.visible === false) sendResponse({ ok: true });
      return true;
    }
    if (msg?.type === 'APPLYPILOT_RESCAN') {
      lastAutofillKey = '';
      panelCheck().then(() => sendResponse({ ok: true })).catch((error) => sendResponse({ ok: false, error: String(error) }));
      return true;
    }
    if (msg?.type === 'APPLYPILOT_PING') {
      sendResponse({ ok: true });
      return;
    }
    if (msg?.type === 'APPLYPILOT_COUNT') {
      chrome.storage.local.get(['profile'], ({ profile }) => {
        try {
          const merged = { ...(self.APPLYPILOT_DEFAULT_PROFILE || {}), ...(profile || {}) };
          sendResponse({ ok: true, count: countMatchable(merged) });
        } catch (e) {
          sendResponse({ ok: false, error: String(e) });
        }
      });
      return true;
    }
    if (msg?.type === 'APPLYPILOT_PAGE_STATE') {
      chrome.storage.local.get(['profile', 'settings'], async ({ profile, settings }) => {
        if (settings?.hideBadge) {
          sendResponse({ ok: true, panel: false, count: 0 });
          return;
        }
        const merged = { ...(self.APPLYPILOT_DEFAULT_PROFILE || {}), ...(profile || {}) };
        await panelCheck();
        sendResponse({
          ok: true,
          panel: !!document.getElementById('applypilot-panel'),
          count: countMatchable(merged)
        });
      });
      return true;
    }
    if (msg?.type === 'APPLYPILOT_PAGEINFO') {
      sendResponse({ ok: true, info: pageApplicationInfo() });
      return;
    }
    if (msg?.type === 'APPLYPILOT_FILL') {
      chrome.storage.local.get(['profile'], async ({ profile }) => {
        try {
          const merged = { ...(self.APPLYPILOT_DEFAULT_PROFILE || {}), ...(profile || {}) };
          const res = await autofill(merged);
          sendResponse({ ok: true, ...res, info: pageApplicationInfo() });
        } catch (e) {
          sendResponse({ ok: false, error: String(e) });
        }
      });
      return true;
    }
  });

  // ---------- floating panel (stays open) ----------
  // Job-app pages build their forms with JS after load, so a single check at
  // document_idle usually sees 0 fields and the panel never shows. Watch the
  // DOM (throttled) and inject the panel as soon as fields actually appear.
  // The panel is the whole cockpit: Fill button, Completed list, "needs your
  // input" items with editable answers right in the panel, and a Continue
  // button that drives the page forward.
  let panelCheckTimer = null;
  let cachedProfile = { ...(self.APPLYPILOT_DEFAULT_PROFILE || {}) };
  let lastAutofillKey = '';
  function currentFormKey() {
    return location.href.split('#')[0] + '|' + discover()
      .map((field) => `${field.tag}:${field.type}:${field.label}:${field.name}:${field.id}`)
      .join('|');
  }
  function removePanel() {
    document.getElementById('applypilot-panel')?.remove();
  }
  async function panelCheck() {
    try {
      const { profile, settings } = await chrome.storage.local.get(['profile', 'settings']);
      if (settings?.hideBadge) {
        removePanel();
        return;
      }
      if (window.top !== window) return;
      cachedProfile = { ...(self.APPLYPILOT_DEFAULT_PROFILE || {}), ...(profile || {}) };
      if (!Object.keys(cachedProfile).length) return;
      const fields = discover();
      const n = countMatchable(cachedProfile);
      // Keep the launcher visible on application pages even when a field is
      // blank, custom, or not yet mapped. Hiding the panel when n === 0 made
      // the extension look dead precisely when the user needed review help.
      if (fields.length > 0) {
        injectPanel(n, settings?.panelWidth, settings?.panelCollapsed);
        const formKey = currentFormKey();
        if (n > 0 && formKey !== lastAutofillKey) {
          lastAutofillKey = formKey;
          // Use the same guarded handler as the visible Fill button. This
          // fills supported saved answers only and never advances/submits.
          setTimeout(() => document.querySelector('#ap-fill')?.click(), 0);
        }
      }
    } catch (e) {
      /* storage can throw in odd contexts; never break the host page */
    }
  }
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    const settings = changes.settings.newValue || {};
    if (settings.hideBadge) removePanel();
    else schedulePanelCheck();
  });
  function schedulePanelCheck() {
    if (panelCheckTimer) return;
    panelCheckTimer = setTimeout(() => {
      panelCheckTimer = null;
      panelCheck();
    }, 600);
  }
  function startPanelWatcher() {
    panelCheck();
    let answerTimer = null;
    const scheduleAnswerRecheck = (event) => {
      if (event.target.closest?.('#applypilot-panel')) return;
      clearTimeout(answerTimer);
      answerTimer = setTimeout(() => reconcilePageAnswers('user input'), 80);
    };
    document.addEventListener('input', scheduleAnswerRecheck, true);
    document.addEventListener('change', scheduleAnswerRecheck, true);
    new MutationObserver(schedulePanelCheck).observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  }

  // Find the page's forward/continue control (multi-step applications).
  function findNextButton(panelEl) {
    // This control only advances a multi-step form. Submit/apply/review-and-
    // submit are deliberately excluded because ApplyPilot never auto-submits.
    const FORWARD_RE = /^(next|continue|save and continue|save & continue|save and next|proceed|done)\b/i;
    const BACK_RE = /\b(back|previous|cancel|reset|return)\b/i;
    const candidates = [];
    for (const el of document.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"]')) {
      if (panelEl && panelEl.contains(el)) continue;
      if (!isVisible(el)) continue;
      const label = ((el.value || '') + ' ' + (el.textContent || '')).trim().replace(/\s+/g, ' ');
      if (!label || BACK_RE.test(label)) continue;
      if (!FORWARD_RE.test(label)) continue;
      let score = 0;
      if (el.closest('form')) score += 2;
      if (el.type === 'submit' || el.getAttribute('type') === 'submit') score += 2;
      if (/continue|next/i.test(label)) score += 2; // prefer explicit step-forward wording
      candidates.push({ el, label: label.slice(0, 40), score });
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0] || null;
  }

  // ---------- panel state ----------
  // lastFill holds the most recent autofill report so the panel can render
  // Completed / Needs input / Skipped lists with per-item controls.
  let lastFill = null;

  function pageCompletion(report) {
    if (!report || report.unmapped?.length) return { complete: false, reason: 'Some fields still need your input.' };
    const required = Array.from(document.querySelectorAll(VISIBLE_SEL + ', input[type=checkbox][required], input[type=radio][required]'))
      .filter(isVisible);
    const radioNames = new Set();
    for (const field of required) {
      if (field.type === 'radio') { radioNames.add(field.name); continue; }
      if (field.type === 'checkbox' && !field.checked) return { complete: false, reason: 'A required confirmation remains unchecked.' };
      if (field.tagName === 'SELECT' && !field.value) return { complete: false, reason: 'A required selection remains empty.' };
      if (field.type !== 'checkbox' && !field.value.trim()) return { complete: false, reason: 'A required field remains empty.' };
    }
    for (const name of radioNames) {
      if (!document.querySelector(`input[type="radio"][name="${CSS.escape(name)}"]:checked`)) return { complete: false, reason: 'A required choice remains unanswered.' };
    }
    const next = findNextButton(document.getElementById('applypilot-panel'));
    return next ? { complete: true, next } : { complete: false, reason: 'The page is complete, but no safe Continue control was found.' };
  }

  function updateContinueButton() {
    const p = document.getElementById('applypilot-panel');
    if (!p) return;
    const button = p.querySelector('#ap-next');
    const status = p.querySelector('#ap-status');
    const completion = pageCompletion(lastFill);
    button.hidden = !completion.complete;
    button.disabled = !completion.complete;
    if (completion.complete) {
      button.textContent = `Continue application ▸`;
      if (status && lastFill) status.textContent = '✓ Autofill complete — all supported fields are ready.';
    }
  }

  // Users may answer directly in the ATS instead of using the panel. Recheck
  // unresolved controls after page events so the attention list stays truthful.
  function reconcilePageAnswers(source = 'user input') {
    if (!lastFill?.unmapped?.length) return;
    let changed = false;
    for (let i = lastFill.unmapped.length - 1; i >= 0; i--) {
      const u = lastFill.unmapped[i];
      const radios = u.radioName
        ? Array.from(document.querySelectorAll('input[type="radio"]')).filter((r) => r.name === u.radioName)
        : [];
      const el = u.el && document.contains(u.el) ? u.el : (u.sel ? document.querySelector(u.sel) : null);
      const selected = radios.find((r) => r.checked);
      const value = selected ? radioOptionText(selected) : String(el?.value || '').trim();
      if (!value) continue;
      lastFill.unmapped.splice(i, 1);
      lastFill.filled.push({ label: String(u.label || 'field').slice(0, 60), value: String(value).slice(0, 1000), source, group: u.group || '' });
      rememberAnswer(u.group, u.answerKey || norm(u.label), value);
      changed = true;
    }
    if (changed) {
      renderLists();
      updateContinueButton();
    }
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  const LIGHTHOUSE_API = 'http://127.0.0.1:8787/api/organization/';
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
    const response = await fetch(`${LIGHTHOUSE_API}participant/documents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionToken }) });
    const documents = await response.json();
    if (!response.ok) throw new Error(documents.error || 'Could not load Next Step resumes.');
    return Array.isArray(documents) ? documents : documents.documents || [];
  }
  async function renderAccountControls(panel) {
    const box = panel?.querySelector('#ap-account');
    if (!box) return;
    const { lighthouseSession, selectedResumeId } = await chrome.storage.local.get(['lighthouseSession', 'selectedResumeId']);
    if (!lighthouseSession?.token) {
      box.innerHTML = '<div style="font-size:11px;font-weight:700;margin-bottom:5px">Next Step account</div>' +
        '<input id="ap-login-email" type="email" placeholder="Email" style="width:100%;box-sizing:border-box;padding:7px;margin-bottom:5px;border:1px solid #374151;border-radius:6px;background:#1f2937;color:#f9fafb;font:11px system-ui,sans-serif">' +
        '<input id="ap-login-password" type="password" placeholder="Password" style="width:100%;box-sizing:border-box;padding:7px;margin-bottom:5px;border:1px solid #374151;border-radius:6px;background:#1f2937;color:#f9fafb;font:11px system-ui,sans-serif">' +
        '<button id="ap-login" style="width:100%;padding:7px;border:0;border-radius:6px;background:#374151;color:#fff;font-weight:700;cursor:pointer">Log in to Next Step</button>' +
        '<div id="ap-account-status" style="font-size:10px;opacity:.7;margin-top:5px"></div>';
      box.querySelector('#ap-login').addEventListener('click', async () => {
        const email = box.querySelector('#ap-login-email').value.trim();
        const password = box.querySelector('#ap-login-password').value;
        const status = box.querySelector('#ap-account-status');
        if (!email || !password) { status.textContent = 'Enter your email and password.'; return; }
        status.textContent = 'Signing in…';
        try {
          const response = await fetch(`${LIGHTHOUSE_API}participant/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Next Step login failed.');
          await chrome.storage.local.set({ lighthouseSession: { token: result.token, participantId: result.participant.id, organizationId: result.organization.id, organizationName: result.organization.name, email: result.participant.email, signedInAt: new Date().toISOString() } });
          await renderAccountControls(panel);
        } catch (error) { status.textContent = String(error.message || error); }
      });
      return;
    }
    box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;font-weight:700"><span>Next Step account</span><button id="ap-logout" style="padding:3px 6px;border:1px solid #6b7280;border-radius:5px;background:transparent;color:#d1d5db;font-size:10px;cursor:pointer">Log out</button></div>' +
      `<div style="font-size:10px;opacity:.7;margin:3px 0 5px">${esc(lighthouseSession.organizationName || lighthouseSession.email || 'Signed in')}</div>` +
      '<label for="ap-resume-select" style="display:block;font-size:11px;font-weight:700;margin:7px 0 4px">Resume for this application</label>' +
      '<select id="ap-resume-select" style="width:100%;padding:7px;border:1px solid #374151;border-radius:6px;background:#1f2937;color:#f9fafb;font:11px system-ui,sans-serif"><option>Loading resumes…</option></select>' +
      '<div id="ap-account-status" style="font-size:10px;opacity:.7;margin-top:5px"></div>';
    box.querySelector('#ap-logout').addEventListener('click', async () => {
      await chrome.storage.local.remove(['lighthouseSession', 'selectedResumeId']);
      await renderAccountControls(panel);
    });
    const select = box.querySelector('#ap-resume-select');
    try {
      const documents = await loadParticipantDocuments(lighthouseSession.token);
      const resumes = documents.filter((doc) => doc.documentType === 'resume');
      select.replaceChildren(new Option(resumes.length ? 'Choose a resume…' : 'No uploaded resumes found', ''));
      for (const resume of resumes) select.append(new Option(resume.fileName, resume.id));
      select.value = resumes.some((resume) => resume.id === selectedResumeId) ? selectedResumeId : '';
      if (selectedResumeId && !select.value) await chrome.storage.local.set({ selectedResumeId: '' });
      box.querySelector('#ap-account-status').textContent = resumes.length ? 'Selected resume is used for uploads and AI context.' : 'Upload a resume in Next Step first.';
      select.addEventListener('change', () => chrome.storage.local.set({ selectedResumeId: select.value || '' }));
    } catch (error) {
      select.replaceChildren(new Option('Could not load resumes', ''));
      box.querySelector('#ap-account-status').textContent = String(error.message || error);
    }
  }

  function injectPanel(n, savedWidth, savedCollapsed) {
    let p = document.getElementById('applypilot-panel');
    if (p) {
      const c = p.querySelector('#ap-count');
      const t = lastFill ? '' : (n > 0 ? `${n} fields ready` : 'Application fields detected');
      if (c && t && c.textContent !== t) c.textContent = t; // write only on change so the watcher never re-triggers itself
      // Repair panels left by an older content-script instance in a mixed
      // state: a wide panel with its body hidden is unusable and looks blank.
      const body = p.querySelector('#ap-body');
      const compactPanel = p.dataset.collapsed === '1' || parseFloat(p.style.width) <= 80;
      if (body?.style.display === 'none' && !compactPanel) {
        body.style.display = '';
        delete p.dataset.collapsed;
        p.querySelector('#ap-min').textContent = '›';
        p.querySelector('#ap-min').title = 'Collapse';
        try {
          chrome.storage.local.get(['settings'], ({ settings }) => {
            chrome.storage.local.set({ settings: { ...(settings || {}), panelCollapsed: false } });
          });
        } catch (e) { /* UI repair still succeeds if storage is unavailable */ }
      }
      return;
    }
    // Docked side panel: full height of the browser window, pinned to the
    // right edge, sharing the window like DevTools. The user drags the left
    // edge to set the width; it is remembered across pages via settings.
    const MIN_W = 280;
    const MAX_W = 640;
    const DEF_W = 380;
    let width = Math.min(MAX_W, Math.max(MIN_W, Number(savedWidth) || DEF_W));
    const accountIntent = accountFormIntent();

    p = document.createElement('div');
    p.id = 'applypilot-panel';
    p.style.cssText =
      'position:fixed;top:0;right:0;bottom:0;z-index:2147483647;background:#111827;color:#f9fafb;' +
      'width:' + width + 'px;height:100vh;margin:0;border-radius:0;padding:12px;box-sizing:border-box;overflow:hidden;display:flex;flex-direction:column;' +
      'font-family:system-ui,sans-serif;font-size:13px;line-height:1.4;box-shadow:-4px 0 24px rgba(0,0,0,.35);user-select:none;';
    p.innerHTML =
      '<div id="ap-resize" title="Drag to resize" style="position:absolute;left:0;top:0;width:7px;height:100%;cursor:ew-resize;background:transparent"></div>' +
      '<div id="ap-head" style="display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-bottom:10px;flex:0 0 auto;min-width:0">' +
      '<span id="ap-brand" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">⚡ ApplyPilot</span>' +
      '<span id="ap-min" title="Collapse" style="cursor:pointer;opacity:.7;padding:0 8px;font-size:16px">›</span>' +
      '</div>' +
       '<div id="ap-body" style="display:flex;flex-direction:column;min-height:0;flex:1 1 auto">' +
      '<div id="ap-account" style="padding-bottom:9px;margin-bottom:9px;border-bottom:1px solid #374151;flex:0 0 auto"></div>' +
      '<div id="ap-count" style="opacity:.75;margin-bottom:10px;flex:0 0 auto"></div>' +
      `<button id="ap-fill" style="width:100%;margin-bottom:6px;padding:10px;border:0;border-radius:8px;background:#6d28d9;color:#fff;font-weight:700;font-size:13.5px;cursor:pointer">⚡ ${accountIntent ? 'Prepare account fields' : 'Fill application'}</button>` +
      '<div id="ap-status" style="font-size:12px;line-height:1.35;opacity:.9;margin-bottom:6px;flex:0 0 auto"></div>' +
      '<button id="ap-resume-review" hidden style="width:100%;margin-bottom:6px;padding:9px;border:1px solid #67e8f9;border-radius:8px;background:#164e63;color:#ecfeff;font-weight:700;font-size:12px;cursor:pointer">↻ Resume review checkpoint</button>' +
      '<div id="ap-lists" style="overflow-y:auto;min-height:0;flex:1 1 auto;margin-bottom:8px;padding-right:2px"></div>' +
      '<button id="ap-next" hidden disabled style="width:100%;padding:11px;border:0;border-radius:8px;background:#22c1dc;color:#fff;font-weight:700;font-size:13.5px;cursor:pointer;flex:0 0 auto">Continue application ▸</button>' +
      '</div>';
    p.querySelector('#ap-count').textContent = n > 0
      ? `${n} fields ready`
      : 'Application fields detected';

    if (savedCollapsed) {
      p.dataset.collapsed = '1';
      p.style.width = '56px';
      p.querySelector('#ap-body').style.display = 'none';
    }
    syncMinGlyph();

    function syncMinGlyph() {
      const m = p.querySelector('#ap-min');
      const brand = p.querySelector('#ap-brand');
      const head = p.querySelector('#ap-head');
      if (p.dataset.collapsed === '1') {
        // Collapsed mode is a small floating launcher, not a full-height dock.
        p.style.top = '50%';
        p.style.bottom = 'auto';
        p.style.width = '52px';
        p.style.height = '52px';
        p.style.padding = '0';
        p.style.borderRadius = '14px 0 0 14px';
        p.style.background = 'transparent';
        p.style.boxShadow = 'none';
        p.style.overflow = 'visible';
        p.style.transform = 'translateY(-50%)';
        head.style.justifyContent = 'center';
        head.style.width = '52px';
        head.style.height = '52px';
        head.style.marginBottom = '0';
        m.style.position = 'absolute';
        m.style.inset = '0';
        m.style.padding = '0';
        m.style.opacity = '0';
        brand.textContent = '⚡';
        brand.title = 'Expand ApplyPilot';
        brand.style.fontSize = '25px';
        brand.style.color = '#7c3aed';
        brand.style.textShadow = '0 1px 5px rgba(0,0,0,.45)';
        m.textContent = '';
        m.title = 'Expand';
      } else {
        p.style.padding = '12px';
        p.style.top = '0';
        p.style.bottom = '0';
        p.style.width = width + 'px';
        p.style.height = '100vh';
        p.style.borderRadius = '0';
        p.style.background = '#111827';
        p.style.boxShadow = '-4px 0 24px rgba(0,0,0,.35)';
        p.style.overflow = 'hidden';
        p.style.transform = 'none';
        head.style.justifyContent = 'space-between';
        head.style.width = '';
        head.style.height = '';
        head.style.marginBottom = '10px';
        m.style.position = '';
        m.style.inset = '';
        m.style.padding = '0 8px';
        m.style.opacity = '.7';
        brand.textContent = '⚡ ApplyPilot';
        brand.title = '';
        brand.style.fontSize = '';
        brand.style.color = '';
        brand.style.textShadow = '';
        m.textContent = '›';
        m.title = 'Collapse';
      }
    }

    // Collapse/expand. Collapsed is remembered too, so a fresh page doesn't
    // pop the big panel back open over the user's preference.
    function setCollapsed(collapse) {
      p.querySelector('#ap-body').style.display = collapse ? 'none' : '';
      if (collapse) {
        p.dataset.collapsed = '1';
        p.style.width = '52px';
      } else {
        delete p.dataset.collapsed;
        p.style.width = width + 'px';
      }
      syncMinGlyph();
      try {
        chrome.storage.local.get(['settings'], ({ settings }) => {
          chrome.storage.local.set({ settings: { ...(settings || {}), panelCollapsed: collapse } });
        });
      } catch (e) { /* storage unavailable; UI still works */ }
    }
    p.querySelector('#ap-min').addEventListener('click', () => {
      setCollapsed(p.dataset.collapsed !== '1');
    });

    // Drag-to-resize: invisible strip on the panel's left edge. While
    // dragging, width tracks (viewport − cursor X) since we're right-docked.
    const grip = p.querySelector('#ap-resize');
    let dragging = false;
    grip.addEventListener('mousedown', (e) => {
      dragging = true;
      e.preventDefault();
    });
    grip.addEventListener('mouseenter', () => { grip.style.background = 'rgba(109,40,217,.55)'; });
    grip.addEventListener('mouseleave', () => { grip.style.background = 'transparent'; });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      width = Math.round(Math.min(MAX_W, Math.max(MIN_W, window.innerWidth - e.clientX)));
      p.style.width = width + 'px';
      e.preventDefault();
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      try {
        chrome.storage.local.get(['settings'], ({ settings }) => {
          chrome.storage.local.set({ settings: { ...(settings || {}), panelWidth: width } });
        });
      } catch (e) { /* ignore */ }
    });

    p.querySelector('#ap-fill').addEventListener('click', async () => {
      const btn = p.querySelector('#ap-fill');
      const status = p.querySelector('#ap-status');
      btn.disabled = true;
      status.textContent = 'Filling…';
      try {
        const { profile } = await chrome.storage.local.get(['profile']);
        cachedProfile = { ...(self.APPLYPILOT_DEFAULT_PROFILE || {}), ...(profile || {}) };
        const res = await autofill(cachedProfile);
        lastFill = res;
        renderLists();
        updateContinueButton();
        try { chrome.runtime.sendMessage({ type: 'APPLYPILOT_FILL_AND_LOG' }, () => {}); } catch (e) { /* ignore */ }
        const unmN = (res.unmapped || []).length;
        const eeoN = (res.eeo || []).length;
        status.textContent =
          `✓ Filled ${res.filledCount}` +
          (unmN ? ` · ${unmN} need your input` : '') +
          (eeoN ? ` · ${eeoN} skipped (private)` : '');
      } catch (e) {
        status.textContent = 'Error: ' + String(e).slice(0, 80);
      }
      btn.disabled = false;
    });

    p.querySelector('#ap-next').addEventListener('click', () => {
      const status = p.querySelector('#ap-status');
      const hit = findNextButton(p);
      if (hit && !hit.el.disabled) {
        status.textContent = `→ ${hit.label}`;
        hit.el.click();
      } else {
        status.textContent = 'Complete the supported fields before continuing.';
      }
    });

    document.documentElement.appendChild(p);
    renderAccountControls(p).catch(() => {});
    watchLocalSyntheticReview();
    watchSyntheticAccountOutcome();
    recoverLocalReviewCheckpoint();
  }

  // ---------- panel lists ----------
  // Render Completed / Needs your input / Skipped (private) with per-item
  // controls. "Needs input" items get an editable box wired straight to the
  // page field (or Yes/No buttons for radio groups) — no page hunting.
  function renderLists() {
    const p = document.getElementById('applypilot-panel');
    if (!p || !lastFill) return;
    const box = p.querySelector('#ap-lists');
    if (!box) return;
    const count = p.querySelector('#ap-count');
    if (count) count.textContent = '';

    let html = '';

    if (lastFill.filled?.length) {
      html += '<div style="font-weight:700;margin:2px 0 4px">✓ Completed (' + lastFill.filled.length + ')</div>';
      for (const it of lastFill.filled) {
        html +=
          '<div style="display:flex;gap:6px;margin-bottom:3px;align-items:baseline">' +
          '<span style="color:#34d399;flex:0 0 auto">✔</span>' +
          '<span style="flex:1;min-width:0"><b>' + esc(it.label) + '</b>' +
            (it.value
              ? ' <span style="opacity:.6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:inline-block;max-width:100%;vertical-align:bottom">' +
              esc(String(it.value).slice(0, 60)) +
              '</span>'
            : '') +
          ' <small style="opacity:.55">from ' + esc(it.source || 'saved profile') +
          (it.group === 'work_history' ? ' · Work history group' : '') + '</small>' +
          '</span></div>';
      }
    }

    if (lastFill.unmapped?.length) {
      html += '<div style="font-weight:700;margin:8px 0 4px;color:#fbbf24">⚠ Needs your input (' + lastFill.unmapped.length + ')</div>';
      const groups = {};
      for (const item of lastFill.unmapped) if (item.group) groups[item.group] = (groups[item.group] || 0) + 1;
      for (const [group, total] of Object.entries(groups)) {
        const title = group === 'work_history' ? 'Work history' : group.replace(/_/g, ' ');
        html += '<div style="font-size:11px;margin:-1px 0 6px;color:#fbbf24;opacity:.85">' + esc(title) + ' group · ' + total + ' field' + (total === 1 ? '' : 's') + '</div>';
      }
      for (let i = 0; i < lastFill.unmapped.length; i++) {
        const u = lastFill.unmapped[i];
        if (u.radioName) {
          html +=
            '<div class="ap-need" style="margin-bottom:6px;padding:6px;border:1px solid #374151;border-radius:8px">' +
            '<div style="margin-bottom:5px;font-weight:700;color:#f9fafb;line-height:1.35">' + esc(u.label) + '</div>' +
            '<button class="ap-yes" data-i="' + i + '" style="margin-right:6px;padding:4px 12px;border:0;border-radius:6px;background:#065f46;color:#fff;font-weight:700;cursor:pointer">Yes</button>' +
            '<button class="ap-no" data-i="' + i + '" style="padding:4px 12px;border:0;border-radius:6px;background:#7f1d1d;color:#fff;font-weight:700;cursor:pointer">No</button>' +
            '</div>';
        } else {
          const control = u.controlType === 'select'
            ? '<select class="ap-select" data-i="' + i + '" style="width:100%;box-sizing:border-box;padding:6px;border:1px solid #4b5563;border-radius:6px;background:#1f2937;color:#f9fafb;font-family:inherit;font-size:12.5px">' +
              '<option value="">Choose an answer…</option>' +
              (u.options || []).map((option) => '<option value="' + esc(option.value) + '">' + esc(option.label) + '</option>').join('')
              + '</select>'
            : '<input class="ap-in" data-i="' + i + '" placeholder="Type answer…" style="width:100%;box-sizing:border-box;padding:6px;border:1px solid #4b5563;border-radius:6px;background:#1f2937;color:#f9fafb;font-family:inherit;font-size:12.5px">';
          html +=
            '<div class="ap-need" style="margin-bottom:6px;padding:6px;border:1px solid #374151;border-radius:8px">' +
            '<div style="margin-bottom:5px;font-weight:700;color:#f9fafb;line-height:1.35">' + esc(u.label) + '</div>' +
            control +
            '<div class="ap-sent" style="font-size:11px;margin-top:3px;color:#34d399;min-height:14px"></div>' +
            '</div>';
        }
      }
    }

    if (lastFill.eeo?.length) {
      html += '<div style="font-weight:700;margin:8px 0 4px;opacity:.7">Skipped — private (' + lastFill.eeo.length + ')</div>';
      for (const e of lastFill.eeo) {
        html += '<div style="margin-bottom:3px;opacity:.7">🔒 ' + esc(typeof e === 'string' ? e : e.label) + '</div>';
      }
    }

    if (!html) html = '<div style="opacity:.6;padding:4px 0 8px">Run a fill to see results here.</div>';
    box.innerHTML = html;

    // text answers: every keystroke lands on the page field immediately —
    // re-finding the field by id/name when the page remounts it — and a live
    // badge shows whether the page ACCEPTED the value, so an answer is never
    // silently dropped (that silence is what forced retyping before).
    const findField = (u) => {
      if (u.el && document.contains(u.el)) return u.el;
      if (u.sel) {
        const found = document.querySelector(u.sel);
        if (found) { u.el = found; return found; }
      }
      return null;
    };
    const commitManualAnswer = (u, value) => {
      const idx = lastFill.unmapped.indexOf(u);
      if (idx < 0 || !String(value || '').trim()) return;
      lastFill.unmapped.splice(idx, 1);
      lastFill.filled.push({
        label: String(u.label || 'field').slice(0, 60),
        value: String(value).slice(0, 1000),
        source: 'user input',
        group: u.group || ''
      });
      rememberAnswer(u.group, u.answerKey || norm(u.label), value);
      renderLists();
      updateContinueButton();
    };
    box.querySelectorAll('input.ap-in').forEach((inp) => {
      const apply = () => {
        const u = lastFill.unmapped[Number(inp.dataset.i)];
        if (!u) return;
        const el = findField(u);
        const badge = inp.parentElement.querySelector('.ap-sent');
        if (!el) {
          if (badge) { badge.textContent = '✗ field not on this page'; badge.style.color = '#f87171'; }
          return;
        }
        reactSafeFill(el, inp.value);
        const landed = el.value === inp.value;
        if (badge) {
          badge.textContent = landed ? '✓ sent to form' : '✗ page rejected it — click the field';
          badge.style.color = landed ? '#34d399' : '#f87171';
        }
      };
      inp.addEventListener('input', apply);
      inp.addEventListener('change', () => {
        apply();
        const u = lastFill.unmapped[Number(inp.dataset.i)];
        const el = u && findField(u);
        if (u && el && el.value === inp.value) commitManualAnswer(u, inp.value);
      });
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          apply();
          const u = lastFill.unmapped[Number(inp.dataset.i)];
          const el = u && findField(u);
          if (u && el && el.value === inp.value) commitManualAnswer(u, inp.value);
        }
      });
    });

    box.querySelectorAll('select.ap-select').forEach((select) => {
      select.addEventListener('change', () => {
        const u = lastFill.unmapped[Number(select.dataset.i)];
        if (!u) return;
        const el = findField(u);
        const badge = select.parentElement.querySelector('.ap-sent');
        if (!el || !select.value) return;
        el.value = select.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        const landed = String(el.value) === String(select.value);
        if (badge) badge.textContent = landed ? '✓ sent to form' : '✗ page rejected it — click the field';
        if (landed) commitManualAnswer(u, el.options?.[el.selectedIndex]?.textContent || select.value);
      });
    });

    // yes/no answers: click picks the option on the page with the same polarity
    // logic the auto-filler uses (shared YES_WORDS/NO_WORDS lists).
    const pickRadio = (u, wantYes) => {
      if (!u.radioName) return false;
      const radios = Array.from(document.querySelectorAll('input[type="radio"]')).filter(
        (r) => r.name === u.radioName
      );
      if (!radios.length) return false;
      const words = wantYes ? YES_WORDS : NO_WORDS;
      const other = wantYes ? NO_WORDS : YES_WORDS;
      for (const r of radios) {
        const t = radioOptionText(r);
        if (words.some((w) => t.includes(w)) && !other.some((w) => t.includes(w))) {
          r.click();
          return true;
        }
      }
      if (radios.length === 2) {
        const t0 = radioOptionText(radios[0]);
        const t1 = radioOptionText(radios[1]);
        const aYes = words.some((w) => t0.includes(w)) && !other.some((w) => t0.includes(w));
        const bYes = words.some((w) => t1.includes(w)) && !other.some((w) => t1.includes(w));
        if (aYes !== bYes) {
          (wantYes === aYes ? radios[0] : radios[1]).click();
          return true;
        }
      }
      return false;
    };
    const answerRadio = (b, wantYes) => {
      const idx = Number(b.dataset.i);
      const u = lastFill.unmapped[idx];
      if (u && pickRadio(u, wantYes)) {
        const label = 'radio: ' + u.label;
        lastFill.unmapped.splice(idx, 1);
        const value = wantYes ? 'Yes' : 'No';
        lastFill.filled.push({ label: label.slice(0, 60), value, source: 'user input', group: u.group || '' });
        rememberAnswer(u.group, u.answerKey || norm(u.label), value);
        renderLists();
        updateContinueButton();
      } else {
        b.textContent = 'not found';
        setTimeout(() => (b.textContent = wantYes ? 'Yes' : 'No'), 1200);
      }
    };
    box.querySelectorAll('button.ap-yes').forEach((b) =>
      b.addEventListener('click', () => answerRadio(b, true))
    );
    box.querySelectorAll('button.ap-no').forEach((b) =>
      b.addEventListener('click', () => answerRadio(b, false))
    );
  }

  startPanelWatcher();
})();
