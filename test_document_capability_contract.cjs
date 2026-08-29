const assert = require('node:assert/strict');
const fs = require('node:fs');

const source = fs.readFileSync('background.js', 'utf8');
assert.match(source, /participant\/documents\/access/);
assert.match(source, /participant\/documents\/download/);
assert.match(source, /fetchSelectedResumeFromRails/);
assert.match(source, /127\.0\.0\.1:8787.*documents\/get/);
assert.match(source, /dataBase64: btoa/);
console.log('ApplyPilot document capability contract: 5/5 checks passed');
