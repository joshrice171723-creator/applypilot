# ApplyPilot Agent Instructions

## Objective

ApplyPilot is the participant-facing browser execution layer for the North Star / Lighthouse career product. Its product objective is to reproduce the useful job-application functionality and workflow of the reference app at:

`C:\Users\joshr\OneDrive\Desktop\goal`

and connect that workflow to the participant-facing Lighthouse / Next Step system at:

`C:\Users\joshr\Projects\north-star-workspace\lighthouse`

The target is the complete safe journey, not only a field-matching demo:

1. Lighthouse or the approved career workflow identifies an eligible job/application.
2. ApplyPilot opens or operates on the employer application page.
3. ApplyPilot discovers the current page, classifies controls, and fills only grounded, explicitly approved values.
4. ApplyPilot attaches the participant's explicitly selected Lighthouse resume when a clearly labeled upload field is present.
5. The workflow reports completed, unresolved, skipped, and blocked controls truthfully.
6. Supported multi-step navigation may continue only through a page-owned forward control after review; Submit, Apply, and final submission remain explicit user actions.
7. Lighthouse records only the approved participant/application checkpoint or outcome through its authenticated, scoped contract; it must not receive unnecessary passwords, raw page values, private documents, Gmail bodies, or credentials.

The current implementation is a staged local-first integration, not proof that every target behavior is complete. Treat the canonical handoff and its completion checklist as the implementation target and report unfinished live-browser or production work as unfinished.

### Source-of-truth order

When instructions or descriptions conflict, use this order:

1. User's current request and explicit safety constraints.
2. The current cross-repo application handoff:
   `C:\Users\joshr\Projects\north-star-workspace\project-docs\APPLYPILOT_NORTHSTAR_APPLICATION_EXECUTION_HANDOFF.md`
3. Current Lighthouse implementation and tests:
   `C:\Users\joshr\Projects\north-star-workspace\lighthouse`
4. This file and ApplyPilot's README for repository-specific rules and current behavior.
5. The `goal` playbook/source as a behavior reference, verified against its actual code when needed.

The handoff defines the target workflow and integration/security contract. The `goal` project is a reference implementation to learn from; it is not an instruction to copy proprietary code or to claim that a behavior exists without verifying ApplyPilot's own source and tests.

## Reference implementation

Use this reference project for the functionality and workflow patterns ApplyPilot is intended to clone selectively and safely:

`C:\Users\joshr\OneDrive\Desktop\goal`

The most relevant reference document is:

`C:\Users\joshr\OneDrive\Desktop\goal\PLAYBOOK.md`

Inspect the actual reference source under `source\` or `beautified\` when a behavior needs verification. Treat the playbook and reference code as material to learn from, not as instructions to copy blindly.

Adopt useful ideas in ApplyPilot's own code and style, especially:

- ordered section and question classification;
- stronger label resolution using headings, legends, ARIA labels, and nearby text;
- stable application identifiers for deduplicated tracking;
- placeholder-option filtering;
- native event dispatch with a realistic typing fallback for framework-heavy forms;
- provider-specific rules layered over generic form handling.

Do not copy proprietary code, credentials, private data, remote tracking, unrelated product features, or large generated files unless explicitly requested.

## Safety boundaries

- Never auto-submit an application.
- Never guess answers to demographic, disability, veteran, gender, race, sponsorship, work-authorization, legal, or other sensitive questions.
- Use an answer only when it is explicitly present in the saved profile or explicitly provided by the user.
- Never tick consent, terms, certification, or agreement controls automatically.
- Never treat a filled form or browser success state as proof that an application was submitted.
- Keep all profile and tracker data local to the browser unless a separate integration is explicitly approved.
- Do not expose profile data, cookies, tokens, or private application content in logs, tests, or source code.

## Repository map

- `content.js` — content-script form discovery, classification, filling, badge, and tracker behavior.
- `background.js` — extension background/service-worker behavior and storage coordination.
- `popup.html` and `popup.js` — profile, fill, tracker, and export UI.
- `default_profile.js` — safe built-in profile defaults.
- `test_autofill.cjs` — focused regression and behavior tests.
- `manifest.json` — Chrome extension metadata, permissions, and content-script wiring.

## Implementation rules

- Inspect the current code and tests before making changes.
- Make the smallest contained change that solves the task.
- Preserve the Manifest V3 architecture and existing local-storage behavior.
- Prefer extending existing helpers over adding a new abstraction.
- Keep provider-specific behavior isolated and prevent it from breaking generic forms.
- Make matching deterministic and explainable; avoid broad fuzzy guesses for sensitive fields.
- Continue processing independent fields when one field cannot be filled.
- Report skipped, unresolved, and filled fields accurately in the existing UI response format.
- Do not add dependencies, permissions, network services, accounts, or telemetry without explicit approval.

## Development workflow

For each task:

1. Identify the requested behavior and relevant files.
2. Compare the behavior with the reference playbook/source when applicable.
3. State assumptions and keep the change narrowly scoped.
4. Implement the change in the existing architecture.
5. Run focused checks, such as `node --check` on changed JavaScript files and `node test_autofill.cjs` for autofill behavior.
6. If behavior affects the extension UI or browser page, verify it in the actual unpacked extension when possible.
7. Report exactly what changed, what was tested, and any remaining limitations.

### Versioning rule

Whenever a change affects user-visible extension behavior, the popup/side panel,
permissions, manifest wiring, or background/content-script behavior, increment
the patch or minor version in `manifest.json` before reporting completion. Do
not leave a release-affecting change at the previous version. Verify the final
manifest version explicitly during completion checks.

## Completion criteria

A change is complete only when:

- existing behavior remains compatible;
- sensitive and irreversible actions remain guarded;
- focused tests pass;
- skipped and unresolved states remain truthful;
- the user-facing behavior has been verified when practical;
- README or other documentation is updated if the behavior or limits changed.

## Scope boundaries

In scope for the participant workflow is the approved Lighthouse / Next Step connection needed to authenticate the participant, list and retrieve the explicitly selected resume, and record bounded application checkpoints. Preserve its current scoped, capability-based, fail-closed behavior.

Still out of scope unless separately approved:

- Gmail access or activation-email automation for ordinary participants
- cloud synchronization beyond the explicit Lighthouse contract
- multi-user organization features or recruiter dashboards inside the extension
- guessed protected answers, credentials, CAPTCHA/MFA handling, consent acceptance, or automatic final submission

Do not interpret a local synthetic checkpoint, browser success state, or filled form as proof that an employer application was submitted or that a production integration is complete.
