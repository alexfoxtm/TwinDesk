// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
'use strict';

// Static matrix of the CI path filters and branch triggers in .github/workflows/*.yml.
// Parses the YAML as text (no yaml dependency) and asserts, for a push to main and for a
// pull request that touches only one area, exactly which workflows run and which of their
// jobs are reachable. It fails if a workflow loses a trigger, gains/loses a branch, or a
// path filter changes, so any intentional change updates EXPECTED_WORKFLOWS and AREAS here.
// It never dispatches or runs a workflow.
//
// Current matrix (representative paths; build-android.yml and build-mac.yml are dispatch-only,
// so they run in no row below and appear only in the workflow_dispatch probe):
//
//   area (only this path)     push to main                              pull request
//   docs/**                   test.yml: shared, android, network        test.yml: shared, android, network
//   shared/**                 test.yml: shared, android, network        test.yml: shared, android, network
//   ios/**                    test.yml:* + build-ios.yml: build         test.yml:*
//   android/** (outside web)  test.yml:*                                test.yml:*
//   android/.../assets/web/** test.yml:* + build-ios.yml: build         test.yml:*
//   network/**                test.yml:* + build-ios.yml: build         test.yml:*
//   .github/workflows/        test.yml:* + build-ios.yml: build only    test.yml:*
//     build-ios.yml           for that exact file                       (* = shared, android, network)
//   .github/** (other)        test.yml:*                                test.yml:*
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const WORKFLOWS_DIR = path.join(ROOT, '.github', 'workflows');

function unquote(s) {
  s = s.trim();
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) s = s.slice(1, -1);
  return s;
}

function parseInlineList(v) {
  v = v.trim();
  if (!v) return null;
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map(unquote).filter(Boolean);
  }
  return [unquote(v)];
}

// Minimal reader for the shapes these four files use: top-level `on:` with indent-2 trigger
// keys, indent-4 branches/paths/inputs (inline `[..]` or block `- item` lists, indent-6 input
// names), and indent-2 job names under `jobs:`. Anything else is kept out of the matrix.
function parseWorkflow(file, text) {
  const lines = text.split('\n');
  const nameMatch = text.match(/^name:[ \t]*(.+)$/m);
  assert.ok(nameMatch, `${file}: missing top-level name:`);
  const onIdx = lines.findIndex((l) => l === 'on:');
  assert.ok(onIdx >= 0, `${file}: missing top-level on:`);
  let onEnd = lines.findIndex((l, i) => i > onIdx && /^[^ \t#][A-Za-z0-9_-]+:/.test(l));
  if (onEnd < 0) onEnd = lines.length;

  const triggers = {};
  let current = null;
  let listKey = null;
  let inInputs = false;
  for (let i = onIdx + 1; i < onEnd; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const mTrigger = line.match(/^ {2}([A-Za-z_][A-Za-z0-9_]*):[ \t]*(.*)$/);
    if (mTrigger) {
      current = mTrigger[1];
      triggers[current] = { branches: null, paths: null, inputs: [] };
      listKey = null;
      inInputs = false;
      const inline = mTrigger[2].trim();
      if (inline) triggers[current].branches = parseInlineList(inline);
      continue;
    }
    if (!current) continue;
    const mKey = line.match(/^ {4}([A-Za-z_][A-Za-z0-9_]*):[ \t]*(.*)$/);
    if (mKey) {
      const key = mKey[1];
      const val = mKey[2].trim();
      if (key === 'branches' || key === 'paths') {
        triggers[current][key] = val ? parseInlineList(val) : [];
        listKey = key;
        inInputs = false;
      } else if (key === 'inputs') {
        inInputs = true;
        listKey = null;
      } else {
        listKey = null;
        inInputs = false;
      }
      continue;
    }
    const mItem = line.match(/^\s+-[ \t]+(.+)$/);
    if (mItem && listKey && /^ {6,}/.test(line)) {
      triggers[current][listKey].push(unquote(mItem[1]));
      continue;
    }
    const mInput = line.match(/^ {6}([A-Za-z0-9_-]+):[ \t]*$/);
    if (mInput && inInputs) triggers[current].inputs.push(mInput[1]);
  }

  const jobsIdx = lines.findIndex((l) => l === 'jobs:');
  assert.ok(jobsIdx >= 0, `${file}: missing top-level jobs:`);
  const jobs = [];
  for (let i = jobsIdx + 1; i < lines.length; i++) {
    const mJob = lines[i].match(/^ {2}([A-Za-z0-9_-]+):[ \t]*$/);
    if (mJob) jobs.push(mJob[1]);
  }
  assert.ok(Object.keys(triggers).length > 0, `${file}: no triggers parsed`);
  assert.ok(jobs.length > 0, `${file}: no jobs parsed`);
  return { name: nameMatch[1].trim(), triggers, jobs };
}

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; } else { re += '[^/]*'; }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

function wouldRun(parsed, event) {
  const trigger = parsed.triggers[event.type];
  if (!trigger) return false;
  if (event.type === 'workflow_dispatch') return true;
  if (trigger.branches !== null && !trigger.branches.includes(event.branch)) return false;
  if (trigger.paths !== null && !event.paths.some((p) => trigger.paths.some((g) => globToRegExp(g).test(p)))) return false;
  return true;
}

function reachableJobs(parsed, event) {
  return wouldRun(parsed, event) ? [...parsed.jobs] : [];
}

// Exact triggers and jobs per workflow file. A lost trigger, a changed branch list, or a
// changed path filter fails the deepStrictEqual below.
const EXPECTED_WORKFLOWS = {
  'build-android.yml': {
    name: 'Build Android',
    jobs: ['build'],
    triggers: {
      workflow_dispatch: { branches: null, paths: null, inputs: ['tag', 'ref'] },
    },
  },
  'build-ios.yml': {
    name: 'Build iOS',
    jobs: ['build'],
    triggers: {
      push: {
        branches: ['main', 'ios-native'],
        paths: ['ios/**', 'network/**', 'android/app/src/main/assets/web/**', '.github/workflows/build-ios.yml'],
        inputs: [],
      },
      workflow_dispatch: { branches: null, paths: null, inputs: ['tag', 'attach_unsigned', 'build_number', 'ref'] },
    },
  },
  'build-mac.yml': {
    name: 'Build macOS',
    jobs: ['build'],
    triggers: {
      workflow_dispatch: { branches: null, paths: null, inputs: ['tag', 'ref'] },
    },
  },
  'test.yml': {
    name: 'Test',
    jobs: ['shared', 'android', 'network'],
    triggers: {
      push: { branches: ['main'], paths: null, inputs: [] },
      pull_request: { branches: null, paths: null, inputs: [] },
      workflow_dispatch: { branches: null, paths: null, inputs: [] },
    },
  },
};

const workflowFiles = fs.readdirSync(WORKFLOWS_DIR).filter((f) => /\.(yml|yaml)$/.test(f)).sort();
assert.deepStrictEqual(workflowFiles, Object.keys(EXPECTED_WORKFLOWS).sort(),
  'workflow file set changed (added/removed/renamed .github/workflows/*.yml)');

const parsed = {};
for (const file of workflowFiles) {
  parsed[file] = parseWorkflow(file, fs.readFileSync(path.join(WORKFLOWS_DIR, file), 'utf8'));
  assert.deepStrictEqual(parsed[file], EXPECTED_WORKFLOWS[file],
    `${file}: name/triggers/jobs changed; update EXPECTED_WORKFLOWS if intentional`);
}

const TEST_JOBS = ['shared', 'android', 'network'];
const BUILD_JOB = ['build'];
const NO_JOBS = [];

// One representative path per area. `pushIos` is whether build-ios.yml's push path filter
// matches it (its pull_request trigger does not exist, so PRs never run it).
const AREAS = [
  { label: 'docs', path: 'docs/example.md', pushIos: false },
  { label: 'shared', path: 'shared/example.js', pushIos: false },
  { label: 'ios', path: 'ios/Example.swift', pushIos: true },
  { label: 'android', path: 'android/app/src/main/java/com/example/Example.kt', pushIos: false },
  { label: 'android-web-assets', path: 'android/app/src/main/assets/web/example.js', pushIos: true },
  { label: 'network', path: 'network/example.go', pushIos: true },
  { label: 'github-build-ios-yml', path: '.github/workflows/build-ios.yml', pushIos: true },
  { label: 'github-other', path: '.github/workflows/test.yml', pushIos: false },
];

const CASES = [];
for (const area of AREAS) {
  CASES.push({
    label: `push main, only ${area.label} (${area.path})`,
    event: { type: 'push', branch: 'main', paths: [area.path] },
    expected: {
      'build-android.yml': NO_JOBS,
      'build-ios.yml': area.pushIos ? BUILD_JOB : NO_JOBS,
      'build-mac.yml': NO_JOBS,
      'test.yml': TEST_JOBS,
    },
  });
  CASES.push({
    label: `pull_request to main, only ${area.label} (${area.path})`,
    event: { type: 'pull_request', branch: 'main', paths: [area.path] },
    expected: {
      'build-android.yml': NO_JOBS,
      'build-ios.yml': NO_JOBS,
      'build-mac.yml': NO_JOBS,
      'test.yml': TEST_JOBS,
    },
  });
}
// Branch probes: push is branch-filtered, pull_request (in test.yml) is not.
CASES.push({
  label: 'push ios-native, only ios (ios/Example.swift)',
  event: { type: 'push', branch: 'ios-native', paths: ['ios/Example.swift'] },
  expected: { 'build-android.yml': NO_JOBS, 'build-ios.yml': BUILD_JOB, 'build-mac.yml': NO_JOBS, 'test.yml': NO_JOBS },
});
CASES.push({
  label: 'push feature branch, only ios (ios/Example.swift)',
  event: { type: 'push', branch: 'feature/example', paths: ['ios/Example.swift'] },
  expected: { 'build-android.yml': NO_JOBS, 'build-ios.yml': NO_JOBS, 'build-mac.yml': NO_JOBS, 'test.yml': NO_JOBS },
});
// Manual dispatch reaches every workflow's job(s), regardless of paths.
CASES.push({
  label: 'workflow_dispatch (any workflow)',
  event: { type: 'workflow_dispatch', branch: 'main', paths: [] },
  expected: { 'build-android.yml': BUILD_JOB, 'build-ios.yml': BUILD_JOB, 'build-mac.yml': BUILD_JOB, 'test.yml': TEST_JOBS },
});

const matrixLines = [];
for (const c of CASES) {
  const actual = {};
  for (const file of Object.keys(EXPECTED_WORKFLOWS)) actual[file] = reachableJobs(parsed[file], c.event);
  assert.deepStrictEqual(actual, c.expected, `${c.label}: reachable jobs differ from the pinned matrix`);
  const ran = Object.keys(actual).filter((f) => actual[f].length > 0)
    .map((f) => `${f}[${actual[f].join(',')}]`);
  matrixLines.push(`  ${c.label}: ${ran.length ? ran.join(' ') : '(no workflow)'}`);
}

// Findings for the owner, not fixes (asserted structurally above as exact triggers):
// they describe where a path/branch filter misses a real input area, or where an
// unfiltered workflow over-triggers.
const FINDINGS = [
  'build-ios.yml has no pull_request trigger: ios/**, network/** and android/app/src/main/assets/web/** PRs run test.yml (shared, android, network) but no xcode build job until a push to main/ios-native or a manual dispatch.',
  'build-android.yml and build-mac.yml are workflow_dispatch-only: android/**, android-tv/**, mac/**, shared/** and network/** changes never auto-run their build jobs on push or PR; test.yml reads only part of those areas (android job: DiagnosticFilesTest only; shared job: node syntax/tests, no dist build).',
  'build-ios.yml push paths omit other files its build job reads on tag/manual runs (tools/build/release-guard.sh, mac/ios-developer-sign.js, mac/scripts/fork-build.sh, .node-version): a main push touching only those does not re-run the iOS build.',
  'test.yml has no paths filter on push:main or pull_request, so docs-only and .github-only changes still run all of shared, android and network (over-trigger, not a miss).',
  'build-ios.yml .github coverage is the single exact file .github/workflows/build-ios.yml, not .github/** generically; other .github/** changes trigger only test.yml.',
];

console.log('ci-trigger-matrix (push/pull_request/dispatch -> reachable jobs):');
for (const line of matrixLines) console.log(line);
for (const f of FINDINGS) console.log(`FINDING: ${f}`);
console.log(`ci-trigger-matrix: passed (${workflowFiles.length} workflows, ${CASES.length} cases)`);
