#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Adversarial fixtures for tools/build/local-check.py.

Every run uses a disposable git repo, a stub `gh` that only records what it is asked, and lock,
log and scratch paths inside the fixture. No status is posted, no shared lock is taken and
nothing is compiled. Needs git and node.

A test here signals only a process it started itself, through that process's handle. Processes a
fixture leaves behind end on their own.

Run from the repository root: python3 tools/build/local-check.test.py
"""

from concurrent.futures import ThreadPoolExecutor
import contextlib
import fcntl
import glob
import importlib.util
import io
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SCRIPT = os.path.join(ROOT, 'tools/build/local-check.py')
SPEC = importlib.util.spec_from_file_location('local_check', SCRIPT)
LC = importlib.util.module_from_spec(SPEC)
sys.dont_write_bytecode = True
SPEC.loader.exec_module(LC)

_PINNED = LC.find_node(ROOT)
NODE = os.path.join(_PINNED, 'node') if _PINNED else shutil.which('node')
NODE_VERSION = subprocess.check_output([NODE, '--version'], text=True).strip()[1:]



def sandbox_works():
    with tempfile.TemporaryDirectory(prefix='lcs-') as work, open(os.devnull, 'wb') as log:
        if not os.path.exists(LC.Isolation.SANDBOX):
            return False
        return LC.Isolation(work, os.path.dirname(NODE), None).works(log, [])


SANDBOX = sandbox_works()

GH_STUB = r'''#!/usr/bin/env python3
import json, os, signal, sys, time
with open(os.environ['GH_LOG'], 'a') as log:
    log.write(json.dumps(sys.argv[1:]) + '\n')
if sys.argv[1:3] == ['pr', 'view']:
    print(json.dumps({'headRefOid': open(os.environ['GH_HEAD_FILE']).read().strip()}))
elif sys.argv[1] == 'api':
    if os.environ.get('GH_API_SIGNAL'):  # our parent is the gate the test started
        os.kill(os.getppid(), signal.SIGTERM)
        time.sleep(0.5)
    sys.exit(int(os.environ.get('GH_API_EXIT', '0')))
else:
    sys.exit(9)
'''

# A test with a child process, so the gate cannot prove it pure. Its behaviour is chosen per run.
ACTOR = r'''const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const act = process.env.ACT || '';
const root = path.join(__dirname, '..', '..');
fs.writeFileSync(process.env.SEEN, JSON.stringify({ tmp: process.env.TMPDIR, pid: process.pid,
  token: process.env.GH_TOKEN || null }));
function locked(file) {
  const probe = 'import fcntl,sys\n' +
    'try:\n fcntl.flock(open(sys.argv[1],"a"), fcntl.LOCK_EX|fcntl.LOCK_NB)\n' +
    'except BlockingIOError:\n sys.exit(0)\nsys.exit(1)';
  try { execFileSync('python3', ['-c', probe, file]); return true; } catch (e) { return false; }
}
// Both ignore nothing they need not and end on their own, so no test has to signal them.
function orphan() {
  const life = Number(process.env.ORPHAN_MS || 60000);
  const child = spawn(process.execPath,
    ['-e', 'process.on("SIGTERM",()=>{});setTimeout(()=>{},' + life + ')'], { stdio: 'ignore' });
  child.unref();
  spawn('sleep', [String(Math.ceil(life / 1000))], { stdio: 'ignore' }).unref();
  fs.writeFileSync(process.env.SEEN + '.child', String(child.pid));
}
if (act === 'fail') { console.log('token=hunter2 ghp_abcdef123456 assertion failed'); process.exit(1); }
if (act === 'dirty') fs.writeFileSync(path.join(root, 'left-behind.txt'), 'x');
if (act === 'commit') execFileSync('git', ['-C', root, '-c', 'user.name=f', '-c',
  'user.email=f@example.invalid', 'commit', '-qm', 'moved', '--allow-empty']);
if (act === 'move-pr') fs.writeFileSync(process.env.GH_HEAD_FILE, 'f'.repeat(40));
if (act === 'hang') { orphan(); setTimeout(() => {}, 60000); }
if (act === 'orphan') orphan();
const other = process.env['TWINDESK_' + 'GRA' + 'DLE_LOCK']; // the word itself picks that lock
if (act === 'locks' && !(locked(process.env.TWINDESK_XCODE_LOCK) && !locked(other))) process.exit(7);
'''

PURE = "require('assert').strictEqual(require('../thing.js'), 1);\n"


def end_own(process):
    if process.poll() is None:
        process.kill()
    process.wait(timeout=10)


def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


class Gate(unittest.TestCase):
    def setUp(self):
        self.work = os.path.realpath(tempfile.mkdtemp(prefix='lct-'))
        self.addCleanup(shutil.rmtree, self.work, True)
        self.repo = os.path.join(self.work, 'repo')
        self.checks = os.path.join(self.work, 'checks')
        self.scratch = os.path.join(self.work, 'scratch')
        stub = os.path.join(self.work, 'stub')
        os.makedirs(self.repo)
        os.makedirs(stub)
        self.put(os.path.join(stub, 'gh'), GH_STUB, mode=0o755)
        self.gh_log = os.path.join(self.work, 'gh.log')
        self.head_file = os.path.join(self.work, 'pr-head')
        self.seen = os.path.join(self.work, 'seen.json')
        self.env = dict(
            os.environ, PATH=stub + os.pathsep + os.environ['PATH'], GH_LOG=self.gh_log,
            GH_HEAD_FILE=self.head_file, SEEN=self.seen, ACT='', GH_TOKEN='not-for-tests',
            TWINDESK_NODE=NODE, TWINDESK_CHECKS_DIR=self.checks,
            TWINDESK_SCRATCH_ROOT=self.scratch, TWINDESK_REACHABLE=os.path.join(self.work, 'none'),
            TWINDESK_XCODE_LOCK=os.path.join(self.work, 'xcode.lock'),
            TWINDESK_GRADLE_LOCK=os.path.join(self.work, 'gradle.lock'),
            TWINDESK_CHECK_LOCK=os.path.join(self.work, 'gate.lock'),
            TWINDESK_COMPILE_SLOT=os.path.join(self.work, 'slot'),
            TWINDESK_SHARED_LOCK_WAIT_SECONDS='1')
        self.env.pop('TWINDESK_ISOLATION', None)  # an inherited `off` would change the fixtures
        self.git('init', '-q')
        self.write('AGENTS.md', 'rules\n')
        self.write('CLAUDE.md', '@AGENTS.md\n')
        self.write('.node-version', NODE_VERSION + '\n')
        self.write('shared/thing.js', 'module.exports = 0;\n')
        self.base = self.commit('base')
        self.git('update-ref', 'refs/remotes/origin/main', self.base)
        self.write('shared/thing.js', 'module.exports = 1;\n')
        self.write('shared/test/pure.js', "// thing.js\n" + PURE)
        self.write('shared/test/actor.js', "// thing.js\n" + ACTOR)
        self.sha = self.commit('change')

    def put(self, path, text, mode=None):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w') as handle:
            handle.write(text)
        if mode:
            os.chmod(path, mode)

    def write(self, rel, text, mode=None):
        self.put(os.path.join(self.repo, rel), text, mode)

    def git(self, *args):
        return subprocess.check_output(
            ['git', '-C', self.repo, '-c', 'user.name=f', '-c', 'user.email=f@example.invalid']
            + list(args), text=True).strip()

    def commit(self, message):
        self.git('add', '-A')
        self.git('commit', '-qm', message)
        sha = self.git('rev-parse', 'HEAD')
        self.put(self.head_file, sha)
        return sha

    def command(self, *args, sha=None, worktree=None, primary=True):
        return [sys.executable, SCRIPT, '--worktree', worktree or self.repo, '--sha',
                sha or self.sha] + (['--allow-primary'] if primary else []) + list(args)

    def gate(self, *args, act='', env=None, **kw):
        done = subprocess.run(self.command(*args, **kw), env=dict(self.env, ACT=act, **(env or {})),
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                              timeout=90)
        return done.returncode, done.stdout

    def posts(self):
        if not os.path.exists(self.gh_log):
            return []
        with open(self.gh_log) as handle:
            return [c for c in map(json.loads, handle) if c[0] == 'api']

    def receipt(self):
        files = sorted(glob.glob(os.path.join(self.checks, '*.json')), key=os.path.getmtime)
        with open(files[-1]) as handle:
            return json.load(handle)

    def step(self, name):
        return next(s for s in self.receipt()['steps'] if s['name'] == name)

    def fields(self, post):
        return dict(a.split('=', 1) for a in post if '=' in a and not a.startswith('repos/'))

    def assert_no_scratch(self):
        self.assertEqual(glob.glob(os.path.join(self.scratch, '*')), [])

    def sentinels(self):
        """Unrelated `sleep`s of our own, in our group and in another. Ended by their handles."""
        started = [subprocess.Popen(['sleep', '120']),
                   subprocess.Popen(['sleep', '120'], start_new_session=True)]
        for process in started:
            self.addCleanup(end_own, process)
        return started

    def assert_untouched(self, processes):
        self.assertEqual([p.poll() for p in processes], [None, None],
                         'an unrelated process was signalled')

    # --- the commit under test ----------------------------------------------------------------

    def test_success_posts_the_exact_sha_once(self):
        code, out = self.gate('--pr', '7', '--post-status')
        self.assertEqual(code, 0, out)
        [post] = self.posts()
        self.assertEqual(post[1], 'repos/alexfoxtm/TwinDesk/statuses/' + self.sha)
        fields = self.fields(post)
        self.assertEqual((fields['state'], fields['context']), ('success', 'local-check'))
        self.assertLessEqual(len(fields['description']), 140)
        receipt = self.receipt()
        self.assertEqual(
            (receipt['repo'], receipt['pr'], receipt['sha'], receipt['mode'], receipt['result'],
             receipt['clean_before'], receipt['clean_after'], receipt['status_posted']),
            ('alexfoxtm/TwinDesk', 7, self.sha, 'fast', 'success', True, True, 'success'))
        self.assertEqual(receipt['log'],
                         os.path.join(self.checks, 'pr-7-%s.log' % self.sha[:8]))
        for step in receipt['steps']:
            self.assertLessEqual({'name', 'command', 'exit', 'seconds', 'locks'}, set(step))
        if SANDBOX:
            self.assertEqual(self.step('shared/test/pure.js')['locks'], [])
            self.assertTrue(self.step('shared/test/pure.js')['isolated'])
        self.assertEqual(self.step('shared/test/actor.js')['locks'],
                         [self.env['TWINDESK_XCODE_LOCK']])
        with open(self.seen) as handle:
            seen = json.load(handle)
        self.assertIsNone(seen['token'])
        self.assertTrue(seen['tmp'].startswith(self.scratch))
        self.assert_no_scratch()

    def test_without_post_status_nothing_is_posted(self):
        self.assertEqual(self.gate('--pr', '7')[0], 0)
        self.assertEqual(self.posts(), [])
        self.assertIsNone(self.receipt()['status_posted'])

    def test_a_second_run_keeps_the_first_log(self):
        self.gate()
        self.gate()
        self.assertEqual(len(glob.glob(os.path.join(self.checks, '*.log'))), 2)

    def test_bad_arguments_are_refused(self):
        for args, kw in (((), {'sha': self.sha[:12]}), ((), {'sha': self.sha.upper()}),
                         ((), {'sha': 'HEAD'}), (('--timeout-total', '2701'), {}),
                         (('--timeout-total', '0'), {}), (('--post-status',), {}),
                         (('--post',), {})):
            code, out = self.gate(*args, **kw)
            self.assertEqual(code, 3, (args, kw, out))
        self.assertEqual(self.posts(), [])

    def test_wrong_head_is_refused(self):
        code, out = self.gate('--post-status', '--pr', '7', sha=self.base)
        self.assertEqual(code, 3, out)
        self.assertIn('HEAD is', out)
        self.assertEqual(self.posts(), [])
        self.assertFalse(os.path.exists(self.seen))

    def test_dirty_trees_are_refused(self):
        def untracked():
            self.write('new.txt', 'x')

        def modified():
            self.write('shared/thing.js', 'module.exports = 2;\n')

        def staged():
            modified()
            self.git('add', '-A')

        def hidden():
            self.git('update-index', '--assume-unchanged', 'shared/thing.js')
            modified()

        def skipped():
            self.git('update-index', '--skip-worktree', 'shared/thing.js')
            modified()

        for change in (untracked, modified, staged, hidden, skipped):
            change()
            code, out = self.gate('--pr', '7', '--post-status')
            self.assertEqual(code, 3, (change.__name__, out))
            self.git('update-index', '--no-assume-unchanged', '--no-skip-worktree',
                     'shared/thing.js')
            self.git('reset', '-q', '--hard', self.sha)
            self.git('clean', '-qfd')
        self.assertEqual(self.posts(), [])
        self.assertFalse(os.path.exists(self.seen))

    def test_pull_request_head_must_match(self):
        self.put(self.head_file, 'e' * 40)
        code, out = self.gate('--pr', '7', '--post-status')
        self.assertEqual(code, 3, out)
        self.assertEqual(self.posts(), [])
        self.assertFalse(os.path.exists(self.seen))

    def test_empty_diff_on_a_pull_request_is_refused(self):
        code, out = self.gate('--pr', '7', '--post-status', '--base', self.sha)
        self.assertEqual(code, 3, out)
        self.assertEqual(self.posts(), [])

    def test_primary_checkout_is_refused_and_a_lane_worktree_is_not(self):
        self.assertEqual(self.gate(primary=False)[0], 3)
        lane = os.path.join(self.work, 'lane')
        self.git('worktree', 'add', '-q', '--detach', lane, self.sha)
        code, out = self.gate(primary=False, worktree=lane)
        self.assertEqual(code, 0, out)

    # --- verdicts ------------------------------------------------------------------------------

    def test_parallel_syntax_reports_node_errors_in_path_order(self):
        paths = ['a bad.mjs', 'z.cjs']
        for path in paths:
            self.write(path, 'const broken = ;\n')
        self.write('valid.js', 'throw new Error("must not execute");\n')
        self.sha = self.commit('syntax errors')
        code, out = self.gate()
        self.assertEqual(code, 1, out)
        step = self.step('syntax')
        self.assertEqual((step['outcome'], step['exit'], step['locks']), ('failure', 1, []))
        with open(self.receipt()['log'], 'rb') as log:
            errors = b''.join(subprocess.run([NODE, '--check', path], cwd=self.repo,
                                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                             env=LC.clean_env()).stdout for path in paths)
            self.assertIn(errors, log.read())
        self.assert_no_scratch()

    def test_a_failing_test_posts_failure_with_sanitized_output(self):
        code, out = self.gate('--pr', '7', '--post-status', act='fail')
        self.assertEqual(code, 1, out)
        fields = self.fields(self.posts()[0])
        self.assertEqual(fields['state'], 'failure')
        self.assertIn('shared/test/actor.js failed', fields['description'])
        excerpt = out[out.index('--- failing output'):]
        self.assertIn('assertion failed', excerpt)
        self.assertNotIn('hunter2', excerpt)
        self.assertNotIn('ghp_abcdef123456', excerpt)

    def test_a_step_that_dirties_the_tree_cannot_succeed(self):
        code, out = self.gate('--pr', '7', '--post-status', act='dirty')
        self.assertEqual(code, 1, out)
        self.assertEqual(self.fields(self.posts()[0])['state'], 'failure')
        self.assertFalse(self.receipt()['clean_after'])
        self.assertIn('left-behind.txt', out)

    def test_head_moving_during_the_run_posts_nothing(self):
        code, out = self.gate('--pr', '7', '--post-status', act='commit')
        self.assertEqual(code, 3, out)
        self.assertEqual(self.posts(), [])
        self.assertNotEqual(self.receipt()['result'], 'success')

    def test_pull_request_moving_during_the_run_posts_nothing(self):
        code, out = self.gate('--pr', '7', '--post-status', act='move-pr')
        self.assertEqual(code, 3, out)
        self.assertIn('stale', out)
        self.assertEqual(self.posts(), [])
        self.assertNotEqual(self.receipt()['result'], 'success')

    def test_a_failed_post_is_not_reported_as_success(self):
        code, out = self.gate('--pr', '7', '--post-status', env={'GH_API_EXIT': '1'})
        self.assertEqual(code, 2, out)
        self.assertIsNone(self.receipt()['status_posted'])

    def test_a_release_commit_posts_without_a_pull_request(self):
        code, out = self.gate('--mode', 'release', '--post-status')
        self.assertEqual(code, 0, out)
        self.assertEqual(len(self.posts()), 1)

    def test_wrong_node_is_an_environment_result(self):
        self.write('.node-version', '1.0.0\n')
        self.sha = self.commit('pin')
        code, out = self.gate('--pr', '7', '--post-status')
        self.assertEqual(code, 2, out)
        self.assertEqual(self.receipt()['result'], 'environment')
        self.assertIn('environment', self.fields(self.posts()[0])['description'])

    def test_gated_suites_are_skips_and_not_passes(self):
        self.write('shared/test/mac-sidebar-hidden.js', '// thing.js\n')
        self.sha = self.commit('gated')
        self.assertEqual(self.gate()[0], 0)
        self.assertEqual(self.step('shared/test/mac-sidebar-hidden.js')['outcome'], 'skip')

    def printed(self, line):
        self.write('shared/test/printed.js', "// thing.js\nconsole.log(%s);\n" % json.dumps(line))
        self.sha = self.commit('printed')
        code, out = self.gate()
        return code, self.step('shared/test/printed.js')

    def test_a_bare_skip_is_never_a_pass(self):
        code, step = self.printed('skip the hub case')
        self.assertEqual((code, step['outcome']), (0, 'skip'), step)

    def test_a_locked_run_that_skips_is_not_a_pass(self):
        code, step = self.printed('printed: skipped (no openssl)')
        self.assertEqual((code, step['outcome'], step['locks']),
                         (0, 'skip', [self.env['TWINDESK_XCODE_LOCK']]), step)

    def test_a_skip_for_a_missing_ws_is_the_environment(self):
        for line in ('skip ws', "hub skipped (Cannot find module 'ws')", 'obs: skipped (no ws)'):
            code, step = self.printed(line)
            self.assertEqual((code, step['outcome']), (2, 'environment'), (line, step))

    def test_a_count_of_no_skips_is_a_pass(self):
        code, step = self.printed('# skipped 0\n0 skipped\n> Task :app:preBuild SKIPPED')
        self.assertEqual((code, step['outcome']), (0, 'pass'), step)
        for name in ('compileDebugUnitTestSources', 'processDebugUnitTestJavaRes', 'testClasses',
                     'preDebugUnitTestBuild', 'javaPreCompileDebugUnitTest',
                     'assembleDebugAndroidTest', 'installDebugAndroidTest',
                     'lintAnalyzeDebugAndroidTest'):
            self.assertEqual(LC.skip_lines('> Task :app:%s SKIPPED' % name), [], name)

    def test_a_skipped_gradle_test_task_is_never_a_pass(self):
        code, step = self.printed('> Task :app:testFullDebugUnitTest SKIPPED\n'
                                  '> Task :app:connectedCheck SKIPPED\n'
                                  '> Task :app:testFullDebugUnitTest SKIPPED\nBUILD SUCCESSFUL')
        self.assertEqual((code, step['outcome']), (1, 'failure'), step)
        self.assertEqual(self.receipt()['result'], 'failure')
        self.assertEqual(step['note'], 'skipped required Gradle test task: '
                         ':app:testFullDebugUnitTest, :app:connectedCheck')
        code, step = self.printed('> Task :app:compileDebugJavaWithJavac NO-SOURCE\n'
                                  '  > Task :app:testDebugUnitTest NO-SOURCE  \nBUILD SUCCESSFUL')
        self.assertEqual((code, step['outcome']), (1, 'failure'), step)
        self.assertEqual(step['note'], 'skipped required Gradle test task: :app:testDebugUnitTest')
        for path in (':test', ':app:test', ':app:testDebugUnitTest', ':tv:testDebugUnitTest',
                     ':app:connectedCheck', ':app:connectedDebugAndroidTest',
                     ':app:pixel6DebugAndroidTest'):
            line = '> Task %s SKIPPED' % path
            self.assertEqual(LC.skip_lines(line), [line], path)

    def test_a_skipped_required_test_task_fails_the_posted_status(self):
        def run(line):
            self.write('android-tv/gradlew', "#!/bin/sh\necho '%s'\necho BUILD SUCCESSFUL\n" % line,
                       mode=0o755)
            self.sha = self.commit(line)
            code, out = self.gate('--pr', '7', '--post-status')
            return code, self.receipt()['result'], self.fields(self.posts()[-1])

        self.write('shared/test/mac-sidebar-hidden.js', '// thing.js\n')  # GATED: optional here
        code, result, fields = run('> Task :app:preBuild SKIPPED')
        self.assertEqual((code, result, fields['state']), (0, 'success', 'success'), fields)
        self.assertEqual(self.step('shared/test/mac-sidebar-hidden.js')['outcome'], 'skip')

        code, result, fields = run('> Task :app:testDebugUnitTest SKIPPED')
        step = self.step('gradle-android-tv')
        self.assertEqual((code, result, step['outcome'], step['exit'], fields['state']),
                         (1, 'failure', 'failure', 0, 'failure'), step)
        self.assertIn(':app:testDebugUnitTest', step['note'])
        self.assertIn('gradle-android-tv skipped required Gradle test task: :app:testDebugUnitTest',
                      fields['description'])
        self.assertLessEqual(len(fields['description']), 140)

    def test_a_test_named_for_skipping_is_a_pass(self):
        code, step = self.printed('# Subtest: restore waits when frames were skipped\n'
                                  'ok 6 - restore waits when frames were skipped\n# skipped 0')
        self.assertEqual((code, step['outcome']), (0, 'pass'), step)

    def test_clipboard_diagnostics_do_not_skip_the_suite(self):
        # pooled prints plain logs. mac-mesh-clipboard and clip-skip-apps run under node --test.
        plain = '[clip] not sent: skipped a password (concealed item)'
        tap = ('# [clip] skip private copy\n# [clip] not sent: skipped 68 KB (over 64 KB)\n'
               '# ' + plain + '\n# Subtest: a skip list\nok 1 - a skip list\n'
               'ok 2 - a literal \\# SKIP in the name\n# pass 2\n# fail 0\n# skipped 0')
        for output in (plain, tap, '# Skipped an unreadable provisioning profile\n# pass 47\n# skipped 0'):
            code, step = self.printed(output)
            self.assertEqual((code, step['outcome']), (0, 'pass'), step)
            if SANDBOX:
                self.assertTrue(step.get('isolated'), step)

    def test_a_tap_skip_directive_is_never_a_pass(self):
        code, step = self.printed('# Subtest: some test\nok 1 - some test # SKIP missing dep\n# skipped 0')
        self.assertEqual((code, step['outcome']), (0, 'skip'), step)
        for marker in ('# skipped 2', '    ok 1 - nested # skip no Chrome', '1..0 # SKIP',
                       'suite: skipped (needs Electron)', 'interop: skipped (build native peer first)',
                       '--- SKIP: TestPeer', '[SKIP] no Chrome', '2 skipped', 'OK (skipped=1)'):
            output = '# [clip] skip private copy\n' + marker + '\n# skipped 0'
            self.assertEqual(LC.skip_lines(output), [marker], marker)

    def test_a_step_that_cannot_be_started_is_recorded(self):
        self.write('android/gradlew', '#!/bin/sh\n', mode=0o644)
        self.sha = self.commit('not executable')
        code, out = self.gate('--pr', '7', '--post-status')
        self.assertEqual(code, 2, out)
        self.assertEqual(self.step('gradle-android')['outcome'], 'environment')
        self.assertEqual(self.fields(self.posts()[0])['state'], 'failure')

    # --- signals ------------------------------------------------------------------------------

    def signalled(self, hook, *args, act=''):
        """Run the gate in our own child, which sends SIGTERM to itself where `hook` says."""
        program = ('import importlib.util, os, signal, subprocess, sys\n'
                   'sys.dont_write_bytecode = True\n'
                   'spec = importlib.util.spec_from_file_location("lc", sys.argv[1])\n'
                   'lc = importlib.util.module_from_spec(spec); spec.loader.exec_module(lc)\n'
                   'fired = []\n'
                   'def fire():\n'
                   '    if not fired:\n'
                   '        fired.append(1); os.kill(os.getpid(), signal.SIGTERM)\n'
                   + hook + 'sys.exit(lc.main(sys.argv[2:]))\n')
        done = subprocess.run([sys.executable, '-c', program] + self.command(*args)[1:],
                              env=dict(self.env, ACT=act), stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, text=True, timeout=90)
        self.assertEqual(done.returncode, 2, done.stdout)
        self.assertNotIn('Traceback', done.stdout)
        self.assertEqual(self.receipt()['note'], 'interrupted')
        return done.stdout

    def test_a_signal_during_cleanup_does_not_abort_it(self):
        self.signalled('real = lc.members\n'
                       'def members(group):\n'
                       '    if os.path.exists(os.environ["SEEN"] + ".child"): fire()\n'
                       '    return real(group)\n'
                       'lc.members = members\n', act='orphan')
        self.assertTrue(self.gone(self.orphan_pid()), 'cleanup was cut short')
        self.assert_no_scratch()

    def test_a_signal_as_a_step_starts_still_ends_it(self):
        self.signalled('class Popen(subprocess.Popen):\n'
                       '    def __init__(self, argv, *a, **k):\n'
                       '        super().__init__(argv, *a, **k)\n'
                       '        if argv[0].endswith("node") and argv[1:] == ["shared/test/actor.js"]:\n'
                       '            open(os.environ["SEEN"] + ".leader", "w").write(str(self.pid))\n'
                       '            fire()\n'
                       'subprocess.Popen = Popen\n', act='hang')
        with open(self.seen + '.leader') as handle:
            self.assertTrue(self.gone(int(handle.read())), 'the step was left running')

    def test_a_signal_as_the_slot_is_taken_does_not_leave_it(self):
        self.signalled('real = os.mkdir\n'
                       'def mkdir(path, *a, **k):\n'
                       '    real(path, *a, **k)\n'
                       '    if path == os.environ["TWINDESK_COMPILE_SLOT"]: fire()\n'
                       'os.mkdir = mkdir\n', '--plan-check', 'true')
        self.assertFalse(os.path.exists(self.env['TWINDESK_COMPILE_SLOT']))

    def test_a_signal_during_the_status_post_keeps_the_receipt(self):
        code, out = self.gate('--pr', '7', '--post-status', env={'GH_API_SIGNAL': '1'})
        self.assertEqual(code, 2, out)
        self.assertNotIn('Traceback', out)
        self.assertEqual(len(self.posts()), 1)
        self.assertEqual((self.receipt()['status_posted'], self.receipt()['note']),
                         ('success', 'interrupted'))

    def test_a_reader_that_went_away_does_not_cost_the_receipt(self):
        running = subprocess.Popen(self.command(), env=dict(self.env, ACT='hang'),
                                   stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        for _ in range(300):
            if os.path.exists(self.seen + '.child') and os.path.getsize(self.seen + '.child'):
                break
            time.sleep(0.1)
        running.stdout.close()  # a caller's `| tail` dies with the same signal
        running.send_signal(signal.SIGTERM)
        try:
            running.wait(timeout=60)
        finally:
            end_own(running)
        self.assertEqual(running.returncode, 2)
        self.assertEqual(self.receipt()['note'], 'interrupted')

    # --- time, processes, locks ----------------------------------------------------------------

    def orphan_pid(self):
        with open(self.seen + '.child') as handle:
            return int(handle.read())

    def gone(self, pid):
        for _ in range(100):
            if not alive(pid):
                return True
            time.sleep(0.05)
        return False

    def test_timeout_kills_the_whole_group_and_cleans_scratch(self):
        others = self.sentinels()
        started = time.monotonic()
        code, out = self.gate('--pr', '7', '--post-status', '--timeout-total', '4', act='hang')
        self.assertEqual(code, 1, out)
        self.assertLess(time.monotonic() - started, 40)
        self.assertEqual(self.step('shared/test/actor.js')['outcome'], 'timeout')
        self.assertIn('timed out', self.fields(self.posts()[0])['description'])
        self.assertTrue(self.gone(self.orphan_pid()), 'a grandchild survived the timeout')
        self.assert_no_scratch()
        self.assert_untouched(others)

    def test_a_child_left_by_a_passing_step_is_killed(self):
        others = self.sentinels()
        code, out = self.gate(act='orphan')
        self.assertEqual(code, 0, out)
        self.assertTrue(self.gone(self.orphan_pid()), 'a grandchild outlived its step')
        self.assert_untouched(others)

    def test_termination_posts_nothing_and_cleans_up(self):
        others = self.sentinels()
        running = subprocess.Popen(self.command('--pr', '7', '--post-status'),
                                   env=dict(self.env, ACT='hang'), stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, text=True)
        for _ in range(300):
            if os.path.exists(self.seen + '.child') and os.path.getsize(self.seen + '.child'):
                break
            time.sleep(0.1)
        running.send_signal(signal.SIGTERM)
        try:
            out, _ = running.communicate(timeout=60)
        finally:
            end_own(running)
        self.assertEqual(running.returncode, 2, out)
        self.assertEqual(self.posts(), [])
        self.assertTrue(self.gone(self.orphan_pid()), 'a grandchild survived SIGTERM')
        self.assert_no_scratch()
        self.assert_free(self.env['TWINDESK_XCODE_LOCK'])
        self.assert_untouched(others)

    def assert_free(self, path):
        with open(path, 'a') as handle:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_a_held_shared_lock_is_waited_for_then_reported_and_left_alone(self):
        path = self.env['TWINDESK_XCODE_LOCK']
        with open(path, 'a') as holder:
            fcntl.flock(holder, fcntl.LOCK_EX)
            inode = os.stat(path).st_ino
            code, out = self.gate('--pr', '7', '--post-status')
            self.assertEqual(code, 2, out)
            self.assertEqual(os.stat(path).st_ino, inode)
            with open(path, 'a') as other, self.assertRaises(BlockingIOError):
                fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.assertEqual(self.step('shared/test/actor.js')['outcome'], 'environment')
        self.assertEqual(self.step('shared/test/pure.js')['outcome'], 'pass')
        self.assertFalse(os.path.exists(self.seen), 'the step ran without its lock')
        self.assertEqual(self.fields(self.posts()[0])['state'], 'failure')

    def test_a_budget_spent_waiting_for_a_lock_is_not_a_timeout_failure(self):
        with open(self.env['TWINDESK_XCODE_LOCK'], 'a') as holder:
            fcntl.flock(holder, fcntl.LOCK_EX)
            code, out = self.gate('--timeout-total', '3',
                                  env={'TWINDESK_SHARED_LOCK_WAIT_SECONDS': '60'})
        self.assertEqual(code, 2, out)

    def test_cleanup_that_cannot_finish_is_not_a_success(self):
        others = self.sentinels()
        env = dict(self.env, TWINDESK_ISOLATION='off')
        args = self.command('--pr', '7', '--post-status', '--plan-check',
                            'sleep 8 >/dev/null 2>&1 &', '--plan-check', 'true')[2:]
        out = io.StringIO()
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(LC, 'GRACE', 0.3), \
                mock.patch.object(LC, 'signal_group', lambda process, sig: None), \
                contextlib.redirect_stdout(out):
            code = LC.execute(LC.parse_args(args), time.monotonic())
        out = out.getvalue()
        self.assertEqual(code, 2, out)
        receipt = self.receipt()
        self.assertEqual(receipt['result'], 'environment')
        [survivor] = receipt['survivors']
        self.assertRegex(survivor, r'^pid \d+ \(.*sleep\)$')
        self.assertIn('still running: ' + survivor, out)
        self.assertNotIn('plan-check-2', [s['name'] for s in receipt['steps']])
        self.assertEqual(self.fields(self.posts()[0])['state'], 'failure')
        self.assertTrue(os.path.isdir(self.env['TWINDESK_COMPILE_SLOT']), 'the slot was released')
        self.assertTrue(glob.glob(os.path.join(self.scratch, '*')), 'scratch was removed')
        self.assert_untouched(others)
        self.assertTrue(self.gone_within(int(survivor.split()[1]), 20))

    def gone_within(self, pid, seconds):
        end = time.monotonic() + seconds
        while alive(pid) and time.monotonic() < end:
            time.sleep(0.2)
        return not alive(pid)

    def test_a_reaped_leader_is_never_signalled(self):
        process = subprocess.Popen(['true'], start_new_session=True)
        process.wait(timeout=10)
        with mock.patch.object(os, 'killpg') as killpg:
            LC.signal_group(process, signal.SIGKILL)
        killpg.assert_not_called()

    def test_a_group_that_cannot_be_listed_fails_closed(self):
        process = subprocess.Popen(['true'], start_new_session=True)
        with mock.patch.object(LC, 'process_table', return_value=None), mock.patch.object(LC, 'GRACE', 0.3):
            self.assertIn('could not be listed', LC.end_group(process)[0])

    def test_without_the_sandbox_every_run_step_is_locked(self):
        code, out = self.gate(env={'TWINDESK_ISOLATION': 'off'})
        self.assertEqual(code, 0, out)
        self.assertEqual(self.step('shared/test/pure.js')['locks'],
                         [self.env['TWINDESK_XCODE_LOCK']])

    def test_the_step_holds_its_lock_and_releases_it(self):
        code, out = self.gate(act='locks')
        self.assertEqual(code, 0, out)
        self.assert_free(self.env['TWINDESK_XCODE_LOCK'])

    @unittest.skipUnless(os.path.exists('/usr/bin/lockf'), 'needs lockf')
    def test_lockf_holders_are_respected(self):
        path = self.env['TWINDESK_XCODE_LOCK']
        holder = subprocess.Popen(['/usr/bin/lockf', '-k', path, 'sh', '-c',
                                   'echo held; exec sleep 30'], stdout=subprocess.PIPE, text=True,
                                  start_new_session=True)
        try:
            self.assertEqual(holder.stdout.readline().strip(), 'held')
            code, out = self.gate()
            self.assertEqual(code, 2, out)
            with open(self.receipt()['log']) as log:
                self.assertIn('lock busy', log.read())
        finally:
            self.assertEqual(LC.end_group(holder), [])
            holder.stdout.close()
        self.assertTrue(os.path.exists(path))

    def test_another_gate_run_is_waited_for_then_reported(self):
        with open(self.env['TWINDESK_CHECK_LOCK'], 'a') as holder:
            fcntl.flock(holder, fcntl.LOCK_EX)
            code, out = self.gate('--pr', '7', '--post-status')
        self.assertEqual(code, 2, out)
        self.assertEqual(self.posts(), [])

    def test_default_gate_lock_is_shared_only_by_the_same_worktree(self):
        lane, alias = os.path.join(self.work, 'lane'), os.path.join(self.work, 'alias')
        self.git('worktree', 'add', '-q', '--detach', lane, self.sha)
        os.symlink(self.repo, alias)
        self.env.update(HOME=self.work, TWINDESK_CHECK_LOCK='', TWINDESK_SHARED_LOCK_WAIT_SECONDS='0')
        code, out = self.gate()
        self.assertEqual(code, 0, out)
        [path] = glob.glob(os.path.join(self.work, 'orca/tmp/twindesk-local-check*.lock'))
        with open(path, 'a') as holder:
            fcntl.flock(holder, fcntl.LOCK_EX)
            code, out = self.gate(worktree=alias)
            self.assertEqual(code, 2, out)
            self.assertIn('another TwinDesk check holds ' + path, out)
            code, out = self.gate(worktree=lane)
            self.assertEqual(code, 0, out)

    def test_plan_check_gradle_must_not_reuse_an_earlier_build(self):
        for command in ('cd android && ./gradlew test',
                        'cd android && ./gradlew --no-build-cache test',
                        'cd android && ./gradlew --rerun-tasks test',
                        './gradlew --no-build-cache --rerun-tasks a && ./gradlew b'):
            code, out = self.gate('--plan-check', command)
            self.assertNotEqual(code, 0, out)
            self.assertIn('must pass --no-build-cache --rerun-tasks', out)
        fresh = '(: ./gradlew test --no-build-cache --rerun-tasks); : "gradlew --rerun-tasks --no-build-cache"'
        code, out = self.gate('--plan-check', fresh)
        self.assertEqual(code, 0, out)

    def test_plan_check_holds_both_locks_and_the_slot(self):
        command = 'test -d "$TWINDESK_COMPILE_SLOT"'
        code, out = self.gate('--plan-check', command)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.step('plan-check-1')['locks'],
                         [self.env[k] for k in ('TWINDESK_XCODE_LOCK', 'TWINDESK_GRADLE_LOCK',
                                                'TWINDESK_COMPILE_SLOT')])
        self.assertFalse(os.path.exists(self.env['TWINDESK_COMPILE_SLOT']))

    def test_only_proven_interpreter_plan_checks_bypass_the_locks(self):
        self.write('check.py', "from pathlib import Path\n"
                   "assert Path('shared/thing.js').read_text().strip() == 'module.exports = 1;'\n")
        self.write('caught.py', "import subprocess\ntry: subprocess.run(['/usr/bin/true'])\n"
                   "except OSError: pass\n")
        self.sha = self.commit('python check')
        args = ('--base', self.sha, '--plan-check', 'node shared/test/pure.js',
                '--plan-check', 'python3 check.py', '--plan-check', 'node shared/test/actor.js',
                '--plan-check', 'python3 caught.py')
        with open(self.env['TWINDESK_XCODE_LOCK'], 'a') as holder:
            fcntl.flock(holder, fcntl.LOCK_EX)
            code, out = self.gate(*args)
        self.assertEqual(code, 2, out)
        for name in ('plan-check-1', 'plan-check-2'):
            step = self.step(name)
            self.assertEqual((step.get('isolated'), step['locks'], step['outcome']),
                             (True, [], 'pass'), step)
        self.assertEqual(self.step('plan-check-3')['outcome'], 'environment')
        self.assertEqual(self.step('plan-check-4')['outcome'], 'environment')
        self.assertFalse(os.path.exists(self.seen))
        code, out = self.gate(*args, env={'TWINDESK_ISOLATION': 'off'})
        self.assertEqual(code, 0, out)
        for name in ('plan-check-1', 'plan-check-2', 'plan-check-3', 'plan-check-4'):
            self.assertEqual(len(self.step(name)['locks']), 3)

    def test_shared_suites_follow_their_first_matching_change(self):
        self.write('mac/test/both.js', '// other.js and thing.js\n')
        self.write('shared/test/direct.js', '// thing.js\n')
        tracked = self.git('ls-files').splitlines() + ['mac/test/both.js', 'shared/test/direct.js']
        changed = ['shared/other.js', 'shared/test/direct.js', 'shared/thing.js']
        steps, _ = LC.plan_steps(self.repo, tracked, changed, 'fast', [])
        self.assertEqual([s.name for s in steps if s.isolate and s.node],
                         ['mac/test/both.js', 'shared/test/direct.js',
                          'shared/test/actor.js', 'shared/test/pure.js'])

    def test_sandbox_attempts_overlap_but_logs_and_retries_stay_in_order(self):
        # A predeclared skip between actor.js and pure.js must not drain the pool.
        self.write('shared/test/mac-sidebar-hidden.js', '// thing.js\n')
        self.sha = self.commit('gated')
        barrier = threading.Barrier(2, timeout=5)

        def attempt(iso, argv, cwd, seconds, log, survivors):
            barrier.wait()
            log.write(('trial ' + argv[-1] + '\n').encode())
            return (1 if argv[-1].endswith('actor.js') else 0), []

        with mock.patch.dict(os.environ, dict(self.env, TWINDESK_CHECK_WORKERS='2'), clear=True), \
                mock.patch.object(LC.Isolation, 'works', return_value=True), \
                mock.patch.object(LC.Isolation, 'run', attempt), contextlib.redirect_stdout(io.StringIO()):
            code = LC.execute(LC.parse_args(self.command()[2:]), time.monotonic())
        self.assertEqual(code, 0)
        actor, gated, pure = self.receipt()['steps'][-3:]
        self.assertEqual((gated['name'], gated['outcome']), ('shared/test/mac-sidebar-hidden.js', 'skip'))
        self.assertEqual((actor['name'], actor['locks']),
                         ('shared/test/actor.js', [self.env['TWINDESK_XCODE_LOCK']]))
        self.assertTrue(pure['isolated'])
        with open(self.receipt()['log']) as log:
            text = log.read()
        self.assertLess(text.index('trial shared/test/actor.js'), text.index('running under its lock'))
        self.assertLess(text.index('running under its lock'), text.index('trial shared/test/pure.js'))

    def test_free_workers_refill_before_a_slow_suite_finishes(self):
        names = ['a.js', 'b.js', 'c.js', 'd.js', 'mac/mesh/test/mesh-tiebreak.test.js',
                 'shared/test/relay.js', 'last.js']
        steps = [LC.node_step(self.repo, name) for name in names]
        first_wave = threading.Barrier(4, timeout=5)
        refilled = threading.Event()

        def attempt(argv, cwd, seconds, log, survivors):
            name = argv[-1]
            if name == 'd.js':
                refilled.set()
            elif name != 'last.js':
                first_wave.wait()
                if name == names[4]:
                    self.assertEqual(seconds, 180)
                    self.assertTrue(refilled.wait(5))
            return 0, []

        isolation = mock.Mock(run=attempt)
        context = dict(root=self.repo, scratch=self.work, deadline=time.monotonic() + 300,
                       isolation=isolation, survivors=[])
        results = list(LC.sandbox_batches(steps, context))
        self.assertEqual([s.name for s, _ in results], names)
        self.assertEqual([s.name for s, a in results if a is None], ['shared/test/relay.js'])

    def test_later_sandbox_survivor_prevents_earlier_locked_retry(self):
        steps = [LC.node_step(self.repo, name) for name in ('shared/test/actor.js', 'b.js')]
        barrier = threading.Barrier(2, timeout=5)

        def attempt(iso, argv, cwd, seconds, log, survivors):
            barrier.wait()
            if argv[-1] == 'b.js':
                survivors.append('pid 42 (fixture)')
                return 0, []
            return 1, []

        with mock.patch.dict(os.environ, self.env, clear=True), \
                mock.patch.object(LC, 'plan_steps', return_value=(steps, [])), \
                mock.patch.object(LC.Isolation, 'works', return_value=True), \
                mock.patch.object(LC.Isolation, 'run', attempt), contextlib.redirect_stdout(io.StringIO()):
            code = LC.execute(LC.parse_args(self.command()[2:]), time.monotonic())
        self.assertEqual(code, 2)
        self.assertFalse(os.path.exists(self.seen))
        self.assertEqual(self.receipt()['survivors'], ['pid 42 (fixture)'])
        self.assertEqual([(s['outcome'], s['locks']) for s in self.receipt()['steps']],
                         [('environment', []), ('environment', [])])

    def run_sandbox_pair(self, second):
        steps = [LC.node_step(self.repo, name) for name in ('a_pass.js', second)]
        if second == 'b_survivor.js':
            steps.append(LC.Step('must not run', [['true']]))
        barrier = threading.Barrier(2, timeout=5)

        def attempt(iso, argv, cwd, seconds, log, survivors):
            barrier.wait()
            log.write(('trial ' + argv[-1] + ' token=fixture\n').encode())
            if argv[-1] == 'b_hang.js':
                time.sleep(seconds)
                return None, []
            time.sleep(0.1)
            if argv[-1] == 'b_survivor.js':
                survivors.append('pid 42 (fixture)')
            return 0, []

        with mock.patch.dict(os.environ, self.env, clear=True), \
                mock.patch.object(LC, 'plan_steps', return_value=(steps, [])), \
                mock.patch.object(LC.Isolation, 'works', return_value=True), \
                mock.patch.object(LC.Isolation, 'run', attempt), \
                contextlib.redirect_stdout(io.StringIO()) as out:
            code = LC.execute(LC.parse_args(self.command('--timeout-total', '3')[2:]), time.monotonic())
        receipt = self.receipt()
        first, last = receipt['steps']
        self.assertEqual((first['name'], first['outcome']), ('a_pass.js', 'pass'))
        self.assertTrue(first['isolated'])
        self.assertGreater(first['seconds'], 0)
        self.assertEqual(last['name'], second)
        self.assertEqual(last['locks'], [])
        with open(receipt['log']) as log:
            text = log.read()
        self.assertLess(text.index('trial a_pass.js'), text.index('trial ' + second))
        self.assertIn(last['note'], text)
        self.assertNotIn('timed out before', text)
        return code, last, out.getvalue()

    def test_parallel_timeout_keeps_the_pass_and_the_timed_out_attempt(self):
        code, last, out = self.run_sandbox_pair('b_hang.js')
        self.assertEqual((code, last['outcome']), (1, 'timeout'), out)
        self.assertGreater(last['seconds'], 0)
        self.assertIn('trial b_hang.js token=<redacted>', out)
        self.assertNotIn('token=fixture', out)

    def test_parallel_survivor_stops_after_recording_the_responsible_step(self):
        code, last, out = self.run_sandbox_pair('b_survivor.js')
        self.assertEqual((code, last['outcome']), (2, 'environment'), out)
        self.assertEqual(last['note'], 'cleanup: survived: pid 42 (fixture)')
        self.assertEqual(self.receipt()['survivors'], ['pid 42 (fixture)'])

    def test_native_buckets_overlap_with_private_output_and_ordered_receipts(self):
        steps = [LC.node_step(self.repo, 'trial.js'), *LC.network_steps(self.repo)[:2],
                 *[LC.Step(name, [[name]], ['xcode'], bucket='swift') for name in ('slow', 'fast')],
                 *[LC.gradle_step(project, 'test', []) for project in ('android', 'android-tv')]]
        trial = threading.Barrier(2, timeout=5)
        builds = threading.Barrier(3, timeout=5)
        finished = threading.Event()
        seen, scratch = [], set()

        def attempt(iso, argv, cwd, seconds, log, survivors):
            trial.wait()
            return 0, []

        def spawn(argv, cwd, env, log, seconds, survivors):
            name = argv[1] if argv[0] == 'go' else (
                os.path.basename(cwd) if argv[0] == './gradlew' else argv[0])
            seen.append(name)
            scratch.add(env['TMPDIR'])
            gradle = name.startswith('android')
            path = self.env['TWINDESK_GRADLE_LOCK' if gradle else 'TWINDESK_XCODE_LOCK']
            with self.assertRaises(BlockingIOError):
                self.assert_free(path)
            if gradle or argv[0] == 'go':
                self.assertTrue(os.path.isdir(self.env['TWINDESK_COMPILE_SLOT']))
            if name == 'vet':
                trial.wait()
            if name in ('slow', 'fast', 'android'):
                builds.wait()
            if name == 'slow':
                self.assertTrue(finished.wait(5))
            log.write(('private output ' + name + '\n').encode())
            if name == 'fast':
                finished.set()
            return 0, None

        with mock.patch.dict(os.environ, dict(self.env, TWINDESK_CHECK_WORKERS='2'), clear=True), \
                mock.patch.object(LC, 'plan_steps', return_value=(steps, [])), \
                mock.patch.object(LC.Isolation, 'works', return_value=True), \
                mock.patch.object(LC.Isolation, 'run', attempt), mock.patch.object(LC, 'spawn', spawn), \
                contextlib.redirect_stdout(io.StringIO()) as out:
            code = LC.execute(LC.parse_args(self.command()[2:]), time.monotonic())
        self.assertEqual(code, 0, out.getvalue())
        self.assertEqual([n for n in seen if n not in ('slow', 'fast')],
                         ['vet', 'test', 'android', 'android-tv'])
        self.assertEqual(len(scratch), 6)
        records = self.receipt()['steps']
        self.assertEqual([r['name'] for r in records], [s.name for s in steps])
        self.assertEqual([r['outcome'] for r in records], ['pass'] * len(steps))
        with open(self.receipt()['log']) as log:
            self.assertEqual(re.findall(r'^private output (.*)$', log.read(), re.M),
                             ['vet', 'test', 'slow', 'fast', 'android', 'android-tv'])
        self.assert_no_scratch()
        self.assertFalse(os.path.exists(self.env['TWINDESK_COMPILE_SLOT']))

    def test_swift_pool_preserves_failure_and_timeout_and_stops_on_survivor(self):
        steps = [LC.Step(name, [[name]], ['xcode'], timeout=2, bucket='swift')
                 for name in ('fail', 'timeout', 'survivor', 'pending')]
        steps[-1].bucket = None  # a serial barrier after the pool
        started = threading.Barrier(2, timeout=5)
        released = threading.Event()

        def spawn(argv, cwd, env, log, seconds, survivors):
            self.assertTrue(0 < seconds <= 2)
            if argv[0] == 'fail':
                started.wait()
                return 7, None
            if argv[0] == 'timeout':
                started.wait()
                self.assertTrue(released.wait(5))
                return None, None
            self.assertEqual(argv[0], 'survivor')
            survivors.append('fixture group')
            released.set()
            return 0, None

        with mock.patch.dict(os.environ, dict(self.env, TWINDESK_CHECK_WORKERS='2'), clear=True), \
                mock.patch.object(LC, 'plan_steps', return_value=(steps, [])), \
                mock.patch.object(LC.Isolation, 'works', return_value=False), \
                mock.patch.object(LC, 'spawn', spawn), contextlib.redirect_stdout(io.StringIO()) as out:
            code = LC.execute(LC.parse_args(self.command()[2:]), time.monotonic())
        self.assertEqual(code, 1, out.getvalue())
        receipt = self.receipt()
        self.assertEqual([(r['name'], r['exit'], r['outcome']) for r in receipt['steps']],
                         [('fail', 7, 'failure'), ('timeout', None, 'timeout'),
                          ('survivor', 0, 'environment')])
        self.assertEqual(receipt['survivors'], ['fixture group'])
        self.assert_free(self.env['TWINDESK_XCODE_LOCK'])
        self.assertTrue(os.listdir(self.scratch))

    def test_no_lock_is_held_while_another_is_waited_for(self):
        def free(path):
            with open(path, 'a') as handle:
                try:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    return False
            return True

        running = None
        with open(self.env['TWINDESK_GRADLE_LOCK'], 'a') as holder:
            fcntl.flock(holder, fcntl.LOCK_EX)
            running = subprocess.Popen(  # plan checks need the Apple lock, then Gradle, then the slot
                self.command('--plan-check', 'true'),
                env=dict(self.env, TWINDESK_SHARED_LOCK_WAIT_SECONDS='60'),
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            self.addCleanup(end_own, running)
            for line in running.stdout:  # the step before the plan check
                if line.rstrip().endswith('shared/test/pure.js'):
                    break
            time.sleep(1.5)
            seen = []
            for _ in range(20):
                seen.append(free(self.env['TWINDESK_XCODE_LOCK']))
                time.sleep(0.05)
            self.assertIsNone(running.poll())
            self.assertTrue(any(seen), 'the Apple lock was held idle while Gradle was waited for')
            self.assertFalse(os.path.exists(self.env['TWINDESK_COMPILE_SLOT']))
        out, _ = running.communicate(timeout=60)
        self.assertEqual(running.returncode, 0, out)
        step = self.step('plan-check-1')
        self.assertEqual(step['outcome'], 'pass')
        self.assertEqual(len(step['locks']), 3)
        self.assertGreaterEqual(step['wait_seconds'], 1.0)
        self.assertLess(step['seconds'], 1.0, 'the wait was counted as execution time')
        self.assertIn('waited', out)

    def test_a_slot_someone_else_holds_is_not_removed(self):
        slot = self.env['TWINDESK_COMPILE_SLOT']
        os.mkdir(slot)
        code, out = self.gate('--plan-check', 'true')
        self.assertEqual(code, 2, out)
        self.assertTrue(os.path.isdir(slot))

    def test_android_runs_offline_under_the_gradle_lock(self):
        args = os.path.join(self.work, 'gradle.args')
        self.write('android/gradlew', '#!/bin/sh\necho "$@" > "%s"\n' % args, mode=0o755)
        self.write('android/app/src/main/java/Foo.kt', 'x\n')
        self.write('android/app/src/test/java/FooTest.kt', 'x\n')
        self.sha = self.commit('android')
        code, out = self.gate()
        self.assertEqual(code, 0, out)
        with open(args) as handle:
            self.assertEqual(handle.read().strip(), '-Dorg.gradle.vfs.watch=false --offline '
                             '--no-build-cache --rerun-tasks '
                             ':app:testFullDebugUnitTest --tests *FooTest')
        self.assertIn(self.env['TWINDESK_GRADLE_LOCK'], self.step('gradle-android')['locks'])

    def test_docs_rules_fail_the_run(self):
        self.write('CLAUDE.md', 'other\n')
        self.sha = self.commit('claude')
        code, out = self.gate()
        self.assertEqual(code, 1, out)
        self.assertEqual(self.step('docs-budget')['outcome'], 'failure')


class Text(unittest.TestCase):
    def test_credentials_are_redacted(self):
        secret = 'FAKEfake0123456789'
        for line in ('Authorization: Bearer ' + secret, 'authorization: Basic ' + secret,
                     '{"Authorization": "Bearer %s"}' % secret, 'key sk-ant-api03-' + secret,
                     'key sk-' + secret, 'join tskey-auth-' + secret, 'Cookie: session=' + secret,
                     'Set-Cookie: id=%s; Path=/' % secret,
                     'https://someone:%s@example.invalid/x' % secret,
                     'AWS_SECRET_ACCESS_KEY=' + secret, 'NPM_TOKEN=' + secret,
                     'CLIENT_SECRET=' + secret, 'DB_PASSWORD="two words %s"' % secret,
                     'OPENAI_API_KEY=' + secret, "{'X_TOKEN': '%s'}" % secret):
            self.assertNotIn(secret, LC.sanitize(line), line)

    def test_ordinary_text_is_kept(self):
        for line in ('AssertionError: expected 1 to equal 2', 'disk-usage-report failed',
                     'https://example.invalid/a@b'):
            self.assertEqual(LC.sanitize(line), line)


class Locks(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.mkdtemp(prefix='lcl-')
        self.addCleanup(shutil.rmtree, self.work, True)
        self.lock = LC.FileLock(os.path.join(self.work, 'some.lock'))
        self.addCleanup(self.lock.release)

    def test_a_blocking_wait_gets_a_turn_between_contenders(self):
        # Each contender gives the other time to wake, then queues again during its turn.
        code = """import fcntl, sys, time
with open(sys.argv[1], 'a') as f:
    for i in range(200):
        fcntl.flock(f, fcntl.LOCK_EX)
        if not i: print('held', flush=True)
        time.sleep(0.03)
        fcntl.flock(f, fcntl.LOCK_UN)
        time.sleep(0.002)
"""
        for _ in range(2):
            child = subprocess.Popen([sys.executable, '-IS', '-c', code, self.lock.path],
                                     stdout=subprocess.PIPE)
            self.addCleanup(child.stdout.close)
            self.addCleanup(end_own, child)
            self.assertEqual(child.stdout.readline(), b'held\n')
        with mock.patch.object(fcntl, 'flock', wraps=fcntl.flock) as flock:
            self.assertTrue(self.lock.acquire(time.monotonic() + 2))
            self.assertEqual(flock.call_count, 1, 'retried a nonblocking probe')
        with open(self.lock.path, 'a') as other, self.assertRaises(BlockingIOError):
            fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_wait_timeout_and_interrupt_leave_no_lock_or_descriptor(self):
        wanted = [('xcode', self.lock)]
        with open(self.lock.path, 'a') as holder:
            fcntl.flock(holder, fcntl.LOCK_EX)
            before = set(os.listdir('/dev/fd'))
            start = time.monotonic()
            self.assertEqual(LC.acquire_all(wanted, start + 0.25), 'xcode')
            self.assertTrue(0.25 <= time.monotonic() - start < 0.75)
            self.assertIsNone(self.lock.fd)
            self.assertEqual(set(os.listdir('/dev/fd')), before)
            with mock.patch.object(self.lock, '_wait', side_effect=AssertionError):
                self.assertEqual(LC.acquire_all(wanted, time.monotonic() + 5, {'xcode'}), 'xcode')

            original = signal.signal(signal.SIGINT, lambda sig, frame: LC.SIGNALS.append(sig))
            try:
                with mock.patch.object(LC, 'SIGNALS', []):
                    timer = threading.Timer(0.15, signal.raise_signal, [signal.SIGINT])
                    start = time.monotonic()
                    timer.start()
                    try:
                        with self.assertRaises(LC.Interrupted):
                            LC.acquire_all(wanted, start + 5)
                    finally:
                        timer.join()
                    self.assertLess(time.monotonic() - start, 1)
            finally:
                signal.signal(signal.SIGINT, original)
            self.assertIsNone(self.lock.fd)
            self.assertEqual(set(os.listdir('/dev/fd')), before)
        self.assertTrue(self.lock.try_acquire())

    def test_a_replaced_lock_file_is_locked_again(self):
        path = self.lock.path
        real, calls = fcntl.flock, []

        def flock(fd, how):
            if not calls:  # replaced between our open and our lock
                os.unlink(path)
                open(path, 'w').close()
            calls.append(fd)
            return real(fd, how)

        with mock.patch.object(LC.fcntl, 'flock', flock):
            self.assertTrue(self.lock.acquire(time.monotonic() + 5))
        self.assertEqual(os.fstat(self.lock.fd).st_ino, os.stat(path).st_ino)
        self.lock.release()

        first = LC.FileLock(os.path.join(self.work, 'first.lock'))
        self.addCleanup(first.release)
        wanted = [('xcode', first), ('gradle', self.lock)]
        wait = self.lock._wait

        def replace(deadline):
            with open(first.path, 'a') as probe:
                fcntl.flock(probe, fcntl.LOCK_EX | fcntl.LOCK_NB)
            os.unlink(path)
            open(path, 'w').close()
            fcntl.flock(holder, fcntl.LOCK_UN)
            return wait(deadline)

        with open(path, 'a') as holder, mock.patch.object(self.lock, '_wait', replace):
            fcntl.flock(holder, fcntl.LOCK_EX)
            self.assertIsNone(LC.acquire_all(wanted, time.monotonic() + 5))
        self.assertEqual(os.fstat(first.fd).st_ino, os.stat(first.path).st_ino)
        self.assertEqual(os.fstat(self.lock.fd).st_ino, os.stat(path).st_ino)


@unittest.skipUnless(SANDBOX, 'needs macOS sandbox-exec')
class Sandbox(unittest.TestCase):
    def setUp(self):
        self.work = os.path.realpath(tempfile.mkdtemp(prefix='lcx-'))
        self.addCleanup(shutil.rmtree, self.work, True)
        self.tree = os.path.join(self.work, 'tree')
        os.makedirs(self.tree)
        self.log_path = os.path.join(self.work, 'log')
        self.log = open(self.log_path, 'ab')
        self.addCleanup(self.log.close)
        self.survivors = []
        self.iso = LC.Isolation(self.work, os.path.dirname(NODE), None)

    def run_js(self, text, name='t.js'):
        with open(os.path.join(self.tree, name), 'w') as handle:
            handle.write(text)
        offset = self.log.tell()
        code, attempts = self.iso.run(['node', name], self.tree, 30, self.log, self.survivors)
        return code, attempts, LC.log_tail(self.log_path, offset)

    def test_the_kernel_refuses_programs_outside_writes_and_signals(self):
        other = subprocess.Popen(['sleep', '120'])
        self.addCleanup(end_own, other)
        outside = os.path.join(self.work, 'outside')
        code, attempts, out = self.run_js('''
const cp = require('child_process'), fs = require('fs'), os = require('os');
function denied(name, f) { try { f(); console.log(name, 'ALLOWED'); } catch (e) { console.log(name, e.code); } }
denied('write', () => fs.writeFileSync(%s, 'x'));
denied('tree', () => fs.writeFileSync('inside-tree', 'x'));
denied('signal', () => process.kill(%d, 'SIGTERM'));
denied('compiler', () => { const r = cp.spawnSync('/usr/bin/swiftc', ['--version']); if (r.error) throw r.error; });
denied('own-temp', () => fs.writeFileSync(os.tmpdir() + '/ok', 'x'));
''' % (json.dumps(outside), other.pid))
        self.assertEqual(code, 0, out)
        for line in ('write EPERM', 'tree EPERM', 'signal EPERM', 'compiler EPERM',
                     'own-temp ALLOWED'):
            self.assertIn(line, out)
        self.assertEqual(attempts, ['/usr/bin/swiftc'])
        self.assertFalse(os.path.exists(outside))
        self.assertIsNone(other.poll())

    def test_a_swallowed_attempt_is_still_recorded(self):
        for text in ("require('child_process').execFileSync('/usr/bin/true')",
                     "require('child_process').execSync('swiftc -version')",
                     "require('child_process').spawnSync('xcrun', ['swiftc'])",
                     "require('child_process').spawn('/bin/sh', ['-c', ':']).on('error', () => {})",
                     "require('child_process').execFile('git', ['status'], () => {})"):
            code, attempts, out = self.run_js('try { %s } catch (e) {}' % text)
            self.assertTrue(attempts, (text, code, out))
        code, attempts, out = self.run_js(
            "import { spawnSync } from 'node:child_process';\nspawnSync('/usr/bin/make');", 't.mjs')
        self.assertEqual(attempts, ['/usr/bin/make'], out)

    def test_node_started_without_the_probe_is_recorded(self):
        head = "const cp = require('child_process'), node = process.execPath;"
        for env in ("{}", "{ TLC_ATTEMPTS: process.env.TLC_ATTEMPTS }",
                    "{ NODE_OPTIONS: process.env.NODE_OPTIONS }",
                    "{ ...process.env, NODE_OPTIONS: '' }"):
            for call in ("cp.execFileSync(node, ['-e', '0'], { env: %s })",
                         "cp.spawnSync(node, { env: %s, input: '' })",
                         "cp.spawn(node, ['-e', '0'], { env: %s })"):
                code, attempts, out = self.run_js(head + call % env)
                self.assertTrue(attempts, (call % env, code, out))
        code, attempts, out = self.run_js(
            head + "cp.execFileSync(node, ['-e', '0'], { env: { ...process.env, X: '1' } });")
        self.assertEqual((code, attempts), (0, []), out)

    def test_node_may_start_node(self):
        code, attempts, out = self.run_js(
            "require('child_process').execFileSync(process.execPath, ['-e', '0']);"
            "require('child_process').execFileSync('node', ['-e', '0']);")
        self.assertEqual((code, attempts), (0, []), out)


class Unproven(Gate):
    """What the sandbox run does not prove is run again under its lock."""

    def rerun_of(self, body):
        self.write('shared/test/unproven.js', '// thing.js\n' + body)
        self.sha = self.commit('unproven')
        code, out = self.gate()
        self.assertEqual(code, 0, out)
        step = self.step('shared/test/unproven.js')
        self.assertNotIn('isolated', step)
        self.assertEqual(step['locks'], [self.env['TWINDESK_XCODE_LOCK']])


for _name in [n for n in dir(Gate) if n.startswith('test_')]:
    setattr(Unproven, _name, None)


def _unproven(body):
    return lambda self: self.rerun_of(body)


Unproven.test_an_outside_write = _unproven(
    "require('fs').writeFileSync(require('path').join(__dirname, '../../../note'), 'x');\n")
Unproven.test_a_swallowed_program = _unproven(
    "try { require('child_process').execFileSync('/usr/bin/true'); } catch (e) {}\n")
Unproven.test_a_reported_skip = _unproven("console.log('skipped: no Chrome');\n")
Unproven.test_a_child_without_the_probe = _unproven(
    "require('child_process').execFileSync(process.execPath, ['-e', '0'], { env: {} });\n")


class NoNameKills(unittest.TestCase):
    def test_nothing_looks_a_process_up_by_name_to_signal_it(self):
        banned = re.compile(r'\b(%s)\b' % '|'.join(('p' + 'kill', 'kill' + 'all', 'p' + 'grep')))
        for rel in ('local-check.py', 'local-check.test.py', 'local-build.sh',
                    'local-build.test.sh', 'cache-retention.test.sh', 'launcher-status.test.sh'):
            self.assertIsNone(banned.search(LC.read(ROOT, 'tools/build/' + rel)), rel)


class Tree(unittest.TestCase):
    """The selection against this repository's own files. Nothing is run."""

    @classmethod
    def setUpClass(cls):
        cls.tracked = subprocess.check_output(['git', '-C', ROOT, 'ls-files', '-z'],
                                              text=True).split('\0')[:-1]

    def plan(self, changed, mode='fast'):
        return LC.plan_steps(ROOT, self.tracked, changed, mode, [])[0]

    def names(self, changed, mode='fast'):
        return [s.name for s in self.plan(changed, mode)]

    def test_the_network_cache_suite_gets_the_time_it_needs(self):
        step = LC.node_step(ROOT, 'mac/test/network-cache.js')
        self.assertEqual((step.locks[:1], step.timeout), (['xcode'], 900))
        self.assertLess(1700 - 180 + step.timeout, LC.MAX_TOTAL, 'a full run and this suite fit the total')
        self.assertEqual(LC.node_step(ROOT, 'mac/test/fork-install-route-gaps.js').timeout, 180)

    def test_the_vite_plus_node_is_found_and_its_launcher_is_not(self):
        with open(os.path.join(ROOT, '.node-version')) as handle:
            wanted = handle.read().strip()
        with tempfile.TemporaryDirectory(prefix='lcn-') as home:
            real = os.path.join(home, '.local/share/vite-plus/js_runtime/node', wanted, 'bin')
            fallback = os.path.join(home, 'fallback-bin')
            os.makedirs(real)
            os.makedirs(fallback)
            for path in (os.path.join(real, 'node'), os.path.join(fallback, 'vp')):
                with open(path, 'w') as handle:
                    handle.write('#!/bin/sh\necho v%s\n' % wanted)
                os.chmod(path, 0o755)
            launcher = os.path.join(fallback, 'node')
            os.symlink('vp', launcher)
            for which, named in ((None, None), (launcher, None), (None, launcher)):
                with mock.patch.object(LC, 'HOME', home), mock.patch.dict(os.environ), \
                        mock.patch.object(LC.shutil, 'which', return_value=which):
                    os.environ.pop('TWINDESK_NODE', None)
                    if named:
                        os.environ['TWINDESK_NODE'] = named
                    self.assertEqual(LC.find_node(ROOT), real, (which, named))

    def test_docs_only_is_the_baseline(self):
        self.assertEqual(self.names(['docs/tests.md']),
                         ['docs-budget', 'shared/test/toolchain-pins.js', 'docs-reachable'])

    def test_network_runs_race_and_tagged_tests(self):
        steps = {s.name: s for s in self.plan(['network/engine/engine.go'])}
        self.assertIn('-race', steps['go-test-race'].command)
        self.assertEqual(steps['go-test-tags'].commands, [[
            'go', 'test', '-race', '-tags', 'ts_omit_logtail ts_omit_portmapper', '-count=1', './...']])
        self.assertEqual(steps['go-test-tags'].env, {'TWINDESK_NETWORK_TEST_ROOT': '{scratch}/net'})
        self.assertIn('mac/test/embedded-tailnet.test.js', steps)

    def test_areas_select_their_checks(self):
        self.assertLessEqual(set(LC.MAC_CORE), set(self.names(['mac/main.js'])))
        ios = self.names(['ios/TwinDesk/Core/PairRun.swift'])
        self.assertLessEqual({'ios/test/pair-run.swift', 'ios/test/pair-commit.swift',
                              'ios/test/unlock-forget.swift'}, set(ios))
        helper = self.names(['mac-helper/Sources/macshare-helper/ModSettle.swift'])
        self.assertIn('mac-helper/test/mod-settle.swift', helper)
        self.assertIn('mac-helper/test/portal-arrival-wiring.swift -D MULTI', helper)
        self.assertIn('tools/build/local-build.test.sh', self.names(['tools/build/local-build.sh']))
        self.assertIn('gradle-android-tv', self.names(['android-tv/app/build.gradle.kts']))

    def test_only_proof_or_a_parse_runs_without_a_lock(self):
        steps = self.plan(['network/a.go', 'android/a', 'android-tv/a', 'native/tdfast/a'], 'full')
        self.assertGreater(len(steps), 300)
        for step in steps:
            if step.locks or step.skip or step.check or step.problem:
                continue
            self.assertEqual({tuple(c[:2]) for c in step.commands}, {('node', '--check')},
                             step.name)

    def test_a_lock_that_came_back_is_waited_for_again(self):
        work = os.path.realpath(tempfile.mkdtemp(prefix='lcb-'))
        self.addCleanup(shutil.rmtree, work, True)
        context = {'root': work, 'scratch': work, 'node': None, 'node_path': None,
                   'deadline': time.monotonic() + 30, 'lock_wait': 5, 'busy': {'xcode'},
                   'starved': True, 'excerpts': [], 'survivors': [], 'isolation': None,
                   'log_path': os.path.join(work, 'log'),
                   'paths': {'xcode': os.path.join(work, 'xcode.lock')}}
        with open(context['log_path'], 'ab') as context['log']:
            record = LC.run_step(LC.Step('s', [['true']], ['xcode']), context)
        self.assertEqual(record['outcome'], 'pass')
        self.assertEqual(context['busy'], set())

    def test_gradle_fallback_filters_match_real_tests(self):
        for project, expected in (('android', ['*DiagnosticFilesTest']), ('android-tv', [])):
            filters = LC.gradle_filters(self.tracked, project, [project + '/app/build.gradle.kts'])
            self.assertEqual(filters, expected, project)
            stems = {os.path.basename(f).rsplit('.', 1)[0] for f in self.tracked
                     if f.startswith(project + '/app/src/test/') and f.endswith(('Test.kt', 'Test.java'))}
            self.assertTrue(stems, project)
            for name in filters:
                self.assertIn(name.lstrip('*'), stems, project)

    def test_the_full_syntax_check_covers_every_javascript_suffix(self):
        [syntax] = [s for s in self.plan([], 'full') if s.name == 'syntax']
        checked = [c[2] for c in syntax.commands]
        wanted = [f for f in self.tracked
                  if f.endswith(('.js', '.mjs', '.cjs')) and '/node_modules/' not in f]
        self.assertCountEqual(wanted, checked)

    def test_lock_choice(self):
        self.assertEqual(LC.locks_for("spawnSync('bash', [x])"), ['xcode'])
        self.assertEqual(LC.locks_for('./gradlew test'), ['gradle'])
        self.assertEqual(LC.locks_for('gradlew; xcodebuild'), ['xcode', 'gradle'])
        self.assertEqual(LC.locks_for('node shared/test/tetherrelay.js', sandbox=True), [])
        for command in ('swiftc main.swift', 'python3 ios/test/run-usb-loopback.py',
                        'node test.js && swift build', 'node test.js "$(make)"', 'node test.js | cat'):
            self.assertIn('xcode', LC.locks_for(command, sandbox=True), command)
        steps, _ = LC.plan_steps(ROOT, [], [], 'fast', [
            'cd android-tv && ./gradlew --no-build-cache --rerun-tasks test'])
        self.assertIn('-Dorg.gradle.vfs.watch=false', steps[-1].env['GRADLE_OPTS'])

    def test_every_swift_fixture_has_a_recipe_or_a_runner(self):
        runners = ''.join(LC.read(ROOT, f) for f in self.tracked
                          if f.startswith('ios/test/run-'))
        for name in self.tracked:
            if name.startswith(('ios/test/', 'mac-helper/test/')) and name.endswith('.swift'):
                self.assertTrue(name in LC.SWIFT or os.path.basename(name) in runners, name)
        for name, recipe in LC.SWIFT.items():
            for source in [name] + recipe['sources']:
                self.assertIn(source, self.tracked)


def parallel_suite():
    # Several fixtures patch os.environ, stdout and module globals. Keep each shard in its
    # own interpreter and let unittest handle explicit test names and flags as usual.
    tests = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    names = [case.id().split('.', 1)[1] for group in tests for case in group]
    workers = min(6, os.cpu_count() or 1, len(names))

    def run_shard(index):
        return subprocess.run([sys.executable, __file__, *names[index::workers]],
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

    started = time.monotonic()
    failed = False
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for result in pool.map(run_shard, range(workers)):
            sys.stderr.buffer.write(result.stdout)
            failed |= result.returncode != 0
    print('Ran %d tests in %.3fs across %d processes' %
          (len(names), time.monotonic() - started, workers), file=sys.stderr)
    return int(failed)


if __name__ == '__main__':
    if len(sys.argv) == 1:
        sys.exit(parallel_suite())
    unittest.main(verbosity=2)
