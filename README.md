# ⚡ ApplyPilot

A personal, private autofill assistant: autofills job applications
and tracks what you applied to. **All data lives in your browser's local storage
  on this machine except for the explicit Next Step account connection used to
  list and retrieve the participant's uploaded documents.

## Install (one time, ~60 seconds)

1. Open Chrome and go to: `chrome://extensions`
2. Turn on **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** (top-left).
4. Select this folder: `C:\Users\joshr\Projects\north-star-workspace\applypilot`
5. Done. Pin it: click the puzzle-piece icon in Chrome's toolbar → pin **ApplyPilot**.

## First run

1. Click the ⚡ ApplyPilot icon to collapse or expand the dark ApplyPilot panel
   on the current application page. It does not open a Chrome popup or side panel.
2. Use the Next Step account section inside that panel to log in, log out, and
   choose the uploaded resume used for the application.
3. Sign in to Next Step in the side panel and choose the uploaded resume there.
4. Fill in your details (name, email, phone, address, LinkedIn, plus default
   answers for "why do you want to work here", cover letter snippet, etc.).
4. Click **Save profile**.
5. Open any job application (Greenhouse, Lever, Workday, Ashby, or any site
   with a form) and click **⚡ Fill this application** — or click the floating
   purple ⚡ badge on the page itself.

## What it does

| Feature | How |
|---|---|
| Autofill | Matches field labels/names/placeholders to your profile on any site |
| ATS support | Greenhouse, Lever, Workday, Ashby, SmartRecruiters, Workable, iCIMS, Taleo, BambooHR, Jobvite + generic forms |
| Floating panel | Appears when visible application fields exist, shows completed fields with their source, unresolved fields, and a safe Continue application action when all required supported fields are complete |
| Stable tracking | Groups revisits to the same ATS posting using local ATS/host/job metadata |
| Attention and grouped answers | Manual answers move from Needs your input to Completed, are labeled as user input, and work-history answers are saved locally as one title/company/date group for reuse |
| Accessible label matching | Resolves explicit `aria-labelledby` names and nearby headings/legends when a custom ATS control has no ordinary `<label>` |
| Safe page re-scan | Preserves non-empty page values and watches direct page edits so accepted answers leave the attention list automatically |
| Tracker | Logs company / role / URL every time you fill an application (deduped) |
| Resume selection | After Next Step login, choose an uploaded PDF/DOC/DOCX resume; ApplyPilot attaches it to clearly labeled resume upload fields and exposes that same selected document as the only resume context for an approved AI integration |
| Export | **Tracker → Export CSV** gives you a spreadsheet of everything |

## Notes & limits

- It never auto-submits anything. You review and click Submit yourself.
- Next Step resumes are retrieved only after you sign in and choose one. The
  extension asks Rails for document metadata first, then uses a short-lived
  capability to retrieve only the selected file. The local compatibility bridge
  is used only when Rails is unavailable or does not expose the route; denied
  or expired Rails access is surfaced instead of silently falling back. The
  extension does not send a resume to an AI service itself; an AI integration
  must explicitly request the selected document context. Sensitive questions,
  consent, and final submission remain manual.
- Continue application only activates when no supported fields remain unresolved and a page-owned Next/Continue/Proceed control is detected; Submit, Apply, and Review and submit controls are never activated by it.
- Answers entered through the panel are saved in `chrome.storage.local` only after they land in the page field. Work-history fields such as job title, company, and start/end dates share a `work_history` group so related values can be reused together; ApplyPilot does not infer missing values.
- Consent checkboxes ("I agree to terms") are never ticked automatically.
- Custom multi-step ATS widgets vary; unresolved fields remain visible for manual
  input and the Continue action stays unavailable until the page is complete.
- Framework-heavy fields receive a bounded typing-event fallback only when the
  normal native update is rejected; the extension still never guesses values.
- For automatic development reloads, run `powershell -ExecutionPolicy Bypass -File
  .\watch-extension.ps1` from this folder. It opens a dedicated Chrome development
  window, watches the extension files, and restarts only that window after changes;
  your normal Chrome profile is not touched. Refresh the job page inside that
  development window after a reload if the page itself has cached the old content
  script. The watcher checks for changes every 5 seconds so it remains reliable on Windows even when
  an editor replaces files instead of modifying them in place.

## Dev extras (safe to ignore)

## Synthetic ATS test environment

ApplyPilot has a disposable local employer/ATS fixture for end-to-end development. It includes a job page, application fields, resume upload control, work-history group, saved-answer questions, sponsorship radios, untouched EEO fields, a review step, a guarded submit gate, a failure/retry page, and a manual-only login page that never sends data anywhere. On the local synthetic ATS only, reaching review sends the scoped `opportunityId` to Next Step’s participant review endpoint; only the review timestamp is persisted, while answers, files, and page values remain out of that event.

Run `node test_synthetic_env.cjs` to verify the fixture, then start it with `node testenv/server.cjs 38742` and open `http://127.0.0.1:38742/apply/customer-success-specialist` in the Chrome profile where the unpacked extension is installed. Seeded role slugs render matching synthetic employer and role text. Click Continue application only after reviewing the unresolved list; the fixture then exposes a review state and keeps Submit as a manual, local-only gate. This is local synthetic data only; do not point the fixture at a real employer or ATS.

- `make_icons.cjs` — regenerates the icons (`node make_icons.cjs`)
- `test_autofill.cjs` — automated form-fill regression test using jsdom
  (`npm i jsdom`, then `node test_autofill.cjs`; expects 11/11 PASS)
- `test_document_capability_contract.cjs` — verifies the selected-resume path
  uses the short-lived Rails capability first and retains the local bridge fallback.
