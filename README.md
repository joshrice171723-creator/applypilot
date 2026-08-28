# ⚡ ApplyPilot

A personal, private alternative to Simplify Copilot: autofills job applications
and tracks what you applied to. **All data lives in your browser's local storage
on this machine** — nothing is uploaded anywhere, there is no account.

## Install (one time, ~60 seconds)

1. Open Chrome and go to: `chrome://extensions`
2. Turn on **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** (top-left).
4. Select this folder: `C:\Users\joshr\OneDrive\Desktop\hermes\applypilot`
5. Done. Pin it: click the puzzle-piece icon in Chrome's toolbar → pin **ApplyPilot**.

## First run

1. Click the ⚡ ApplyPilot icon → **Profile** tab.
2. Fill in your details (name, email, phone, address, LinkedIn, plus default
   answers for "why do you want to work here", cover letter snippet, etc.).
3. Click **Save profile**.
4. Open any job application (Greenhouse, Lever, Workday, Ashby, or any site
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
| Comparison pause | The popup can pause/resume ApplyPilot on job pages so another autofill extension, such as Simplify, can be tested without removing either extension |
| Tracker | Logs company / role / URL every time you fill an application (deduped) |
| Export | **Tracker → Export CSV** gives you a spreadsheet of everything |

## Notes & limits

- It never auto-submits anything. You review and click Submit yourself.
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
- To compare ApplyPilot with Simplify, open the ApplyPilot popup and click
  **Pause ApplyPilot**. Its page panel is removed and its page activity stops;
  click **Resume ApplyPilot** in the popup when you want it back. This does not
  disable or modify Simplify.

## Dev extras (safe to ignore)

- `make_icons.cjs` — regenerates the icons (`node make_icons.cjs`)
- `test_autofill.cjs` — automated form-fill regression test using jsdom
  (`npm i jsdom`, then `node test_autofill.cjs`; expects 11/11 PASS)
