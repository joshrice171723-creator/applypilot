const assert = require('node:assert/strict');
const fs = require('node:fs');

const source = fs.readFileSync('background.js', 'utf8');
const content = fs.readFileSync('content.js', 'utf8');
const popup = fs.readFileSync('popup.js', 'utf8');
assert.match(source, /participant\/documents\/access/);
assert.match(source, /participant\/documents\/download/);
assert.match(source, /fetchSelectedResumeFromRails/);
assert.match(source, /127\.0\.0\.1:8787.*documents\/get/);
assert.match(source, /dataBase64: btoa/);
assert.match(source, /railsError\.status && railsError\.status !== 404/);
assert.match(source, /short-lived capability/);
assert.match(content, /loadParticipantDocuments/);
assert.match(content, /127\.0\.0\.1:3000.*participant\/documents/);
assert.match(content, /railsResponse\.status !== 404/);
assert.match(popup, /loadParticipantDocuments/);
assert.match(popup, /railsResponse\.status !== 404/);
console.log('ApplyPilot document capability contract: 12/12 checks passed');
