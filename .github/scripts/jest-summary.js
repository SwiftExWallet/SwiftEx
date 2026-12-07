// Appends a markdown summary of jest-results.json to $GITHUB_STEP_SUMMARY. Always exits 0.
const fs = require('fs');
const AREAS = ['CCTP onboarding', 'Account activation', 'Swap routing', 'Vault', 'FIFO cost basis'];
const out = process.env.GITHUB_STEP_SUMMARY || '/dev/stdout';
const write = s => fs.appendFileSync(out, s + '\n');
let r;
try {
  r = JSON.parse(fs.readFileSync(process.argv[2] || 'jest-results.json', 'utf8'));
} catch (e) {
  write('### Test results\n\nNo results (jest-results.json missing or unreadable).');
  process.exit(0);
}
const groups = {};
let other = 0;
for (const f of r.testResults || []) {
  for (const a of f.assertionResults || []) {
    const area = (a.ancestorTitles[0] || '').split(':')[0].trim();
    if (a.title.startsWith('FAIL:')) (groups[area] = groups[area] || []).push(a);
    else if (!AREAS.includes(area)) other++;
  }
}
write('### Test results\n');
write(`**${r.numPassedTests} passed, ${r.numFailedTests} failed, ${r.numPendingTests} skipped** across ${r.numTotalTestSuites} suites\n`);
for (const [area, tests] of Object.entries(groups)) {
  const ok = tests.filter(t => t.status === 'passed').length;
  write(`<details><summary>${area} (${ok}/${tests.length} FAIL: scenarios pass)</summary>\n`);
  for (const t of tests) write(`- ${t.status === 'passed' ? '✅' : '❌'} ${t.title}`);
  write('\n</details>\n');
}
write(`Other features: ${other} tests (perps, rwa, etc.), counted only.`);
