#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Local check gate: run a pull request's checks on this Mac, on one exact commit.

Run the copy from a trusted checkout against the lane's worktree:

  tools/build/local-check.py --worktree <path> --sha <40-hex> [--pr <n>] [--base <ref>]
      [--mode fast|full|release] [--plan-check "<cmd>"]... [--timeout-total <=1800]
      [--post-status] [--allow-primary]

It refuses (exit 3, no status) unless HEAD equals --sha, the tree is clean, and, with --pr,
the pull request head equals --sha. It repeats those three checks after the run.
Exit codes: 0 success, 1 failure, 2 environment, 3 refused or stale.

Receipt, shared with AppShare and WayPair (schema 1). It is written beside the log as
<log stem>.json:

  {"schema": 1, "repo": "owner/name", "pr": int|null, "sha": "<40-hex>", "mode": "fast",
   "steps": [{"name": str, "command": str, "exit": int|null, "seconds": float,
              "locks": [absolute lock path], "outcome": "pass|failure|environment|timeout|skip"}],
   "clean_before": bool, "clean_after": bool,
   "result": "success|failure|environment", "log": "<absolute log path>"}

"steps", "clean_before", "clean_after", "result" and "log" are always present. "base",
"areas", "status_posted" and "note" are extra.

Locks. A step runs without a lock only when this file can show it compiles nothing: an
in-process check, `node --check`, or a script whose whole static import graph cannot start a
process. Everything else holds a shared lock for the length of that step. The locks are kernel
flock(2), compatible with `lockf -k`, never unlinked and never preempted:
~/orca/tmp/appshare-xcode.lock and ~/orca/tmp/appshare-gradle.lock. A wait that runs out is an
environment result. A process that calls setsid() leaves its step's process group and is
outside the timeout kill.
"""

import argparse
import ast
import fcntl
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
import time

REPO = 'alexfoxtm/TwinDesk'
CONTEXT = 'local-check'
MAX_TOTAL = 1800
SUCCESS, FAILURE, ENVIRONMENT, REFUSED = 0, 1, 2, 3
HOME = os.path.expanduser('~')


def env_path(name, default):
    return os.path.abspath(os.environ.get(name) or os.path.join(HOME, 'orca/tmp', default))


def lock_paths():
    return {
        'xcode': env_path('TWINDESK_XCODE_LOCK', 'appshare-xcode.lock'),
        'gradle': env_path('TWINDESK_GRADLE_LOCK', 'appshare-gradle.lock'),
        'gate': env_path('TWINDESK_CHECK_LOCK', 'twindesk-local-check.lock'),
        'slot': env_path('TWINDESK_COMPILE_SLOT', 'twindesk-compile-slot'),
    }


# --- what the tree's tests need ---------------------------------------------------------------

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
    'mac-helper/test/emergency-input-gate.swift': _helper('EmergencyInputGate'),
    'mac-helper/test/emergency-shortcut.swift': _helper('EmergencyShortcut', 'KeyCodes'),
    'mac-helper/test/input-source-shortcut.swift': _helper('InputSourceShortcut',
                                                           generate='input-sources'),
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


# --- proof that a step compiles nothing -------------------------------------------------------

PURE_BUILTINS = {
    'assert', 'assert/strict', 'buffer', 'crypto', 'dgram', 'dns', 'events', 'fs', 'fs/promises',
    'http', 'https', 'net', 'os', 'path', 'perf_hooks', 'querystring', 'readline', 'stream',
    'string_decoder', 'test', 'timers', 'timers/promises', 'tls', 'tty', 'url', 'util', 'zlib',
}
PURE_PACKAGES = {'ws'}
JS_ESCAPES = re.compile(
    r'child_process|cluster|worker_threads|\bvm\b|process\s*\.\s*(binding|dlopen|mainModule)|\.\s*require\b|\bexecve\b|'
    r'\beval\b|\bFunction\s*\(|createRequire|\bModule\b|getBuiltinModule|\bglobal(This)?\s*\[')
JS_REQUIRE = re.compile(r'(?<![\w$.])require\b(?!\s*\.\s*(?:resolve|cache|main)\b)')
JS_LITERAL_CALL = re.compile(r'\s*\(\s*([\'"])([^\'"\n\\]+)\1\s*\)')
JS_IMPORT_CALL = re.compile(r'(?<![\w$.])import\s*\(')
JS_FROM = re.compile(r'(?:\bfrom|^\s*import)\s+([\'"])([^\'"\n]+)\1', re.M)


def js_graph_is_pure(root, rel):
    """True only when the file and everything it statically imports cannot start a process."""
    root = os.path.realpath(root)
    todo, seen = [os.path.join(root, rel)], set()
    while todo:
        path = os.path.realpath(todo.pop())
        if path in seen:
            continue
        seen.add(path)
        if not path.startswith(root + os.sep):
            return False
        if path.endswith('.json'):
            continue
        try:
            with open(path, encoding='utf-8') as handle:
                text = handle.read()
        except (OSError, UnicodeDecodeError):
            return False
        if JS_ESCAPES.search(text):
            return False
        specs = []
        for match in JS_REQUIRE.finditer(text):
            literal = JS_LITERAL_CALL.match(text, match.end())
            if not literal:
                return False
            specs.append(literal.group(2))
        for match in JS_IMPORT_CALL.finditer(text):
            literal = JS_LITERAL_CALL.match(text, match.end() - 1)
            if not literal:
                return False
            specs.append(literal.group(2))
        specs += [m.group(2) for m in JS_FROM.finditer(text)]
        for spec in specs:
            bare = spec[5:] if spec.startswith('node:') else spec
            if bare in PURE_BUILTINS or spec in PURE_PACKAGES:
                continue
            if not spec.startswith(('./', '../', '/')) and spec not in ('.', '..'):
                return False
            base = os.path.normpath(os.path.join(os.path.dirname(path), spec))
            for suffix in ('', '.js', '.json', '.mjs', '.cjs', '/index.js'):
                if os.path.isfile(base + suffix):
                    todo.append(base + suffix)
                    break
            else:
                return False
    return True


PY_PURE_MODULES = {'__future__', 'argparse', 'collections', 'dataclasses', 'fnmatch', 'json', 'os',
                   'pathlib', 're', 'sys', 'typing'}


def python_is_pure(path):
    try:
        with open(path, encoding='utf-8') as handle:
            tree = ast.parse(handle.read())
    except (OSError, SyntaxError, UnicodeDecodeError):
        return False
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            if any(a.name.split('.')[0] not in PY_PURE_MODULES for a in node.names):
                return False
        elif isinstance(node, ast.ImportFrom):
            if node.level or (node.module or '').split('.')[0] not in PY_PURE_MODULES:
                return False
            if (node.module == 'os'):
                return False
        elif isinstance(node, ast.Attribute):
            if re.match(r'(system|popen|exec\w*|spawn\w*|posix_spawn\w*|fork\w*|startfile)$', node.attr):
                return False
        elif isinstance(node, ast.Name) and node.id in ('eval', 'exec', '__import__', 'getattr'):
            return False
    return True


GRADLE_WORDS = re.compile(r'gradle|kotlinc|javac|\bjava\b', re.I)
APPLE_WORDS = re.compile(r'swiftc|xcrun|xcodebuild|xcodegen|\bcargo\b|\bclang\b|\bgo\b|build\.sh|build-app')


def locks_for(text):
    """Which shared locks an unproven step holds. An unrecognised child gets the Apple lock."""
    gradle = bool(GRADLE_WORDS.search(text))
    locks = ['gradle'] if gradle else []
    if not gradle or APPLE_WORDS.search(text):
        locks.insert(0, 'xcode')
    return locks


# --- steps ------------------------------------------------------------------------------------

class Step:
    def __init__(self, name, commands=(), locks=(), cwd='', timeout=180, env=None, slot=False,
                 node=False, check=None, skip=None, problem=None, prepare=None, show=None):
        self.name, self.commands, self.locks, self.cwd = name, list(commands), list(locks), cwd
        self.timeout, self.env, self.slot, self.node = timeout, env or {}, slot, node
        self.check, self.skip, self.problem, self.prepare = check, skip, problem, prepare
        self.show = show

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
    locks = [] if js_graph_is_pure(root, rel) else locks_for(text)
    return Step(rel, [runner], locks, node=True)


def syntax_step(name, files):
    return Step(name, [['node', '--check', f] for f in files], node=True, timeout=600,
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
        steps.append(Step('docs-reachable', [['python3', reach, '.']],
                          [] if python_is_pure(reach) else ['xcode']))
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
                          timeout=300, prepare=prepare))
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


def gradle_step(root, project, task, filters):
    command = ['./gradlew', '--no-daemon', '--offline', task]
    for name in filters:
        command += ['--tests', name]
    return Step('gradle-' + project, [command], ['gradle'], cwd=project, timeout=900, slot=True)


def gradle_filters(root, project, changed):
    tests = {}
    for folder, _, names in os.walk(os.path.join(root, project, 'app/src')):
        for name in names:
            if name.endswith(('Test.kt', 'Test.java')):
                tests[name.rsplit('.', 1)[0]] = True
    wanted = set()
    for path in changed:
        stem, ext = os.path.splitext(os.path.basename(path))
        if path.startswith(project + '/') and ext in ('.kt', '.java'):
            for candidate in (stem, stem + 'Test'):
                if candidate in tests:
                    wanted.add('*' + candidate)
    return sorted(wanted) or ['*DiagnosticFilesTest']


def network_steps(root):
    def go(name, args, **kw):
        return Step(name, [['go'] + args], ['xcode'], cwd='network', timeout=600, slot=True, **kw)
    steps = [
        go('go-vet', ['vet', './...']),
        go('go-test', ['test', '-count=1', './...']),
        go('go-test-race', ['test', '-count=1', '-race', './...']),
        go('go-test-tags', ['test', '-tags', 'ts_omit_logtail ts_omit_portmapper', '-count=1', './...'],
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


def mentioning(root, tracked, changed_path):
    needle = os.path.basename(changed_path)
    return [f for f in tracked if needle in read(root, f)]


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

    js = [f for f in live if f.endswith(('.js', '.mjs', '.cjs')) and '/node_modules/' not in f]
    if full:
        js = [f for f in tracked if f.endswith('.js') and not f.startswith('web/')
              and '/node_modules/' not in f] + [f for f in tracked if re.match(r'web/.*\.js$', f)]
    if js:
        steps.append(syntax_step('syntax', js))

    shared_tests = [f for f in tests_in(tracked, r'shared/test/[^/]+\.js$') if f not in NOT_A_TEST]
    mac_tests = tests_in(tracked, r'mac/test/[^/]+\.js$')
    mesh_tests = tests_in(tracked, r'mac/mesh/test/[^/]+\.test\.js$')
    selected = []
    if full:
        selected = shared_tests + mac_tests + mesh_tests
    else:
        for path in changed:
            if path.startswith('shared/'):
                if path in shared_tests:
                    selected.append(path)
                elif not path.startswith('shared/test/'):
                    selected += mentioning(root, shared_tests + mac_tests + mesh_tests, path)
        if 'mac' in areas:
            selected += [f for f in MAC_CORE if f in exists]
            selected += [f for f in live if f in mac_tests or f in mesh_tests]
    steps += [node_step(root, f) for f in selected]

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
            steps.append(Step(rel, [['python3', rel]], ['xcode'], timeout=600, node=False))

    if (full or any(p.startswith('native/tdfast/') for p in changed)) and \
            'native/tdfast/Cargo.toml' in exists:
        steps.append(Step('cargo-test', [['cargo', 'test', '--locked']], ['xcode'],
                          cwd='native/tdfast', timeout=900, slot=True,
                          env={'CARGO_TARGET_DIR': '{scratch}/cargo'}))

    for project, task in (('android', ':app:testFullDebugUnitTest'),
                          ('android-tv', ':app:testDebugUnitTest')):
        if (full or project in areas) and project + '/gradlew' in exists:
            steps.append(gradle_step(root, project, task,
                                     [] if full else gradle_filters(root, project, changed)))

    if full or 'tools' in areas:
        steps += tool_steps(root, tracked)

    for index, command in enumerate(plan_checks, 1):
        steps.append(Step('plan-check-%d' % index, [['bash', '-c', command]], ['xcode', 'gradle'],
                          timeout=900, slot=True, show=command))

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

    def __init__(self, path):
        self.path, self.fd = path, None

    def acquire(self, deadline):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        self.fd = os.open(self.path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        while True:
            try:
                fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return True
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    self.release()
                    return False
                time.sleep(0.2)

    def release(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None


class CompileSlot:
    """The mkdir slot tools/build/local-build.sh uses. Only the owner's token removes it."""

    def __init__(self, path):
        self.path, self.token = path, None

    def acquire(self, deadline):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        while True:
            try:
                os.mkdir(self.path)
                break
            except FileExistsError:
                if time.monotonic() >= deadline:
                    return False
                time.sleep(0.2)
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


def kill_group(process):
    """End the step's whole process group, including children that outlived their parent."""
    for sig, grace in ((signal.SIGTERM, 5), (signal.SIGKILL, 5)):
        try:
            os.killpg(process.pid, sig)
        except (ProcessLookupError, PermissionError):
            break
        end = time.monotonic() + grace
        while time.monotonic() < end:
            process.poll()
            try:
                os.killpg(process.pid, 0)
            except (ProcessLookupError, PermissionError):
                break
            time.sleep(0.05)
        else:
            continue
        break
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        pass


def spawn(argv, cwd, env, log, seconds):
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
    process = subprocess.Popen([program] + argv[1:], cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                               stdout=log, stderr=log, start_new_session=True)
    try:
        return process.wait(timeout=seconds), None
    except subprocess.TimeoutExpired:
        return None, None
    finally:
        kill_group(process)


ENVIRONMENT_OUTPUT = re.compile(
    r'No cached version of|available for offline mode|SDK location not found|'
    r'Cannot find module \'ws\'|no space left on device|'
    r'compile slot busy|shared (xcode|gradle) lock busy', re.I)


def find_node(root):
    """A directory holding the Node that .node-version pins, or None."""
    wanted = read(root, '.node-version').strip()
    candidates = [os.environ.get('TWINDESK_NODE'), shutil.which('node'),
                  os.path.join(HOME, 'orca/tmp/node-v%s/bin/node' % wanted)]
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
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


def sanitize(line):
    line = re.sub(r'(gh[pousr]_|github_pat_)[A-Za-z0-9_]+', '<redacted>', line)
    line = re.sub(r'(?i)(authorization|bearer|token|secret|password|passwd|api[_-]?key)'
                  r'(["\']?\s*[:=]\s*|\s+)(\S+)', r'\1\2<redacted>', line)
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


def run_step(step, context):
    root, scratch, log = context['root'], context['scratch'], context['log']
    deadline, paths = context['deadline'], context['paths']
    record = {'name': step.name, 'command': step.command, 'exit': None, 'seconds': 0.0,
              'locks': [], 'outcome': 'skip'}
    log.write(('\n=== %s ===\n$ %s\n' % (step.name, step.command)).encode())

    def finish(outcome, note=None, code=None):
        record['outcome'], record['exit'] = outcome, code
        if note:
            record['note'] = note
            log.write((note + '\n').encode())
        log.write(('outcome=%s exit=%s seconds=%.1f\n'
                   % (outcome, code, record['seconds'])).encode())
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

    held = []
    try:
        wanted = [(n, FileLock(paths[n])) for n in ('xcode', 'gradle') if n in step.locks]
        if step.slot:
            wanted.append(('slot', CompileSlot(paths['slot'])))
        for name, lock in wanted:
            wait = 0 if name in context['busy'] else context['lock_wait']
            if not lock.acquire(min(deadline, time.monotonic() + wait)):
                context['busy'].add(name)
                context['starved'] = True
                return finish('environment', 'lock busy: ' + paths[name])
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
        for argv in step.commands:
            argv = [a.replace('{scratch}', scratch) for a in argv]
            left = step_deadline - time.monotonic()
            code, reason = (None, None) if left <= 0 else \
                spawn(argv, os.path.join(root, step.cwd), env, log, left)
            if code != 0:
                break
        record['seconds'] = round(time.monotonic() - started, 1)
        if code == 0:
            return finish('pass', code=0)
        with open(context['log_path'], 'rb') as handle:
            handle.seek(offset)
            output = handle.read().decode('utf-8', 'replace')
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
            lock.release()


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
        text = '%s %s: %s; %s' % (first['name'], word, mode, text)
    elif result != 'success':
        text = 'failed: tree dirty after run; ' + text
    tail = ' (%s)' % os.path.basename(log_path)
    return text[:140 - len(tail)] + tail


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
        self.areas, self.excerpts = [], []
        self.final = False  # True only when the tested commit was checked again after the run.

    def say(self, line):
        self.log.write((line + '\n').encode())
        self.log.flush()
        print('local-check: ' + line, flush=True)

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
                   'excerpts': run.excerpts}
        for step in steps:
            if time.monotonic() >= deadline:
                # A budget spent waiting for a shared lock says nothing about the commit.
                outcome = 'environment' if context['starved'] else 'timeout'
                receipt['steps'].append({'name': step.name, 'command': step.command, 'exit': None,
                                         'seconds': 0.0, 'locks': [], 'outcome': outcome})
                run.say('timed out before ' + step.name)
                break
            record = run_step(step, context)
            receipt['steps'].append(record)
            run.say('%-11s %6.1fs %s' % (record['outcome'], record['seconds'], record['name']))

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
        if 'environment' in outcomes or 'pass' not in outcomes:
            return ENVIRONMENT
        receipt['result'] = 'success'
        return SUCCESS
    finally:
        if scratch:
            remove_tree(scratch)
        gate.release()


def execute(args, started):
    root = os.path.realpath(
        git(os.path.abspath(args.worktree), 'rev-parse', '--show-toplevel').strip())
    run = Run(args, root)
    code = ENVIRONMENT
    try:
        code = check(run, started + args.timeout_total, lock_paths())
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
    if run.excerpts:
        print('--- failing output (sanitized) ---')
        print('\n'.join([line for block in run.excerpts for line in block][:40]))
    if args.post_status:
        if not run.final:
            run.say('no status posted: the run has no final result for this commit')
        elif not any(r['outcome'] in ('pass', 'failure', 'timeout') for r in run.receipt['steps']):
            run.say('no status posted: no step ran')
        else:
            run.receipt['status_posted'] = post(run)
            if run.receipt['status_posted'] is None and code == SUCCESS:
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

    def stop(number, _frame):
        for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            signal.signal(sig, signal.SIG_IGN)
        raise Interrupted(number)
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, stop)
    try:
        return execute(args, started)
    except Refused as error:
        print('local-check: refused: %s' % error, file=sys.stderr)
        return REFUSED


if __name__ == '__main__':
    sys.exit(main())
