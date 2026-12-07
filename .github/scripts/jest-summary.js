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
const counts = {};
const broken = [];
for (const f of r.testResults || []) {
  if (f.status === 'failed' && !(f.assertionResults || []).length) broken.push(String(f.name).replace(process.cwd() + '/', ''));
  for (const a of f.assertionResults || []) {
    const area = (a.ancestorTitles[0] || '').split(':')[0].trim();
    counts[area] = (counts[area] || 0) + 1;
    if (a.title.startsWith('FAIL:')) (groups[area] = groups[area] || []).push(a);
    else if (!AREAS.includes(area)) other++;
  }
}
write('### Test results\n');
write(`**${r.numPassedTests} passed, ${r.numFailedTests} failed, ${r.numPendingTests} skipped** across ${r.numTotalTestSuites} suites${r.numFailedTestSuites > 0 ? `, ${r.numFailedTestSuites} suites failed to run` : ''}\n`);
if (broken.length) {
  write('#### Suites that failed to run\n');
  for (const b of broken) write(`- ❌ ${b}`);
  write('');
}
for (const [area, tests] of Object.entries(groups)) {
  const ok = tests.filter(t => t.status === 'passed').length;
  write(`<details><summary>${area} — ${counts[area]} tests, ${tests.length} failure scenarios (${ok} pass)</summary>\n`);
  for (const t of tests) write(`- ${t.status === 'passed' ? '✅' : '❌'} ${t.title}`);
  write('\n</details>\n');
}
write(`Other features: ${other} tests (perps, rwa, etc.), counted only.`);
