import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MUTATIONS = ['', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9'];

const results = [];

for (const mut of MUTATIONS) {
  const label = mut || 'baseline';
  console.log(`\n=== Running blind QA suite for MUTATION=${label} ===`);
  execSync('docker compose up -d backend frontend', {
    cwd: join(process.cwd(), '..'),
    env: { ...process.env, MUTATION: mut, VITE_QA_HOOK: '1' },
    stdio: 'inherit',
  });

  // Wait for backend health
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch('http://localhost:4000/api/health');
      if (res.ok) break;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  let exitCode = 0;
  try {
    execSync('npx playwright test', { stdio: 'inherit' });
  } catch {
    exitCode = 1;
  }

  const report = JSON.parse(readFileSync(join(process.cwd(), 'reports', 'results.json'), 'utf8'));
  const failedScenarios = report.scenarios.filter((s) => s.status !== 'passed').map((s) => s.title);
  results.push({
    mutation: label,
    killed: mut ? exitCode !== 0 : exitCode === 0,
    passed: report.passed,
    failed: report.failed,
    failedScenarios,
  });
}

writeFileSync(join(process.cwd(), 'reports', 'mutation-matrix.json'), JSON.stringify(results, null, 2), 'utf8');
console.log('\n=== Mutation Matrix Summary ===');
console.table(results.map((r) => ({ mutation: r.mutation, killedOrHealthy: r.killed, passed: r.passed, failed: r.failed })));
