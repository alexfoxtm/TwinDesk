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
        with mock.patch.object(LC, 'process_table', lambda: None), mock.patch.object(LC, 'GRACE', 0.3):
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
            self.assertIn('lock busy', open(self.receipt()['log']).read())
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

    def test_lock_choice(self):
        self.assertEqual(LC.locks_for("spawnSync('bash', [x])"), ['xcode'])
        self.assertEqual(LC.locks_for('./gradlew test'), ['gradle'])
        self.assertEqual(LC.locks_for('gradlew; xcodebuild'), ['xcode', 'gradle'])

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
