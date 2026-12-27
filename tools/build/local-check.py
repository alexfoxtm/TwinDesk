#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Local check gate: run a pull request's checks on this Mac, on one exact commit.

Run the copy from a trusted checkout against the lane's worktree:

  tools/build/local-check.py --worktree <path> --sha <40-hex> [--pr <n>] [--base <ref>]
      [--mode fast|full|release] [--plan-check "<cmd>"]... [--timeout-total <=2700]
      [--post-status] [--allow-primary]

It refuses (exit 3, no status) unless HEAD equals --sha, the tree is clean, and, with --pr,
the pull request head equals --sha. After the run it checks all three again: a moved HEAD or
pull request is stale (exit 3), a tree left dirty is a failure (exit 1).
Exit codes: 0 success, 1 failure, 2 environment, 3 refused or stale.

A step that reports a skip is never a pass, whatever it exits with: it is `skip`, or
`environment` when the reason is a missing ws or mac/node_modules. A required Gradle test task
that reports SKIPPED or NO-SOURCE fails the run even if Gradle exited 0.

SIGINT, SIGTERM and SIGHUP only set a flag, so they cannot cut cleanup, a status post or the
receipt short. The run stops at its next safe point and exits 2.

Receipt, shared with AppShare and WayPair (schema 1). It is written beside the log as
<log stem>.json:

  {"schema": 1, "repo": "owner/name", "pr": int|null, "sha": "<40-hex>", "mode": "fast",
   "steps": [{"name": str, "command": str, "exit": int|null, "seconds": float,
              "wait_seconds": float, "locks": [absolute lock path],
              "outcome": "pass|failure|environment|timeout|skip"}],
   "clean_before": bool, "clean_after": bool,
   "result": "success|failure|environment", "log": "<absolute log path>"}

"steps", "clean_before", "clean_after", "result" and "log" are always present. "base",
"areas", "status_posted" and "note" are extra. "seconds" is the step running; "wait_seconds" is
the time it queued for its locks before that, and is not part of "seconds".

Locks. One gate runs per canonical worktree unless TWINDESK_CHECK_LOCK names a common lock.
A step runs without a shared lock only when it cannot have built anything: an in-process
check, `node --check` (which only parses), or a run that passed inside a macOS sandbox. In the
sandbox the kernel allows no program but the interpreter and failing compiler shims, no write
outside the step's own temporary directory, no read of shared build output, no mach lookup and no
signal to anything outside; HOME and TMPDIR are private. A run that does not exit 0 there, tries
to start anything, or says it skipped something is run again under its lock, and only that second
run counts. Every other step holds a shared lock for its length. Without a working sandbox every
step that executes code is locked. The locks are kernel flock(2), compatible with `lockf -k`,
never unlinked and never preempted: ~/orca/tmp/appshare-xcode.lock and
~/orca/tmp/appshare-gradle.lock. A lock taken on a file that was replaced meanwhile is dropped
and taken again on the new one. A step tries Apple, Gradle, then the compile slot. On contention
it releases everything and waits for the busy lock first. A wait that runs out is an environment result.

TWINDESK_CHECK_WORKERS=1 restores serial build scheduling. Otherwise up to eight Swift fixtures
share one Apple lock, each with private scratch and output. Sandbox trials can overlap builds.
Go and Cargo precede the Swift pool, and Gradle can overlap it. All slot users remain serial.
Locked retries, port-sensitive Node suites, tools and plan checks remain barriers.

Processes. This script signals only the process group of a step it started, and only while that
step's leader is still its unreaped child, so the group id cannot belong to anyone else. It never
looks a process up by name. When something in a group survives the kill, the run stops, is not a
success, names what survived, and keeps its scratch directory and compile slot. A process that
calls setsid() leaves its group and is neither seen nor signalled.
"""

import argparse
from collections import namedtuple
from concurrent.futures import ThreadPoolExecutor
import fcntl
import hashlib
import itertools
import json
import os
import re
import shlex
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time

REPO = 'alexfoxtm/TwinDesk'
CONTEXT = 'local-check'
MAX_TOTAL = 2700
SUCCESS, FAILURE, ENVIRONMENT, REFUSED = 0, 1, 2, 3
HOME = os.path.expanduser('~')


def env_path(name, default):
    return os.path.abspath(os.environ.get(name) or os.path.join(HOME, 'orca/tmp', default))


def lock_paths(root):
    key = hashlib.sha256(os.fsencode(root)).hexdigest()[:24]
    return {
        'xcode': env_path('TWINDESK_XCODE_LOCK', 'appshare-xcode.lock'),
        'gradle': env_path('TWINDESK_GRADLE_LOCK', 'appshare-gradle.lock'),
        'gate': env_path('TWINDESK_CHECK_LOCK', 'twindesk-local-check-%s.lock' % key),
        'slot': env_path('TWINDESK_COMPILE_SLOT', 'twindesk-compile-slot'),
    }


# --- what the tree's tests need ---------------------------------------------------------------

# Suites that need longer than the usual 180 seconds even on an idle Mac.
SLOW = {'mac/test/network-cache.js': 900}

# These return early or print "skipped" and exit 0 without their tool, so they are never a pass.
GATED = {
    'shared/test/i18n-mac-window.js': 'needs Electron',
    'shared/test/i18n-player-window.js': 'needs Electron',
    'shared/test/i18n-hud-window.js': 'needs Electron',
    'shared/test/i18n-callpop-window.js': 'needs Electron',
    'shared/test/kinds-mac-window.js': 'needs Electron',
    'shared/test/deck-browser-focus.js': 'needs headless Chrome',
    'shared/test/mac-window-a11y.js': 'needs headless Chrome',
    'shared/test/mac-sidebar-hidden.js': 'needs headless Chrome',
    'shared/test/mac-row-controls.js': 'needs headless Chrome',
    'shared/test/web-narrow.js': 'needs headless Chrome',
    'shared/test/tdfast-interop.js': 'needs the native/tdfast example peer',
    'shared/test/inputlane-mesh-native.js': 'needs the native/tdfast example peer',
    'shared/test/localsend-android.js': 'needs the Kotlin compiler from the Gradle cache',
    'mac/test/mirror-toolbar-electron.js': 'needs Electron',
}
NOT_A_TEST = {'shared/test/movebench.js'}

MAC_CORE = [
    'mac/test/fork-identity.js', 'mac/test/fork-links.js', 'mac/test/fork-isolation.js',
    'mac/test/fork-ssh-isolation.test.js', 'mac/test/input-pen.js',
    'mac/test/phoneview-minimized.js', 'mac/test/phoneview-fold.js',
    'mac/test/menu-bar-title.test.js', 'mac/test/direct-pairing.test.js',
    'mac/mesh/test/phones.test.js', 'mac/mesh/test/autojoin.test.js',
]

_I = 'ios/TwinDesk/'
_C = _I + 'Core/'
_U = _I + 'UI/'
_H = 'mac-helper/Sources/macshare-helper/'


def _helper(*names, **extra):
    return dict({'sources': [_H + n + '.swift' for n in names]}, **extra)


# Standalone Swift fixtures: the production sources each one compiles with (docs/tests.md and the
# fixture's own header). Fixtures that ios/test/run-*.py compiles are not listed. The self-test
# fails when a new fixture is in neither place.
SWIFT = {
    'ios/test/connection-doctor.swift': {'sources': [_C + 'Doctor.swift']},
    'ios/test/control-labels.swift': {'sources': [], 'args': ['.'], 'reads': _U},
    'ios/test/switch-labels.swift': {'sources': [], 'args': ['.'], 'reads': _U},
    'ios/test/deck-patch.swift': {'sources': [_C + 'Proto.swift', _C + 'DeckPatch.swift']},
    'ios/test/deck-save.swift': {'sources': [_C + 'Proto.swift', _C + 'DeckWire.swift'],
                                 'args': ['shared/test/fixtures/deck-save.json']},
    'ios/test/discovery-ethernet.swift': {'sources': [_C + 'Proto.swift', _C + 'Discovery.swift']},
    'ios/test/dock-model.swift': {'sources': [_C + 'DockModel.swift']},
    'ios/test/drop-photos-unreadable.swift': {'sources': [_C + 'DropPhotos.swift'],
                                              'flags': ['-swift-version', '5']},
    'ios/test/duo-layout.swift': {'sources': [_U + 'FoldPanes.swift']},
    'ios/test/embedded-screen.swift': {'sources': [_C + 'Proto.swift', _C + 'EmbeddedScreen.swift']},
    'ios/test/fold-panes.swift': {'sources': [_U + 'FoldPanes.swift']},
    'ios/test/idle-work.swift': {'sources': [_C + 'IdleWork.swift']},
    'ios/test/laptop-power.swift': {'sources': [_C + 'Proto.swift', _C + 'LaptopPower.swift']},
    'ios/test/notif-time.swift': {'sources': [_C + 'History.swift', _C + 'Proto.swift'],
                                  'generate': 'notifs'},
    'ios/test/orientation-ask.swift': {'sources': [_U + 'OrientationAsk.swift']},
    'ios/test/pair-commit.swift': {'sources': [_C + 'PairRun.swift']},
    'ios/test/pair-run.swift': {'sources': [_C + 'PairRun.swift']},
    'ios/test/pairsync-pace.swift': {'sources': [_C + 'Proto.swift', _C + 'PairSync.swift']},
    'ios/test/photo-save-as.swift': {'sources': [_C + 'PhotoSaveAs.swift']},
    'ios/test/screen-start.swift': {'sources': [_C + 'ScreenStart.swift']},
    'ios/test/soft-keys.swift': {'sources': [_C + 'SoftKeys.swift']},
    'ios/test/soft-modifiers.swift': {'sources': [_C + 'TextFocus.swift']},
    'ios/test/store-welcome.swift': {'sources': [_C + 'PairRun.swift', _C + 'Store.swift']},
    'ios/test/text-focus.swift': {'sources': [_C + 'TextFocus.swift']},
    'ios/test/transport-name.swift': {'sources': [_C + 'Transport.swift']},
    'ios/test/unlock-forget.swift': {'sources': [_C + 'PairRun.swift', _C + 'Unlock.swift']},
    'mac-helper/test/crossing-modifier.swift': _helper('CrossingModifier'),
    'mac-helper/test/deck-concurrency.swift': _helper(
        'Deck', flags=['-framework', 'ApplicationServices', '-framework', 'IOKit']),
    'mac-helper/test/emergency-input-gate.swift': _helper('EmergencyInputGate'),
    'mac-helper/test/emergency-shortcut.swift': _helper('EmergencyShortcut', 'KeyCodes'),
    'mac-helper/test/input-source-shortcut.swift': _helper('InputSourceShortcut',
                                                           generate='input-sources'),
    'mac-helper/test/iosusb-annexb.swift': {
        'sources': ['mac-helper/Sources/macshare-iosusb/AnnexB.swift'],
        'flags': ['-framework', 'CoreMedia'],
    },
    'mac-helper/test/key-flags.swift': _helper('KeyCodes'),
    'mac-helper/test/mission-control-key.swift': _helper('KeyCodes'),
    'mac-helper/test/mod-settle.swift': _helper('ModSettle'),
    'mac-helper/test/otp-fill.swift': _helper('OtpFill'),
    'mac-helper/test/pasteboard-formats.swift': _helper(
        'PasteboardText', flags=['-I', 'mac-helper/Sources/ClipboardImageBridge/include']),
    'mac-helper/test/pasteboard-front.swift': _helper('PasteboardFront'),
    'mac-helper/test/portal-arrival-wiring.swift': _helper(
        'Capture', 'PortalEdge', 'Screens', 'PortalDeadline', 'KeyCodes', 'SyntheticMods',
        'CrossingModifier', 'PortalReturnChord', 'EmergencyShortcut', 'EmergencyInputGate',
        'FullscreenGuard', 'ModSettle', 'InputSourceShortcut', variants=[[], ['-D', 'MULTI']]),
    'mac-helper/test/portal-deadline.swift': _helper('PortalDeadline'),
    'mac-helper/test/portal-edge.swift': _helper('PortalEdge', 'Screens'),
    'mac-helper/test/portal-return-chord.swift': _helper(
        'CrossingModifier', 'PortalEdge', 'PortalReturnChord', 'KeyCodes', 'InputSourceShortcut'),
    'mac-helper/test/portal-return-key.swift': _helper('CrossingModifier'),
    'mac-helper/test/synthetic-mods.swift': _helper('SyntheticMods'),
    'mac-helper/test/text-focus-walk.swift': _helper('TextFocus'),
    'mac-helper/test/text-focus.swift': _helper('TextFocus'),
    'mac-helper/test/virtual-display-reshape.swift': _helper('VirtualDisplayReshape'),
}


# --- which lock, and the sandbox that can make one unnecessary --------------------------------

GRADLE_WORDS = re.compile(r'gradle|kotlinc|javac|\bjava\b', re.I)
APPLE_WORDS = re.compile(r'\bswift\b|swiftc|xcrun|xcodebuild|xcodegen|\bcargo\b|\bclang\b|\bgo\b|build\.sh|build-app')
# Only literal argv. Leave shell expansion, redirection and compound commands to locked bash.
INTERPRETER = re.compile(r"""(?:node|python3)(?:[ \t]+(?:[\w./:=+@%-]+|'[^']*'|"[^"$`\\]*"))+""")
SHIMS = ('swiftc', 'swift', 'xcrun', 'xcodebuild', 'xcodegen', 'gradle', 'go', 'cargo', 'rustc',
         'java', 'javac', 'kotlinc', 'clang', 'cc', 'gcc', 'make')
SHARED_OUTPUT = ('Library/Developer', 'Library/Caches', '.gradle', '.cargo', '.m2', 'go')
# A harness can announce a skip directly, by suite name, as a directive, or in a summary.
# Tagged application diagnostics such as "# [clip] not sent: skipped a password" are not results.
SKIPPED = re.compile(r'^\s*(?:(?:#\s*)?[\w./-][\w./ -]*:\s*)?skip(?:ped|ping)?\b|'
                     r'#\s*(?:skip\b|skipped\s+\d+\b)|---\s+skip\b|\[skip(?:ped)?\]|'
                     r'\b\d+ skipped\b|\bskipped\b(?=\s*(?:$|[(:=\[]|because\b|due to\b|no\b))', re.I)
# A Gradle task that runs tests: `test`, `test…Test` (testFullDebugUnitTest), the device checks, and
# any `…AndroidTest` that is not a step building or installing one, so a managed device's task counts.
GRADLE_TEST = (r'(?:test(?:[A-Z0-9]\w*Test)?|connectedCheck|deviceCheck|allDevicesCheck|'
               r'(?!(?:assemble|bundle|package|compile|javaPreCompile|generate|install|uninstall|lint)'
               r'[A-Z])\w+AndroidTest)')
NO_SKIP = re.compile(r'\bskipped[ :=]+0\b|\b0 skipped\b', re.I)
GRADLE_TASK = re.compile(r'^\s*> Task (\S+) (?:SKIPPED|NO-SOURCE)\s*$')
GRADLE_TEST_TASK = re.compile(r'(?:\S*:)?%s' % GRADLE_TEST)
# A TAP header or passing line with no directive is only a test's name, which may say "skipped".
# A test TAP did skip says so in an unescaped `# SKIP` on its result line, which this does not match.
TAP_NAME = re.compile(r'\s*(?:# Subtest:.*|(?:not )?ok (?:\d+\b|- )(?:[^#\\]|\\.|#(?!\s*skip\b))*)', re.I)
MISSING_WS = re.compile(r'(?i)(\bno |cannot find module |\bskip )\W?ws\b|mac/node_modules')
ISOLATED_LIMIT = 60
ISOLATED_WORKERS = 4
# LocalSend binds its discovery port and the relay reserves a port before spawning (as in CI).
SERIAL_NODE = {'shared/test/localsend.js', 'shared/test/relay.js'}
# Start the longest real-time socket and timeout suites first, without changing report order.
TIEBREAK = 'mac/mesh/test/mesh-tiebreak.test.js'
LONG_NODE = {TIEBREAK, 'mac/mesh/test/streams.test.js', 'mac/test/link-takeover.test.js',
             'shared/test/meshdebug.test.js'}

# Loaded into every sandboxed Node. The kernel already refuses the program; this records the
# attempt, so a test that swallows the refusal is not counted as proven.
PROBE = ''''use strict';
const cp = require('child_process');
const fs = require('fs');
const append = fs.appendFileSync.bind(fs);
const mark = process.env.TLC_ATTEMPTS;
function record(what) {
  if (mark) append(mark, String(what).slice(0, 200) + '\\n');
}
// A Node given its own environment may run without this file, so nothing it starts is seen.
function bare(env) {
  return env.TLC_ATTEMPTS !== mark || !String(env.NODE_OPTIONS || '').includes(__filename);
}
function note(file, shell, env) {
  if (shell || (file !== process.execPath && file !== 'node')) record(file);
  else if (bare(env)) record('node without the probe');
}
const start = cp.ChildProcess.prototype.spawn;
cp.ChildProcess.prototype.spawn = function (options) {
  const pairs = (options && options.envPairs) || [];
  const env = Object.fromEntries(pairs.map((p) => [p.split('=', 1)[0], p.slice(p.indexOf('=') + 1)]));
  note(options && options.file, false, env);
  return start.apply(this, arguments);
};
for (const name of ['spawnSync', 'execFileSync', 'execSync']) {
  const real = cp[name];
  cp[name] = function (file, ...rest) {
    const options = rest.find((r) => r && typeof r === 'object' && !Array.isArray(r));
    note(file, name === 'execSync' || Boolean(options && options.shell),
      (options && options.env) || process.env);
    return real.call(this, file, ...rest);
  };
}
require('module').syncBuiltinESMExports();
'''

# A Python plan check can also catch a denied launch. Require proof the hook loaded, even
# when the interpreter was passed flags such as -S that suppress sitecustomize.
PYTHON_PROBE = '''
import os, sys
def record(event, args):
    if event in ('subprocess.Popen', 'os.system', 'os.exec', 'os.posix_spawn', 'os.spawn'):
        with open(os.environ['TLC_ATTEMPTS'], 'a') as marker:
            print(event, file=marker)
sys.addaudithook(record)
with open(os.environ['TLC_ATTEMPTS'], 'a') as marker:
    print('ready', file=marker)
'''


def locks_for(text, *, sandbox=False):
    """Only a direct interpreter command can try a plan check without locks in the sandbox."""
    gradle = bool(GRADLE_WORDS.search(text))
    if sandbox and not gradle and not APPLE_WORDS.search(text) and 'ios/test/run-' not in text \
            and INTERPRETER.fullmatch(text):
        return []
    locks = ['gradle'] if gradle else []
    if not gradle or APPLE_WORDS.search(text):
        locks.insert(0, 'xcode')
    return locks


def quoted(path):
    return json.dumps(path, ensure_ascii=False)


class Isolation:
    """Runs a check so that the kernel, not a reading of its source, shows it built nothing."""

    SANDBOX = '/usr/bin/sandbox-exec'

    def __init__(self, scratch, node_dir, node_path):
        self.base = os.path.join(os.path.realpath(scratch), 'iso')
        self.node = os.path.realpath(os.path.join(node_dir, 'node'))
        self.node_path = node_path
        self.shims = os.path.join(self.base, 'shims')
        self.probe = os.path.join(self.base, 'probe.js')
        os.makedirs(self.shims)
        with open(self.probe, 'w') as handle:
            handle.write(PROBE)
        with open(os.path.join(self.base, 'sitecustomize.py'), 'w') as handle:
            handle.write(PYTHON_PROBE)
        for name in SHIMS:
            path = os.path.join(self.shims, name)
            with open(path, 'w') as handle:
                handle.write('#!%s\nif (process.env.TLC_ATTEMPTS) require("fs").appendFileSync('
                             'process.env.TLC_ATTEMPTS, "shim %s\\n");\nprocess.exit(97);\n'
                             % (self.node, name))
            os.chmod(path, 0o755)

    def command(self, argv, temp, marker):
        programs = ['(literal %s)' % quoted(self.node), '(subpath %s)' % quoted(self.shims),
                    '(literal %s)' % quoted(os.path.realpath(sys.executable)),
                    '(subpath %s)' % quoted(os.path.realpath(sys.base_prefix))]
        if argv[0] == 'node':
            programs = programs[:2]
        profile = ('(version 1)(allow default)'
                   '(deny process-exec*)(allow process-exec* %s)'
                   '(deny file-write*)(allow file-write* (subpath %s) (literal %s) (literal "/dev/null"))'
                   '(deny file-read* %s)'
                   '(deny mach-lookup)'
                   '(deny signal)(allow signal (target same-sandbox))') % (
            ' '.join(programs), quoted(temp), quoted(marker),
            ' '.join('(subpath %s)' % quoted(os.path.join(os.path.realpath(HOME), d))
                     for d in SHARED_OUTPUT))
        real = self.node if argv[0] == 'node' else shutil.which(argv[0]) or argv[0]
        return [self.SANDBOX, '-p', profile, real] + argv[1:]

    def run(self, argv, cwd, seconds, log, survivors):
        """Returns (exit code or None, what it tried to start)."""
        temp = tempfile.mkdtemp(dir=self.base)
        marker = temp + '.attempts'
        os.mkdir(os.path.join(temp, 'home'))
        env = {'PATH': os.path.dirname(self.node) + os.pathsep + self.shims,
               'HOME': os.path.join(temp, 'home'), 'TMPDIR': temp, 'TLC_ATTEMPTS': marker,
               'NODE_OPTIONS': '--require="%s"' % self.probe, 'PYTHONDONTWRITEBYTECODE': '1',
               'LANG': os.environ.get('LANG', 'en_US.UTF-8')}
        if self.node_path:
            env['NODE_PATH'] = self.node_path
        if argv[0] == 'python3':
            env['PYTHONPATH'] = self.base
        code, _ = spawn(self.command(argv, temp, marker), cwd, env, log, seconds, survivors)
        attempts = read(os.path.dirname(marker), os.path.basename(marker)).splitlines()
        if argv[0] == 'python3' and (not attempts or attempts.pop(0) != 'ready'):
            attempts.append('python without the probe')
        return code, [a for a in attempts if a]

    def works(self, log, survivors):
        """The sandbox must refuse a program and an outside write here, or it proves nothing."""
        outside = os.path.join(self.base, 'outside')
        script = ('const fs=require("fs"),cp=require("child_process");'
                  'const t=cp.spawnSync("/usr/bin/true");if(!t.error)process.exit(3);'
                  'try{fs.writeFileSync(%s,"x");process.exit(4)}catch(e){}'
                  'fs.writeFileSync(require("os").tmpdir()+"/in","x")' % json.dumps(outside))
        if not os.path.exists(self.SANDBOX):
            return False
        code, _ = self.run(['node', '-e', script], self.base, 30, log, survivors)
        return code == 0 and not os.path.exists(outside)


# --- steps ------------------------------------------------------------------------------------

class Step:
    def __init__(self, name, commands=(), locks=(), cwd='', timeout=180, env=None, slot=False,
                 node=False, check=None, skip=None, problem=None, prepare=None, show=None,
                 isolate=False, bucket=None):
        self.name, self.commands, self.locks, self.cwd = name, list(commands), list(locks), cwd
        self.timeout, self.env, self.slot, self.node = timeout, env or {}, slot, node
        self.check, self.skip, self.problem, self.prepare = check, skip, problem, prepare
        self.show, self.isolate = show, isolate
        self.bucket = bucket

    @property
    def command(self):
        if self.show:
            return self.show
        lines = [' '.join(shlex.quote(a) for a in c) for c in self.commands]
        return ' && '.join(lines) if lines else 'built-in'


def read(root, rel):
    try:
        with open(os.path.join(root, rel), encoding='utf-8', errors='replace') as handle:
            return handle.read()
    except OSError:
        return ''


def node_step(root, rel):
    if rel in GATED:
        return Step(rel, skip=GATED[rel])
    text = read(root, rel)
    runner = ['node', '--test', rel] if re.search(r'node --test|node:test', text) else ['node', rel]
    return Step(rel, [runner], locks_for(text), timeout=SLOW.get(rel, 180), node=True, isolate=True)


# One supervised process group for the whole step. Its children inherit that group, so spawn()
# enforces one deadline and verifies cleanup once. -I keeps worktree imports out of the driver.
SYNTAX_DRIVER = r'''
import json, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

def check(path):
    return subprocess.run(['node', '--check', '--', path], stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT)

with open(sys.argv[1]) as manifest, ThreadPoolExecutor(max_workers=8) as pool:
    code = 0
    for result in pool.map(check, json.load(manifest)):
        sys.stdout.buffer.write(result.stdout)
        code = code or result.returncode
sys.exit(code)
'''


def syntax_step(name, files):
    return Step(name, [['node', '--check', f] for f in sorted(files)], node=True, timeout=600,
                bucket='syntax',
                show='node --check ' + (files[0] if len(files) == 1 else '<%d files>' % len(files)))


def docs_budget(root):
    problems = []
    if os.path.getsize(os.path.join(root, 'AGENTS.md')) > 32768:
        problems.append('AGENTS.md is over 32768 bytes')
    if read(root, 'CLAUDE.md').strip() != '@AGENTS.md':
        problems.append('CLAUDE.md is not exactly @AGENTS.md')
    return problems


def baseline_steps(root):
    steps = [Step('docs-budget', check=docs_budget)]
    if os.path.isfile(os.path.join(root, 'shared/test/toolchain-pins.js')):
        steps.append(node_step(root, 'shared/test/toolchain-pins.js'))
    reach = os.environ.get('TWINDESK_REACHABLE') or os.path.join(
        HOME, '.agents/skills/agent-instructions/scripts/check_reachable.py')
    if os.path.isfile(reach):
        steps.append(Step('docs-reachable', [[sys.executable, reach, '.']], ['xcode'],
                          isolate=True, show='python3 %s .' % shlex.quote(reach)))
    else:
        steps.append(Step('docs-reachable', skip='check_reachable.py is not installed'))
    return steps


def swift_steps(name, recipe, root):
    missing = [f for f in [name] + recipe['sources'] if not os.path.isfile(os.path.join(root, f))]
    if missing:
        return [Step(name, problem=('failure', 'missing source: ' + ', '.join(missing)))]
    steps = []
    for variant in recipe.get('variants', [[]]):
        label = name + (' ' + ' '.join(variant) if variant else '')
        slug = re.sub(r'\W', '-', label)
        out = '{scratch}/' + slug
        extra, prepare = [], None
        kind = recipe.get('generate')
        if kind:
            generated = '{scratch}/' + slug + '-generated.swift'
            extra = [generated]
            prepare = (kind, generated)
        compile_ = (['xcrun', 'swiftc'] + recipe.get('flags', []) + variant + ['-o', out]
                    + extra + recipe['sources'] + [name])
        steps.append(Step(label, [compile_, [out] + recipe.get('args', [])], ['xcode'],
                          timeout=300, prepare=prepare, bucket='swift'))
    return steps


def generate(root, scratch, kind, target):
    if kind == 'input-sources':
        text = 'enum InputSources { static func selectableCount() -> Int { 2 } }\n'
    else:  # notif-time: Notifs.swift without UIKit and without the PhoneInfo tail
        lines = []
        for line in read(root, _C + 'Notifs.swift').splitlines(True):
            if line.startswith('final class PhoneInfo:'):
                break
            if line.rstrip('\n') != 'import UIKit':
                lines.append(line)
        text = ''.join(lines)
    with open(target.replace('{scratch}', scratch), 'w', encoding='utf-8') as handle:
        handle.write(text)


# The gate's verdict never rests on an earlier build. --no-build-cache stops Gradle loading a stored
# output; --rerun-tasks stops it calling a task UP-TO-DATE from the build folder the worktree still
# has (two tests read files Gradle is not told about, so an old result could be a wrong one).
GRADLE_FRESH = ('--no-build-cache', '--rerun-tasks')
# Keep a reusable daemon without leaving a watcher holding the worktree open.
GRADLE_NO_WATCH = '-Dorg.gradle.vfs.watch=false'


def gradle_step(project, task, filters):
    command = ['./gradlew', GRADLE_NO_WATCH, '--offline', *GRADLE_FRESH, task]
    for name in filters:
        command += ['--tests', name]
    return Step('gradle-' + project, [command], ['gradle'], cwd=project, timeout=900, slot=True,
                bucket='gradle')


# What runs when no test matches the change. An empty list runs the module's whole unit suite.
GRADLE_FALLBACK = {'android': ['*DiagnosticFilesTest'], 'android-tv': []}


def gradle_filters(tracked, project, changed):
    tests = {os.path.basename(f).rsplit('.', 1)[0] for f in tracked
             if f.startswith(project + '/app/src/') and f.endswith(('Test.kt', 'Test.java'))}
    wanted = set()
    for path in changed:
        stem, ext = os.path.splitext(os.path.basename(path))
        if path.startswith(project + '/') and ext in ('.kt', '.java'):
            for candidate in (stem, stem + 'Test'):
                if candidate in tests:
                    wanted.add('*' + candidate)
    return sorted(wanted) or list(GRADLE_FALLBACK[project])


def network_steps(root):
    def go(name, args, **kw):
        return Step(name, [['go'] + args], ['xcode'], cwd='network', timeout=600, slot=True,
                    bucket='compile', **kw)
    steps = [
        go('go-vet', ['vet', './...']),
        go('go-test', ['test', '-count=1', './...']),
        go('go-test-race', ['test', '-count=1', '-race', './...']),
        go('go-test-tags', ['test', '-race', '-tags', 'ts_omit_logtail ts_omit_portmapper', '-count=1',
                            './...'],
           env={'TWINDESK_NETWORK_TEST_ROOT': '{scratch}/net'}),
    ]
    for rel in ('mac/test/embedded-tailnet.test.js', 'shared/test/ui-qrpair.js',
                'shared/test/qr-pairing.js'):
        if os.path.isfile(os.path.join(root, rel)):
            steps.append(node_step(root, rel))
    return steps


def tool_steps(root, tracked):
    steps = []
    for rel in tracked:
        if re.match(r'tools/build/[^/]+\.test\.sh$', rel):
            steps.append(Step(rel, [['bash', rel]], locks_for(read(root, rel)), timeout=600))
        elif re.match(r'tools/build/[^/]+\.test\.py$', rel):
            steps.append(Step(rel, [['python3', rel]], ['xcode'], timeout=600))
        elif re.match(r'tools/(build/[^/]+\.test|twindesk-mcp/[^/]*test)\.js$', rel):
            steps.append(node_step(root, rel))
        elif re.match(r'tools/netem/[^/]+\.test\.mjs$', rel):
            steps.append(node_step(root, rel))
    return steps


def tests_in(tracked, pattern):
    return [f for f in tracked if re.match(pattern, f)]


# These runners only read the checkout and use private output. Keep new runners serial until
# reviewed, particularly ones that might invoke Xcode or need a fixed local port.
# Keep share-in-files serial. Its client races asynchronous listener startup under load.
SWIFT_RUNNERS = {
    'ios/test/run-' + name + '.py' for name in """
    activity-card ble-guard broadcast-session card-header-wrap clipboard-columns
    core2-hot-paths core3-hot-paths core4-hot-paths core5-hot-paths core6-hot-paths
    drop-file-picture drop-policy drop-receipts duo-layout-guard file-share-targets files-received
    files-resume files-transfer-typecheck files-view home-controls-typecheck io-buffers orientation-mask
    ios7-hot-paths ios8-hot-paths ios9-hot-paths ios10-hot-paths ios11-hot-paths ios12-hot-paths
    peer-files peer-on-default proto-hot-paths qr-pair-confirm route-picker-tint share-session
    signer-view transfer-hot-paths ui-hot-paths ui2-hot-paths updates-fork usb-loopback
    """.split()
}


def plan_steps(root, tracked, changed, mode, plan_checks):
    """The ordered, deduplicated steps for this run, and the areas that chose them."""
    full = mode in ('full', 'release')
    areas = sorted({a for a, prefix in (
        ('shared', 'shared/'), ('network', 'network/'), ('mac', 'mac/'), ('mac', 'mac-helper/'),
        ('mac', 'native/tdfast/'), ('ios', 'ios/'), ('android', 'android/'),
        ('android-tv', 'android-tv/'), ('tools', 'tools/'), ('web', 'web/'))
        for path in changed if path.startswith(prefix)})
    exists = set(tracked)
    live = [f for f in changed if f in exists]
    steps = baseline_steps(root)

    js = [f for f in (tracked if full else live)
          if f.endswith(('.js', '.mjs', '.cjs')) and '/node_modules/' not in f]
    if js:
        steps.append(syntax_step('syntax', js))

    shared_tests = [f for f in tests_in(tracked, r'shared/test/[^/]+\.js$') if f not in NOT_A_TEST]
    mac_tests = tests_in(tracked, r'mac/test/[^/]+\.js$')
    mesh_tests = tests_in(tracked, r'mac/mesh/test/[^/]+\.test\.js$')
    suites = shared_tests + mac_tests + mesh_tests
    if full:
        selected = suites
    else:
        # Scan each suite once, then replay in changed-path order, including directly edited tests.
        mentions = {os.path.basename(p): [] for p in changed
                    if p.startswith('shared/') and not p.startswith('shared/test/')}
        if mentions:
            for suite in suites:
                text = read(root, suite)
                for needle, hits in mentions.items():
                    if needle in text:
                        hits.append(suite)
                        break  # the first matching path already schedules this suite
        selected = []
        for path in changed:
            if path in shared_tests:
                selected.append(path)
            elif path.startswith('shared/') and not path.startswith('shared/test/'):
                selected.extend(mentions[os.path.basename(path)])
        if 'mac' in areas:
            selected += [f for f in MAC_CORE if f in exists]
            selected += [f for f in live if f in mac_tests or f in mesh_tests]
    steps += [node_step(root, f) for f in dict.fromkeys(selected)]

    if full or 'network' in areas:
        if any(f.startswith('network/') for f in tracked):
            steps += network_steps(root)

    for name, recipe in sorted(SWIFT.items()):
        if name not in exists:
            continue
        touched = full or any(
            p == name or p in recipe['sources'] or
            (recipe.get('reads') and p.startswith(recipe['reads'])) or
            (recipe.get('generate') == 'notifs' and p == _C + 'Notifs.swift')
            for p in changed)
        if touched:
            steps += swift_steps(name, recipe, root)
    for rel in live:
        if re.match(r'(ios|mac-helper)/test/[^/]+\.swift$', rel) and rel not in SWIFT:
            runners = tests_in(tracked, r'ios/test/run-[^/]+\.py$')
            if not any(os.path.basename(rel) in read(root, r) for r in runners):
                steps.append(Step(rel, problem=('failure', 'no compile recipe in local-check.py')))

    for rel in tests_in(tracked, r'ios/test/run-[^/]+\.py$'):
        text = read(root, rel)
        if full or rel in changed or any(
                p.startswith('ios/') and os.path.basename(p) in text for p in changed):
            steps.append(Step(rel, [['python3', rel]], ['xcode'], timeout=600,
                              bucket='swift' if rel in SWIFT_RUNNERS else None))

    if (full or any(p.startswith('native/tdfast/') for p in changed)) and \
            'native/tdfast/Cargo.toml' in exists:
        steps.append(Step('cargo-test', [['cargo', 'test', '--locked']], ['xcode'],
                          cwd='native/tdfast', timeout=900, slot=True, bucket='compile',
                          env={'CARGO_TARGET_DIR': '{scratch}/cargo'}))

    for project, task in (('android', ':app:testFullDebugUnitTest'),
                          ('android-tv', ':app:testDebugUnitTest')):
        if (full or project in areas) and project + '/gradlew' in exists:
            steps.append(gradle_step(project, task,
                                     [] if full else gradle_filters(tracked, project, changed)))

    if full or 'tools' in areas:
        steps += tool_steps(root, tracked)

    for index, command in enumerate(plan_checks, 1):
        isolate = not locks_for(command, sandbox=True)
        argv = shlex.split(command) if isolate else ['bash', '-c', command]
        # Plan checks may hide arbitrary builds. Keep both locks and the slot on any retry.
        env = {}
        if GRADLE_WORDS.search(command):
            env['GRADLE_OPTS'] = (os.environ.get('GRADLE_OPTS', '') + ' ' + GRADLE_NO_WATCH).strip()
        steps.append(Step('plan-check-%d' % index, [argv], ['xcode', 'gradle'], env=env,
                          timeout=900, slot=True, show=command, isolate=isolate))

    unique, seen = [], set()
    for step in steps:
        key = (step.name, step.command, step.cwd)
        if key not in seen:
            seen.add(key)
            unique.append(step)
    return unique, areas


# --- git, locks, processes --------------------------------------------------------------------

def clean_env():
    return {k: v for k, v in os.environ.items()
            if not k.startswith('GIT_') and k not in ('NODE_OPTIONS', 'GH_TOKEN', 'GITHUB_TOKEN')}


class Refused(Exception):
    pass


class Interrupted(BaseException):
    pass


# The handler only records the signal. Raising from it could land anywhere, including between
# taking a slot or starting a process and the code that gives it back.
SIGNALS = []


def interrupt_point():
    """Stop here if a signal arrived. Call only where nothing is held that no `finally` frees."""
    if SIGNALS:
        raise Interrupted(SIGNALS[0])


def git(root, *args):
    env = dict(clean_env(), GIT_OPTIONAL_LOCKS='0')
    done = subprocess.run(['git', '-C', root, '-c', 'core.fsmonitor=false',
                           '-c', 'core.untrackedCache=false', '-c', 'core.quotePath=false']
                          + list(args), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          text=True, timeout=120)
    if done.returncode:
        raise Refused('git %s: %s' % (args[0], done.stderr.strip()[:300]))
    return done.stdout


def dirt(root):
    """Why the tree is not clean, as a list of lines. Empty means clean."""
    found = git(root, 'status', '--porcelain', '--untracked-files=all').splitlines()
    # assume-unchanged and skip-worktree hide edits from status.
    for line in git(root, 'ls-files', '-v').splitlines():
        if line[:1].islower() or line[:1] == 'S':
            found.append('hidden from status: ' + line[2:])
    return found


def pr_head(number):
    try:
        done = subprocess.run(['gh', 'pr', 'view', str(number), '-R', REPO, '--json', 'headRefOid'],
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=60)
        if done.returncode == 0:
            return json.loads(done.stdout)['headRefOid']
        reason = done.stderr.strip()[:300]
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        reason = str(error)
    raise Refused('cannot read the head of pull request %s: %s' % (number, reason))


class FileLock:
    """flock(2) on a file that is created once and never removed, as `lockf -k` does."""

    def __init__(self, path, stopped=None):
        self.path, self.fd, self.stopped = path, None, stopped

    def try_acquire(self, deadline=None):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        if self.fd is None:
            self.fd = os.open(self.path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        try:
            fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if deadline is None or time.monotonic() >= deadline or not self._wait(deadline):
                return False
        if self.current():
            return True
        self.release()  # the file was replaced: this lock excludes nobody
        return False

    def _wait(self, deadline):
        # flock belongs to the open file description shared with the child as stdin.
        # Keep one blocking request queued across interrupt checks. Reap the child before
        # closing our fd, even when cancellation races a successful handoff.
        interrupt_point()
        code = 'import fcntl; fcntl.flock(0, fcntl.LOCK_EX)'
        with subprocess.Popen([sys.executable, '-IS', '-c', code], stdin=self.fd,
                              start_new_session=True) as waiter:
            try:
                while True:
                    interrupt_point()
                    left = deadline - time.monotonic()
                    if left <= 0 or (self.stopped and self.stopped.is_set()):
                        return False
                    try:
                        status = waiter.wait(timeout=min(left, 0.1))
                    except subprocess.TimeoutExpired:
                        continue
                    interrupt_point()
                    if status:
                        raise OSError('flock waiter exited %d' % status)
                    return time.monotonic() < deadline
            finally:
                if waiter.returncode is None:
                    waiter.kill()

    def acquire(self, deadline):
        return acquire_all([('lock', self)], deadline) is None

    def current(self):
        held = os.fstat(self.fd)
        try:
            named = os.stat(self.path)
        except FileNotFoundError:
            return False
        return (held.st_dev, held.st_ino) == (named.st_dev, named.st_ino)

    def release(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None


class CompileSlot:
    """The mkdir slot tools/build/local-build.sh uses. Only the owner's token removes it."""

    def __init__(self, path):
        self.path, self.token = path, None

    def try_acquire(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        try:
            os.mkdir(self.path)
        except FileExistsError:
            return False
        self.token = 'twindesk-local-check.%d.%d' % (os.getpid(), time.monotonic_ns())
        with open(os.path.join(self.path, self.token), 'w') as handle:
            handle.write(self.token + '\n')
        return True

    def release(self):
        if self.token and os.path.isfile(os.path.join(self.path, self.token)):
            os.unlink(os.path.join(self.path, self.token))
            try:
                os.rmdir(self.path)
            except OSError:
                pass
        self.token = None


def acquire_all(wanted, deadline, known_busy=(), stopped=None):
    """Take every (name, lock) of `wanted`, or none of them.

    Returns None when all are held. Otherwise returns the name that was busy at the deadline, or
    at once when that lock already ran a wait out. Between attempts nothing is held.
    """
    order = list(wanted)
    while True:
        taken, blocked, complete = [], None, False
        try:
            for index, (name, lock) in enumerate(order):
                taken.append(lock)  # before trying, so a fault inside still releases it
                if index == 0 and isinstance(lock, FileLock) and name not in known_busy:
                    acquired = lock.try_acquire(deadline)
                else:
                    acquired = lock.try_acquire()
                if not acquired:
                    blocked = name
                    break
            complete = blocked is None
        finally:
            if not complete:
                for held in reversed(taken):
                    held.release()
        if complete:
            return None
        interrupt_point()
        left = deadline - time.monotonic()
        if blocked in known_busy or left <= 0 or (stopped and stopped.is_set()):
            return blocked
        if isinstance(lock, FileLock):
            order.insert(0, order.pop(index))
        else:
            time.sleep(min(left, 0.2))


GRACE = 5


def process_table(group):
    """(pid, group, state, name) for one macOS process group, including its unreaped leader."""
    try:
        done = subprocess.run(['/bin/ps', '-x', '-g', str(group), '-o', 'pid=,pgid=,stat=,comm='],
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                              errors='replace', timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if done.returncode:
        return None
    rows = [line.split(None, 3) for line in done.stdout.splitlines()]
    return [(int(r[0]), int(r[1]), r[2], r[3] if len(r) > 3 else '?') for r in rows if len(r) > 2]


def members(group):
    """The live processes of one group, described. None when that cannot be told."""
    table = process_table(group)
    # Even a finished leader must be visible until wait(). An empty listing proves nothing.
    if not table or not any(pid == pgid == group for pid, pgid, _, _ in table):
        return None
    return ['pid %d (%s)' % (pid, name) for pid, pgid, state, name in table
            if pgid == group and not state.startswith('Z')]


def exited(process, seconds):
    """Wait for the step's leader without reaping it, so its pid and group id stay ours."""
    end = time.monotonic() + seconds
    while True:
        if hasattr(os, 'waitid'):
            if os.waitid(os.P_PID, process.pid, os.WEXITED | os.WNOHANG | os.WNOWAIT):
                return True
        else:  # Python before 3.13 on macOS
            if any(pid == process.pid and state.startswith('Z')
                   for pid, _, state, _ in process_table(process.pid) or []):
                return True
        if SIGNALS or time.monotonic() >= end:
            return False
        time.sleep(0.02 if hasattr(os, 'waitid') else 0.2)


def signal_group(process, sig):
    """Signal a group this run started, only while its leader is still our unreaped child."""
    if process.returncode is not None:
        return
    try:
        os.killpg(process.pid, sig)
    except (ProcessLookupError, PermissionError):
        pass


def end_group(process):
    """End what is left of a step's group. Returns what survived; empty only when verified."""
    alive = members(process.pid)
    for sig in (signal.SIGTERM, signal.SIGKILL):
        if alive == []:
            break
        signal_group(process, sig)
        end = time.monotonic() + GRACE
        while True:
            alive = members(process.pid)
            if alive == [] or time.monotonic() >= end:
                break
            time.sleep(0.05)
    try:
        process.wait(timeout=GRACE)
    except subprocess.TimeoutExpired:
        return alive or ['pid %d (step leader)' % process.pid]
    if alive is None:
        return ['process group %d could not be listed' % process.pid]
    return alive


def spawn(argv, cwd, env, log, seconds, survivors):
    """Returns (exit code or None on timeout, environment reason or None)."""
    program = argv[0]
    if os.sep not in program:
        program = shutil.which(program, path=env.get('PATH'))
    elif not os.path.isabs(program):
        program = os.path.join(cwd, program)
    if not program or not os.path.exists(program):
        log.write(('missing tool: %s\n' % argv[0]).encode())
        return 127, 'missing tool: ' + argv[0]
    log.flush()
    interrupt_point()
    try:
        process = subprocess.Popen([program] + argv[1:], cwd=cwd, env=env,
                                   stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                   start_new_session=True)
    except OSError as error:
        reason = 'cannot start %s: %s' % (argv[0], error.strerror)
        log.write((reason + '\n').encode())
        return 126, reason
    done = False
    try:
        done = exited(process, seconds)
    finally:
        survivors.extend(end_group(process))
    interrupt_point()
    return (process.returncode if done else None), None


ENVIRONMENT_OUTPUT = re.compile(
    r'No cached version of|available for offline mode|SDK location not found|'
    r'Cannot find module \'ws\'|no space left on device|'
    r'compile slot busy|shared (xcode|gradle) lock busy', re.I)


def find_node(root):
    """A directory holding the Node that .node-version pins, or None."""
    wanted = read(root, '.node-version').strip()
    candidates = [os.environ.get('TWINDESK_NODE'), shutil.which('node'),
                  os.path.join(HOME, '.local/share/vite-plus/js_runtime/node/%s/bin/node' % wanted),
                  os.path.join(HOME, 'orca/tmp/node-v%s/bin/node' % wanted)]
    for candidate in candidates:
        # A launcher named node (vite-plus's fallback-bin) reports the right version, but it is not
        # Node: the sandbox does not work with it, and outside the repo it starts another version.
        if candidate and os.path.isfile(candidate) and \
                os.path.basename(os.path.realpath(candidate)) == 'node':
            done = subprocess.run([candidate, '--version'], stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, text=True, env=clean_env())
            if done.stdout.strip() == 'v' + wanted:
                return os.path.dirname(os.path.abspath(candidate))
    return None


def node_path(root):
    local = os.path.join(root, 'mac/node_modules')
    if os.path.isdir(local):
        return local
    common = git(root, 'rev-parse', '--git-common-dir').strip()
    primary = os.path.dirname(os.path.realpath(os.path.join(root, common)))
    shared = os.path.join(primary, 'mac/node_modules')
    return shared if os.path.isdir(shared) else None


# A value, quoted or bare.
VALUE = r'("[^"]*"|\'[^\']*\'|[^\s"\',}]+)'
REDACTIONS = (
    # These headers carry the credential after a scheme or in several parts: drop the whole rest.
    (r'(?i)\b((?:proxy-)?authorization|(?:set-)?cookie)(["\']?\s*[:=]\s*).*', r'\1\2<redacted>'),
    (r'(gh[pousr]_|github_pat_)[A-Za-z0-9_]+', '<redacted>'),
    (r'\b(sk-|tskey-)[A-Za-z0-9_-]{8,}', '<redacted>'),
    (r'(?i)\b([a-z][a-z0-9+.-]*://)[^\s/?#]+@', r'\1<redacted>@'),
    (r'(?i)((?:_access_key|_token|_secret|_password|_api_key)["\']?\s*[:=]\s*)' + VALUE,
     r'\1<redacted>'),
    (r'(?i)\b(bearer|token|secret|password|passwd|api[_-]?key)(["\']?\s*[:=]\s*|\s+)' + VALUE,
     r'\1\2<redacted>'),
)


def sanitize(line):
    for pattern, replacement in REDACTIONS:
        line = re.sub(pattern, replacement, line)
    return line.replace(HOME, '~')[:300]


def remove_tree(path):
    for folder, names, _ in os.walk(path):
        for name in names:
            child = os.path.join(folder, name)
            if not os.path.islink(child):
                try:
                    os.chmod(child, stat.S_IRWXU)
                except OSError:
                    pass
    shutil.rmtree(path, ignore_errors=True)


def log_tail(path, offset):
    with open(path, 'rb') as handle:
        handle.seek(offset)
        return handle.read().decode('utf-8', 'replace')


def skip_lines(output):
    skipped = []
    for line in NO_SKIP.sub('', output).splitlines():
        task = GRADLE_TASK.match(line)
        if task:
            if GRADLE_TEST_TASK.fullmatch(task.group(1)):
                skipped.append(line)
        elif SKIPPED.search(line) and not TAP_NAME.fullmatch(line):
            skipped.append(line)
    return skipped


SandboxAttempt = namedtuple('SandboxAttempt', 'code attempts seconds output survivors ran')


def sandbox_attempt(step, context):
    """Each worker has private output. Only the main thread logs results or retries under locks."""
    started = time.monotonic()
    # The real reconnect windows in this suite take ~93s. A 60s trial always runs it twice.
    limit = step.timeout if step.name == TIEBREAK else ISOLATED_LIMIT
    seconds = min(context['deadline'] - started, step.timeout, limit)
    with tempfile.TemporaryFile(dir=context['scratch']) as output:
        code, attempts, step_survivors = None, [], []
        ran = seconds > 0
        if ran:
            code, attempts = context['isolation'].run(
                step.commands[0], os.path.join(context['root'], step.cwd), seconds, output,
                step_survivors)
        output.seek(0)
        return SandboxAttempt(code, attempts, round(time.monotonic() - started, 1),
                              output.read(), step_survivors, ran)


def sandbox_parallel(step, context):
    return bool(context['isolation'] and step.isolate and not step.slot
                and step.name not in SERIAL_NODE)


def sandbox_batches(steps, context):
    """Refill free workers until a serial step. Drain before logging or retrying under locks."""
    def parallel(step):
        return sandbox_parallel(step, context)

    stopped = context.get('stopped') or threading.Event()

    def attempt(step):
        if stopped.is_set():
            return None
        try:
            result = sandbox_attempt(step, context)
        except BaseException:
            stopped.set()
            raise
        if result.survivors or not result.ran:
            stopped.set()
        return result

    if context['survivors']:  # The sandbox probe failed cleanup.
        return
    with ThreadPoolExecutor(max_workers=ISOLATED_WORKERS) as pool:
        for eligible, group in itertools.groupby(steps, parallel):
            if not eligible:
                for step in group:
                    yield step, None
                continue
            batch = list(group)
            order = sorted(batch, key=lambda step: step.name not in LONG_NODE)
            attempts = dict(zip(order, pool.map(attempt, order)))
            # A later worker's cleanup failure must block even the first step's locked retry.
            for step in batch:
                if attempts[step] is not None:
                    context['survivors'].extend(attempts[step].survivors)
            for step in batch:
                if attempts[step] is not None:
                    yield step, attempts[step]
            if stopped.is_set():
                return


def run_step(step, context, attempt=None, swift_lock=None):
    root, scratch, log = context['root'], context['scratch'], context['log']
    deadline, paths = context['deadline'], context['paths']
    record = {'name': step.name, 'command': step.command, 'exit': None, 'seconds': 0.0,
              'wait_seconds': 0.0, 'locks': [], 'outcome': 'skip'}
    log.write(('\n=== %s ===\n$ %s\n' % (step.name, step.command)).encode())

    def finish(outcome, note=None, code=None):
        record['outcome'], record['exit'] = outcome, code
        if note:
            record['note'] = note
            log.write((note + '\n').encode())
        log.write(('outcome=%s exit=%s seconds=%.1f wait_seconds=%.1f\n'
                   % (outcome, code, record['seconds'], record['wait_seconds'])).encode())
        log.flush()
        return record

    if step.skip:
        return finish('skip', step.skip)
    if step.problem:
        return finish(step.problem[0], step.problem[1])
    if step.check:
        try:
            problems = step.check(root)
        except OSError as error:
            problems = [str(error)]
        return finish('failure' if problems else 'pass', '; '.join(problems) or None,
                      1 if problems else 0)
    if step.node and not context['node']:
        return finish('environment', 'Node %s from .node-version was not found'
                      % read(root, '.node-version').strip())

    survivors = context['survivors']
    if step.isolate and context['isolation']:
        if attempt is None:
            attempt = sandbox_attempt(step, context)
            survivors.extend(attempt.survivors)
        code, attempts, record['seconds'] = attempt.code, attempt.attempts, attempt.seconds
        log.write(attempt.output)
        output = attempt.output.decode('utf-8', 'replace')
        if not attempt.survivors and code == 0 and not attempts and not skip_lines(output):
            record['isolated'] = True
            return finish('pass', code=0)
        if survivors or time.monotonic() >= deadline:
            context['excerpts'].append([step.name] + [sanitize(l) for l in output.splitlines()[-39:]])
            if attempt.survivors:
                return finish('environment', 'cleanup: survived: ' + ', '.join(attempt.survivors))
            if survivors:
                return finish('environment', 'retry blocked by another sandbox cleanup failure')
            if context['starved']:
                return finish('environment', 'out of time after a shared lock wait')
            return finish('timeout', 'timed out')
        why = ('tried to start ' + ', '.join(attempts[:3]) if attempts else
               'exit %s' % code if code != 0 else 'it reported a skip')
        log.write(('not proven inside the sandbox (%s); running under its lock\n' % why).encode())

    held, stopped = [], context.get('stopped')
    try:
        if swift_lock:
            # Only reviewed standalone fixtures share this lease. Check the inode again on
            # dispatch, since the file could have been replaced during an earlier fixture.
            assert step.locks == ['xcode'] and not step.slot and step.bucket == 'swift'
            lock, waited = swift_lock
            record['wait_seconds'] = waited
            if not lock:
                return finish('environment', 'lock busy: ' + paths['xcode'])
            if not lock.current():
                return finish('environment', 'shared xcode lock replaced during Swift batch')
            record['locks'].append(paths['xcode'])
        else:
            wanted = [(n, FileLock(paths[n], stopped)) for n in ('xcode', 'gradle') if n in step.locks]
            if step.slot:
                wanted.append(('slot', CompileSlot(paths['slot'])))
            queued = time.monotonic()
            blocked = acquire_all(wanted, min(deadline, queued + context['lock_wait']),
                                  context['busy'], stopped)
            record['wait_seconds'] = round(time.monotonic() - queued, 1)
            if blocked:
                context['busy'].add(blocked)
                context['starved'] = True
                return finish('environment', 'lock busy: ' + paths[blocked])
            for name, lock in wanted:
                context['busy'].discard(name)
                held.append(lock)
                record['locks'].append(paths[name])
        log.write(('locks=%s\n' % ','.join(record['locks'])).encode())

        env = dict(clean_env(), TMPDIR=scratch, PYTHONDONTWRITEBYTECODE='1')
        if context['node']:
            env['PATH'] = context['node'] + os.pathsep + env.get('PATH', '')
        if context['node_path']:
            env['NODE_PATH'] = context['node_path']
        if step.cwd.startswith('android'):
            env.setdefault('TWINDESK_NETWORK_CACHE', os.path.join(scratch, 'network-cache'))
        for key, value in step.env.items():
            env[key] = value.replace('{scratch}', scratch)
            if key == 'TWINDESK_NETWORK_TEST_ROOT':
                os.makedirs(env[key], exist_ok=True)
        if step.prepare:
            generate(root, scratch, *step.prepare)

        started = time.monotonic()
        offset = log.tell()
        step_deadline = min(deadline, started + step.timeout)
        code, reason = 0, None
        commands = step.commands
        if step.name == 'syntax':
            manifest = os.path.join(scratch, 'syntax.json')
            with open(manifest, 'w') as handle:
                json.dump([c[2] for c in commands], handle)
            commands = [[sys.executable, '-I', '-c', SYNTAX_DRIVER, manifest]]
        for argv in commands:
            if stopped and stopped.is_set() and time.monotonic() < deadline:
                return finish('environment', 'stopped after another worker failed cleanup')
            argv = [a.replace('{scratch}', scratch) for a in argv]
            left = step_deadline - time.monotonic()
            code, reason = (None, None) if left <= 0 else \
                spawn(argv, os.path.join(root, step.cwd), env, log, left, survivors)
            if code != 0 or survivors:
                break
        record['seconds'] = round(time.monotonic() - started, 1)
        if code == 0 and not survivors:
            skipped = skip_lines(log_tail(context['log_path'], offset))
            if not skipped:
                return finish('pass', code=0)
            # Before the ws case: a required test that did not run is a failure either way.
            tasks = list(dict.fromkeys(
                m.group(1) for m in map(GRADLE_TASK.match, skipped) if m))
            if tasks:
                context['excerpts'].append([step.name] + [sanitize(l) for l in skipped[:39]])
                return finish('failure', 'skipped required Gradle test task: ' + ', '.join(tasks), 0)
            if any(MISSING_WS.search(l) for l in skipped):
                return finish('environment', 'skipped without ws from mac/node_modules', 0)
            return finish('skip', 'it reported a skip', 0)
        if code == 0:
            return finish('environment', 'cleanup: survived: ' + ', '.join(survivors), code)
        output = log_tail(context['log_path'], offset)
        context['excerpts'].append([step.name] + [sanitize(l) for l in output.splitlines()[-39:]])
        if code is None:
            # The run's budget, not the step's limit, ran out after a lock starved the run.
            if context['starved'] and time.monotonic() >= deadline:
                return finish('environment', 'out of time after a shared lock wait')
            return finish('timeout', 'timed out')
        environment = reason or ENVIRONMENT_OUTPUT.search(output)
        return finish('environment' if environment else 'failure', reason, code)
    finally:
        for lock in reversed(held):
            # Something of this step may still be building: leave the slot for a person to inspect.
            if not (survivors and isinstance(lock, CompileSlot)):
                lock.release()


def build_workers():
    default = min(8, max(1, (os.cpu_count() or 1) // 2))
    try:
        return max(1, min(8, int(os.environ.get('TWINDESK_CHECK_WORKERS', default))))
    except ValueError:
        return default


def parallel_batch(batch, context, workers):
    """Overlap only known builders and proven isolation trials. Replay in plan order."""
    stopped = threading.Event()
    completed = {}
    paths, deadline = context['paths'], context['deadline']

    def ready():
        interrupt_point()
        return not stopped.is_set() and time.monotonic() < deadline

    def build(step, lease=None):
        if not ready() and not (lease and lease[0] is None):
            return
        scratch = tempfile.mkdtemp(dir=context['scratch'])
        path = os.path.join(scratch, 'step.log')
        local = dict(context, scratch=scratch, log_path=path, excerpts=[], survivors=[],
                     stopped=stopped)
        try:
            with open(path, 'ab') as local['log']:
                record = run_step(step, local, swift_lock=lease)
            completed[step] = record, path, local['excerpts']
        except BaseException:
            stopped.set()
            raise
        finally:
            if local['starved']:
                context['starved'] = True
            if local['survivors']:
                stopped.set()
                context['survivors'].extend(local['survivors'])

    def swift_pool(fixtures):
        if not fixtures or not ready():
            return
        lock = FileLock(paths['xcode'], stopped)
        queued = time.monotonic()
        try:
            blocked = acquire_all([('xcode', lock)], min(deadline, queued + context['lock_wait']),
                                  context['busy'], stopped)
            waited = round(time.monotonic() - queued, 1)
            if blocked:
                context['busy'].add(blocked)
                context['starved'] = True
                build(fixtures[0], (None, waited))
                for step in fixtures[1:]:
                    build(step)
                return
            context['busy'].discard('xcode')
            # Start the long real-time broadcast waits early without changing receipt order.
            fixtures.sort(key=lambda s: s.name != 'ios/test/run-broadcast-session.py')
            with ThreadPoolExecutor(max_workers=workers) as pool:
                list(pool.map(lambda s: build(s, (lock, waited if s is fixtures[0] else 0.0)),
                              fixtures))
        finally:
            lock.release()

    def builds():
        # All Go, Cargo and Gradle invocations need the same single compile slot. Finish
        # the Apple users first, then let Gradle overlap the Apple-only fixtures.
        for step in batch:
            if step.bucket == 'compile':
                build(step)
        fixtures = [s for s in batch if s.bucket == 'swift']
        gradle = [s for s in batch if s.bucket == 'gradle']
        if fixtures and gradle and paths['xcode'] != paths['gradle']:
            with ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(swift_pool, fixtures)
                for step in gradle:
                    build(step)
                future.result()
        else:
            swift_pool(fixtures)
            for step in gradle:
                build(step)

    with ThreadPoolExecutor(max_workers=1) as pool:
        native = pool.submit(builds)
        try:
            for step in batch:
                if step.bucket == 'syntax':
                    build(step)
            trials = [s for s in batch if s.isolate]
            attempts = dict(sandbox_batches(trials, dict(context, stopped=stopped)))
            native.result()
        finally:
            stopped.set()

    reported_deadline = False
    for step in batch:
        if step in completed:
            record, path, excerpts = completed[step]
            with open(path, 'rb') as output:
                shutil.copyfileobj(output, context['log'])
            context['excerpts'].extend(excerpts)
            yield step, None, record
        elif step in attempts and attempts[step].ran:
            yield step, attempts[step], None
        elif step.skip and time.monotonic() < deadline:
            yield step, None, None
        elif not context['survivors'] and not reported_deadline:
            # A later worker may already have completed. Keep its output and verdict.
            reported_deadline = True
            outcome = 'environment' if context['starved'] else 'timeout'
            yield step, None, dict(name=step.name, command=step.command, exit=None, seconds=0.0,
                                   wait_seconds=0.0, locks=[], outcome=outcome)
    return reported_deadline


def scheduled_steps(steps, context):
    workers = build_workers()

    def eligible(step):
        return workers > 1 and bool(step.bucket or step.skip or sandbox_parallel(step, context))

    for parallel, group in itertools.groupby(steps, eligible):
        if context['survivors']:
            return
        batch = list(group)
        # Syntax-only batches can also keep sandbox workers busy across predeclared skips.
        if parallel and any(s.bucket for s in batch):
            if (yield from parallel_batch(batch, context, workers)):
                return
        else:
            for step, attempt in sandbox_batches(batch, context):
                had_survivors = bool(context['survivors'])
                yield step, attempt, None
                if context['survivors'] and not had_survivors:
                    return


# --- the run ----------------------------------------------------------------------------------

class Parser(argparse.ArgumentParser):
    def error(self, message):
        self.print_usage(sys.stderr)
        self.exit(REFUSED, 'local-check: %s\n' % message)


def parse_args(argv):
    parser = Parser(prog='local-check.py', description='Run the local check gate on one commit.',
                    allow_abbrev=False)
    parser.add_argument('--worktree', default='.')
    parser.add_argument('--sha', required=True)
    parser.add_argument('--pr', type=int)
    parser.add_argument('--base')
    parser.add_argument('--mode', choices=('fast', 'full', 'release'), default='fast')
    parser.add_argument('--plan-check', action='append', default=[])
    parser.add_argument('--timeout-total', type=int, default=MAX_TOTAL)
    parser.add_argument('--post-status', action='store_true')
    parser.add_argument('--allow-primary', action='store_true')
    args = parser.parse_args(argv)
    if not re.fullmatch(r'[0-9a-f]{40}', args.sha):
        parser.error('--sha must be the full 40-character lowercase commit id')
    if args.pr is not None and args.pr <= 0:
        parser.error('--pr must be a pull request number')
    if not 0 < args.timeout_total <= MAX_TOTAL:
        parser.error('--timeout-total must be 1..%d seconds' % MAX_TOTAL)
    if args.post_status and args.pr is None and args.mode == 'fast':
        parser.error('--post-status in fast mode needs --pr')
    for command in args.plan_check:
        calls = command.count('gradlew')  # every call needs its own pair of flags
        if any(len(re.findall(r'(?<![\w-])%s(?![\w-])' % flag, command)) < calls
               for flag in GRADLE_FRESH):
            parser.error('a --plan-check must pass %s to every gradlew call: %s'
                         % (' '.join(GRADLE_FRESH), command))
    return args


def open_log(directory, stem):
    for attempt in range(1, 1000):
        name = stem if attempt == 1 else '%s.%d' % (stem, attempt)
        path = os.path.join(directory, name + '.log')
        if os.path.exists(os.path.join(directory, name + '.json')):
            continue
        try:
            return path, os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'ab')
        except FileExistsError:
            continue
    raise Refused('no free log name for ' + stem)


def verify(root, args, when):
    head = git(root, 'rev-parse', '--verify', 'HEAD').strip()
    if head != args.sha:
        raise Refused('%s: HEAD is %s, not --sha' % (when, head))
    if args.pr is not None:
        remote = pr_head(args.pr)
        if remote != args.sha:
            raise Refused('%s: pull request %d head is %s, not --sha' % (when, args.pr, remote))


def description(mode, areas, records, result, log_path):
    counts = {k: sum(r['outcome'] == k for r in records)
              for k in ('pass', 'failure', 'timeout', 'environment', 'skip')}
    bad = [r for r in records if r['outcome'] in ('failure', 'timeout', 'environment')]
    text = '%s [%s] pass=%d fail=%d skip=%d' % (
        mode, ','.join(areas) or 'baseline', counts['pass'], counts['failure'], counts['skip'])
    if result != 'success' and bad:
        first = bad[0]
        word = {'timeout': 'timed out', 'environment': 'environment'}.get(first['outcome'], 'failed')
        note = first.get('note', '')
        if note.startswith('skipped required Gradle test task: '):
            text = '%s %s; %s' % (first['name'], note, text)
        else:
            text = '%s %s: %s; %s' % (first['name'], word, mode, text)
    elif result != 'success':
        text = 'failed: tree dirty after run; ' + text
    tail = ' (%s)' % os.path.basename(log_path)
    return text[:140 - len(tail)] + tail


def tell(text):
    """Print for whoever is watching. A reader that went away must not cost the receipt."""
    try:
        print(text, flush=True)
    except OSError:
        null = os.open(os.devnull, os.O_WRONLY)
        os.dup2(null, sys.stdout.fileno())  # also takes what is still buffered
        os.close(null)


class Run:
    """One gate run: its log, its receipt and the line it prints."""

    def __init__(self, args, root):
        checks = env_path('TWINDESK_CHECKS_DIR', 'twindesk-checks')
        if (os.path.realpath(checks) + os.sep).startswith(root + os.sep):
            raise Refused('the log directory is inside the worktree')
        os.makedirs(checks, exist_ok=True)
        stem = '%s-%s' % ('pr-%d' % args.pr if args.pr is not None else args.mode, args.sha[:8])
        self.args, self.root = args, root
        self.log_path, self.log = open_log(checks, stem)
        self.receipt = {'schema': 1, 'repo': REPO, 'pr': args.pr, 'sha': args.sha,
                        'mode': args.mode, 'steps': [], 'clean_before': False,
                        'clean_after': False, 'result': 'environment', 'log': self.log_path,
                        'status_posted': None}
        self.areas, self.excerpts, self.survivors = [], [], []
        self.final = False  # True only when the tested commit was checked again after the run.

    def say(self, line):
        self.log.write((line + '\n').encode())
        self.log.flush()
        tell('local-check: ' + line)

    def close(self, code):
        self.say('result=%s exit=%d log=%s' % (self.receipt['result'], code, self.log_path))
        self.log.close()
        with open(self.log_path[:-4] + '.json', 'w', encoding='utf-8') as handle:
            json.dump(self.receipt, handle, indent=2)
            handle.write('\n')


def check(run, deadline, paths):
    """Run the steps and return the exit code. Raises Refused for a wrong or stale commit."""
    args, root, receipt = run.args, run.root, run.receipt
    run.say('sha=%s mode=%s pr=%s worktree=%s' % (args.sha, args.mode, args.pr, root))
    git_dir = os.path.realpath(git(root, 'rev-parse', '--absolute-git-dir').strip())
    common = os.path.realpath(os.path.join(root, git(root, 'rev-parse', '--git-common-dir').strip()))
    if git_dir == common and not args.allow_primary:
        raise Refused('the primary checkout; run it in the lane worktree (--allow-primary)')

    def precheck(when):
        verify(root, args, when)
        found = dirt(root)
        if found:
            raise Refused('%s: the tree is not clean: %s' % (when, '; '.join(found[:5])))

    precheck('before run')
    gate, scratch = FileLock(paths['gate']), None
    try:
        if not gate.acquire(min(deadline, time.monotonic() + lock_wait())):
            run.say('environment: another TwinDesk check holds ' + paths['gate'])
            return ENVIRONMENT
        precheck('after the gate lock')
        receipt['clean_before'] = True

        base = git(root, 'rev-parse', '--verify', (args.base or 'origin/main') + '^{commit}').strip()
        base = git(root, 'merge-base', args.sha, base).strip()
        receipt['base'] = base
        changed = [p for p in git(root, 'diff', '--name-only', '--no-renames', '-z', base,
                                  args.sha).split('\0') if p]
        if args.mode == 'fast' and args.pr is not None and not changed:
            raise Refused('nothing differs from the base, so there is no change to check')
        tracked = [p for p in git(root, 'ls-files', '-z').split('\0') if p]
        steps, run.areas = plan_steps(root, tracked, changed, args.mode, args.plan_check)
        receipt['areas'] = run.areas
        run.say('base=%s areas=%s steps=%d'
                % (base, ','.join(run.areas) or 'baseline', len(steps)))

        scratch_root = env_path('TWINDESK_SCRATCH_ROOT', '')
        os.makedirs(scratch_root, exist_ok=True)
        scratch = tempfile.mkdtemp(prefix='tlc-', dir=scratch_root)
        context = {'root': root, 'scratch': scratch, 'log': run.log, 'log_path': run.log_path,
                   'deadline': deadline,
                   'paths': paths, 'lock_wait': lock_wait(), 'busy': set(), 'starved': False,
                   'node': find_node(root), 'node_path': node_path(root),
                   'excerpts': run.excerpts, 'survivors': run.survivors, 'isolation': None}
        if context['node'] and os.environ.get('TWINDESK_ISOLATION') != 'off':
            isolation = Isolation(scratch, context['node'], context['node_path'])
            if isolation.works(run.log, run.survivors):
                context['isolation'] = isolation
        run.say('sandbox=%s' % ('on' if context['isolation'] else 'off, every run step is locked'))
        for step, attempt, record in scheduled_steps(steps, context):
            interrupt_point()
            if record is None and (attempt is None or not attempt.ran) and time.monotonic() >= deadline:
                # A budget spent waiting for a shared lock says nothing about the commit.
                outcome = 'environment' if context['starved'] else 'timeout'
                receipt['steps'].append({'name': step.name, 'command': step.command, 'exit': None,
                                         'seconds': 0.0, 'wait_seconds': 0.0, 'locks': [],
                                         'outcome': outcome})
                run.say('timed out before ' + step.name)
                break
            if record is None:
                record = run_step(step, context, attempt)
            receipt['steps'].append(record)
            waited = record['wait_seconds']
            run.say('%-11s %6.1fs %s%s' % (record['outcome'], record['seconds'], record['name'],
                                          ' (waited %.1fs for locks)' % waited if waited else ''))

        interrupt_point()
        # A step that moved HEAD, or a pull request that moved, makes the result stale.
        verify(root, args, 'after run, result held as stale')
        after = dirt(root)
        receipt['clean_after'] = not after
        for line in after[:20]:
            run.say('dirty after run: ' + line)
        run.final = True
        outcomes = {r['outcome'] for r in receipt['steps']}
        if after or outcomes & {'failure', 'timeout'}:
            receipt['result'] = 'failure'
            return FAILURE
        if 'environment' in outcomes or 'pass' not in outcomes or run.survivors:
            return ENVIRONMENT
        receipt['result'] = 'success'
        return SUCCESS
    finally:
        if scratch and run.survivors:
            run.say('kept the scratch directory: ' + scratch)
        elif scratch:
            remove_tree(scratch)
        gate.release()


def execute(args, started):
    root = os.path.realpath(
        git(os.path.abspath(args.worktree), 'rev-parse', '--show-toplevel').strip())
    run = Run(args, root)
    code = ENVIRONMENT
    try:
        code = check(run, started + args.timeout_total, lock_paths(root))
    except Refused as error:
        run.say('refused: %s' % error)
        run.receipt['note'] = str(error)
        code = REFUSED
    except Interrupted as error:
        run.say('interrupted by signal %s' % error)
        run.receipt['note'] = 'interrupted'
    except Exception as error:  # a fault in the gate is never a verdict on the commit
        run.say('environment: %s: %s' % (type(error).__name__, error))
        run.receipt['note'] = str(error)
    if run.survivors:
        for survivor in run.survivors:
            run.say('cleanup failed, still running: ' + survivor)
        run.receipt['survivors'] = run.survivors
        if code == SUCCESS:
            run.receipt['result'], code = 'environment', ENVIRONMENT
    if run.excerpts:
        tell('--- failing output (sanitized) ---')
        tell('\n'.join([line for block in run.excerpts for line in block][:40]))
    if args.post_status:
        if SIGNALS:
            run.say('no status posted: interrupted')
        elif not run.final:
            run.say('no status posted: the run has no final result for this commit')
        elif not any(r['outcome'] in ('pass', 'failure', 'timeout') for r in run.receipt['steps']):
            run.say('no status posted: no step ran')
        else:
            run.receipt['status_posted'] = post(run)
            if run.receipt['status_posted'] is None and code == SUCCESS:
                code = ENVIRONMENT
    if SIGNALS:  # one that arrived during the post or after the last safe point
        run.say('interrupted by signal %s' % SIGNALS[0])
        run.receipt['note'] = 'interrupted'
        code = ENVIRONMENT
    run.close(code)
    return code


def lock_wait():
    value = os.environ.get('TWINDESK_SHARED_LOCK_WAIT_SECONDS', '600')
    return int(value) if value.isdigit() else 600


def post(run):
    receipt = run.receipt
    state = 'success' if receipt['result'] == 'success' else 'failure'
    text = description(receipt['mode'], run.areas, receipt['steps'], receipt['result'], run.log_path)
    try:
        done = subprocess.run(
            ['gh', 'api', 'repos/%s/statuses/%s' % (REPO, receipt['sha']), '-f', 'state=' + state,
             '-f', 'context=' + CONTEXT, '-f', 'description=' + text],
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as error:
        run.say('status post failed: %s' % error)
        return None
    if done.returncode:
        run.say('status post failed: ' + sanitize(done.stderr.strip()))
        return None
    run.say('posted %s=%s' % (CONTEXT, state))
    return state


def main(argv=None):
    started = time.monotonic()
    args = parse_args(argv)

    del SIGNALS[:]

    def stop(number, _frame):
        SIGNALS.append(number)
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, stop)
    try:
        return execute(args, started)
    except Refused as error:
        print('local-check: refused: %s' % error, file=sys.stderr)
        return ENVIRONMENT if SIGNALS else REFUSED


if __name__ == '__main__':
    sys.exit(main())
