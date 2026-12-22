#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Adversarial fixtures for tools/build/local-check.py.

Every run uses a disposable git repo, a stub `gh` that only records what it is asked, and lock,
log and scratch paths inside the fixture. No status is posted, no shared lock is taken and
nothing is compiled. Needs git and node.

Run from the repository root: python3 tools/build/local-check.test.py
"""

import fcntl
import glob
import importlib.util
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SCRIPT = os.path.join(ROOT, 'tools/build/local-check.py')
SPEC = importlib.util.spec_from_file_location('local_check', SCRIPT)
LC = importlib.util.module_from_spec(SPEC)
sys.dont_write_bytecode = True
SPEC.loader.exec_module(LC)

_PINNED = LC.find_node(ROOT)
NODE = os.path.join(_PINNED, 'node') if _PINNED else shutil.which('node')
NODE_VERSION = subprocess.check_output([NODE, '--version'], text=True).strip()[1:]

GH_STUB = r'''#!/usr/bin/env python3
import json, os, sys
with open(os.environ['GH_LOG'], 'a') as log:
    log.write(json.dumps(sys.argv[1:]) + '\n')
if sys.argv[1:3] == ['pr', 'view']:
    print(json.dumps({'headRefOid': open(os.environ['GH_HEAD_FILE']).read().strip()}))
elif sys.argv[1] == 'api':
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
function orphan() {
  const child = spawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});setInterval(()=>{},1000)'],
    { stdio: 'ignore' });
  child.unref();
  fs.writeFileSync(process.env.SEEN + '.child', String(child.pid));
}
if (act === 'fail') { console.log('token=hunter2 ghp_abcdef123456 assertion failed'); process.exit(1); }
if (act === 'dirty') fs.writeFileSync(path.join(root, 'left-behind.txt'), 'x');
if (act === 'commit') execFileSync('git', ['-C', root, '-c', 'user.name=f', '-c',
  'user.email=f@example.invalid', 'commit', '-qm', 'moved', '--allow-empty']);
if (act === 'move-pr') fs.writeFileSync(process.env.GH_HEAD_FILE, 'f'.repeat(40));
if (act === 'hang') { orphan(); setInterval(() => {}, 1000); }
if (act === 'orphan') orphan();
const other = process.env['TWINDESK_' + 'GRA' + 'DLE_LOCK']; // the word itself picks that lock
if (act === 'locks' && !(locked(process.env.TWINDESK_XCODE_LOCK) && !locked(other))) process.exit(7);
'''

PURE = "require('assert').strictEqual(require('../thing.js'), 1);\n"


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
        self.assertEqual(self.step('shared/test/pure.js')['locks'], [])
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
                         ((), {'sha': 'HEAD'}), (('--timeout-total', '1801'), {}),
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

    # --- time, processes, locks ----------------------------------------------------------------

    def orphan_pid(self):
        with open(self.seen + '.child') as handle:
            return int(handle.read())

    def gone(self, pid):
        for _ in range(100):
            if not alive(pid):
                return True
            time.sleep(0.05)
        os.kill(pid, signal.SIGKILL)
        return False

    def test_timeout_kills_the_whole_group_and_cleans_scratch(self):
        started = time.monotonic()
        code, out = self.gate('--pr', '7', '--post-status', '--timeout-total', '4', act='hang')
        self.assertEqual(code, 1, out)
        self.assertLess(time.monotonic() - started, 40)
        self.assertEqual(self.step('shared/test/actor.js')['outcome'], 'timeout')
        self.assertIn('timed out', self.fields(self.posts()[0])['description'])
        self.assertTrue(self.gone(self.orphan_pid()), 'a grandchild survived the timeout')
        self.assert_no_scratch()

    def test_a_child_left_by_a_passing_step_is_killed(self):
        code, out = self.gate(act='orphan')
        self.assertEqual(code, 0, out)
        self.assertTrue(self.gone(self.orphan_pid()), 'a grandchild outlived its step')

    def test_termination_posts_nothing_and_cleans_up(self):
        running = subprocess.Popen(self.command('--pr', '7', '--post-status'),
                                   env=dict(self.env, ACT='hang'), stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, text=True)
        for _ in range(300):
            if os.path.exists(self.seen + '.child') and os.path.getsize(self.seen + '.child'):
                break
            time.sleep(0.1)
        running.send_signal(signal.SIGTERM)
        out, _ = running.communicate(timeout=60)
        self.assertEqual(running.returncode, 2, out)
        self.assertEqual(self.posts(), [])
        self.assertTrue(self.gone(self.orphan_pid()), 'a grandchild survived SIGTERM')
        self.assert_no_scratch()
        self.assert_free(self.env['TWINDESK_XCODE_LOCK'])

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
            self.assertIn('lock busy', open(self.receipt()['log']).read())
        finally:
            os.killpg(holder.pid, signal.SIGKILL)
            holder.wait()
            holder.stdout.close()
        self.assertTrue(os.path.exists(path))

    def test_another_gate_run_is_waited_for_then_reported(self):
        with open(self.env['TWINDESK_CHECK_LOCK'], 'a') as holder:
            fcntl.flock(holder, fcntl.LOCK_EX)
            code, out = self.gate('--pr', '7', '--post-status')
        self.assertEqual(code, 2, out)
        self.assertEqual(self.posts(), [])

    def test_plan_check_holds_both_locks_and_the_slot(self):
        command = 'test -d "$TWINDESK_COMPILE_SLOT"'
        code, out = self.gate('--plan-check', command)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.step('plan-check-1')['locks'],
                         [self.env[k] for k in ('TWINDESK_XCODE_LOCK', 'TWINDESK_GRADLE_LOCK',
                                                'TWINDESK_COMPILE_SLOT')])
        self.assertFalse(os.path.exists(self.env['TWINDESK_COMPILE_SLOT']))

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
            self.assertEqual(handle.read().strip(), '--no-daemon --offline '
                             ':app:testFullDebugUnitTest --tests *FooTest')
        self.assertIn(self.env['TWINDESK_GRADLE_LOCK'], self.step('gradle-android')['locks'])

    def test_docs_rules_fail_the_run(self):
        self.write('CLAUDE.md', 'other\n')
        self.sha = self.commit('claude')
        code, out = self.gate()
        self.assertEqual(code, 1, out)
        self.assertEqual(self.step('docs-budget')['outcome'], 'failure')


class Proof(unittest.TestCase):
    def setUp(self):
        self.work = os.path.realpath(tempfile.mkdtemp(prefix='lcp-'))
        self.addCleanup(shutil.rmtree, self.work, True)

    def pure(self, text, **others):
        for name, body in dict(others, main=text).items():
            with open(os.path.join(self.work, name + '.js'), 'w') as handle:
                handle.write(body)
        return LC.js_graph_is_pure(self.work, 'main.js')

    def test_only_a_closed_graph_without_processes_is_pure(self):
        self.assertTrue(self.pure("const fs = require('fs'); require('./lib');",
                                  lib="module.exports = require('node:path');"))
        for text in (
                "require('child_process')", "require('node:child_process')",
                "import x from 'child_process'", "await import('child_process')",
                "const name = 'x'; require(name)", "require('./' + x)", "const r = require; r('fs')",
                "module.require(x)", "require.main.require(x)", "process.execve(a)", "require('vm')", "require('cluster')",
                "require('worker_threads')", "eval(src)", "new Function(src)()",
                "process.binding('spawn_sync')", "process.mainModule.x", "require('electron')",
                "require('./missing')", "require('../outside')", "await import(name)",
                "globalThis['requ' + 'ire']", "process.getBuiltinModule(x)"):
            self.assertFalse(self.pure(text), text)

    def test_a_process_two_imports_away_is_found(self):
        self.assertFalse(self.pure("require('./a')", a="require('./b')",
                                   b="require('child_process')"))

    def test_python_proof(self):
        path = os.path.join(self.work, 'x.py')
        for text, expected in (
                ('import os, re\nos.path.join("a")\n', True),
                ('import subprocess\n', False), ('import os\nos.system("cc")\n', False),
                ('from os import system\n', False), ('__import__("subprocess")\n', False),
                ('import helper\n', False)):
            with open(path, 'w') as handle:
                handle.write(text)
            self.assertEqual(LC.python_is_pure(path), expected, text)

    def test_a_lock_that_came_back_is_waited_for_again(self):
        context = {'root': self.work, 'scratch': self.work, 'node': None, 'node_path': None,
                   'deadline': time.monotonic() + 30, 'lock_wait': 5, 'busy': {'xcode'},
                   'starved': True, 'excerpts': [], 'log_path': os.path.join(self.work, 'log'),
                   'paths': {'xcode': os.path.join(self.work, 'xcode.lock')}}
        with open(context['log_path'], 'ab') as context['log']:
            record = LC.run_step(LC.Step('s', [['true']], ['xcode']), context)
        self.assertEqual(record['outcome'], 'pass')
        self.assertEqual(context['busy'], set())

    def test_lock_choice(self):
        self.assertEqual(LC.locks_for("spawnSync('bash', [x])"), ['xcode'])
        self.assertEqual(LC.locks_for('./gradlew test'), ['gradle'])
        self.assertEqual(LC.locks_for('gradlew; xcodebuild'), ['xcode', 'gradle'])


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

    def test_docs_only_is_the_baseline(self):
        self.assertEqual(self.names(['docs/tests.md']),
                         ['docs-budget', 'shared/test/toolchain-pins.js', 'docs-reachable'])

    def test_network_runs_race_and_tagged_tests(self):
        steps = {s.name: s for s in self.plan(['network/engine/engine.go'])}
        self.assertIn('-race', steps['go-test-race'].command)
        self.assertIn('ts_omit_logtail ts_omit_portmapper', steps['go-test-tags'].command)
        self.assertIn('TWINDESK_NETWORK_TEST_ROOT', steps['go-test-tags'].env)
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

    def test_no_compiling_step_is_unlocked(self):
        steps = self.plan(['network/a.go', 'android/a', 'android-tv/a', 'native/tdfast/a'], 'full')
        self.assertGreater(len(steps), 300)
        for step in steps:
            if step.locks or step.skip or step.check or step.problem:
                continue
            for command in step.commands:
                if command[:2] == ['node', '--check'] or command[0] == 'python3':
                    continue
                self.assertEqual(command[0], 'node', step.name)
                self.assertTrue(LC.js_graph_is_pure(ROOT, command[-1]), step.name)

    def test_every_swift_fixture_has_a_recipe_or_a_runner(self):
        runners = ''.join(LC.read(ROOT, f) for f in self.tracked
                          if f.startswith('ios/test/run-'))
        for name in self.tracked:
            if name.startswith(('ios/test/', 'mac-helper/test/')) and name.endswith('.swift'):
                self.assertTrue(name in LC.SWIFT or os.path.basename(name) in runners, name)
        for name, recipe in LC.SWIFT.items():
            for source in [name] + recipe['sources']:
                self.assertIn(source, self.tracked)


if __name__ == '__main__':
    unittest.main(verbosity=2)
