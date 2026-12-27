// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// node shared/test/nowplaying.js (macOS). Exercise the native reader and the actual stdout parser
// without loading MediaRemote, looking up an app or touching the user's player.
'use strict';
const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { EventEmitter } = require('node:events');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nowplaying-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const exe = path.join(dir, 'reader');
const source = fs.readFileSync(path.join(__dirname, '../../mac-helper/Sources/twindesk-nowplaying/nowplaying.m'), 'utf8');
// Substitute a virtual clock and pre-encoded JPEG bytes. Stop before the real loader and constructor.
const reader = source.slice(0, source.indexOf('static NSString *appName')) + `
static double seconds;
#define clock_gettime_nsec_np(clock) (seconds * 1e9)
static NSString *appName(NSString *bundle) { return @"Player"; }
static NSString *thumb(NSData *d) {
    return d.length ? [@"data:image/jpeg;base64," stringByAppendingString:[d base64EncodedStringWithOptions:0]] : @"";
}
` + source.slice(source.indexOf('static void emitLine'), source.indexOf('static void run(void)'));
cp.execFileSync('clang', ['-O2', '-fobjc-arc', '-framework', 'Foundation', '-framework', 'AppKit',
  '-framework', 'ImageIO', '-x', 'objective-c', '-', '-o', exe], { input: reader + `
static NSMutableDictionary *info;
static Boolean playing = true;
static void getSample(dispatch_queue_t q, void (^reply)(NSDictionary *)) { reply(info); }
static void getState(dispatch_queue_t q, void (^reply)(Boolean)) { reply(playing); }
static void getPlayer(dispatch_queue_t q, void (^reply)(id)) { reply(@"test.player"); }
static NSString *bundle(id client) { return client; }
static void sample(double time, double position) {
    seconds = time;
    info[@"kMRMediaRemoteNowPlayingInfoElapsedTime"] = @(position);
    read_();
}
int main(int argc, char **argv) {
    @autoreleasepool {
        getInfo = getSample; getPlaying = getState; getClient = getPlayer; clientBundle = bundle;
        NSString *art = @"kMRMediaRemoteNowPlayingInfoArtworkData";
        info = [@{ @"kMRMediaRemoteNowPlayingInfoTitle": @"Track",
                   @"kMRMediaRemoteNowPlayingInfoDuration": @300,
                   art: [NSMutableData dataWithLength:30720] } mutableCopy];
        if (argc == 1) {
            for (int t = 0; t < 300; t += 3) sample(t, t);
            return 0;
        }
        sample(0, 10);
        info[art] = nil;
        sample(3, 15.5); // exactly at tolerance, must not move the anchor
        sample(6, 19);   // forward 3
        sample(9, 19);   // backward 3, same JSON position
        info[@"kMRMediaRemoteNowPlayingInfoPlaybackRate"] = @2;
        sample(9, 19); sample(12, 25);
        playing = false; sample(13, 27); sample(16, 27);
        playbackNotification(@YES); // resumed then paused before the read
        playing = true; sample(16, 27);
        playbackNotification(@NO);  // paused then resumed before the read
        NSMutableData *other = [NSMutableData dataWithLength:30720];
        memset(other.mutableBytes, 1, other.length);
        info[art] = other; sample(17, 29);
        info[art] = nil;
        info[@"kMRMediaRemoteNowPlayingInfoUniqueIdentifier"] = @"another";
        sample(18, 0); // same displayed metadata but a different track without a cover
        info[art] = other; sample(19, 2);
        [info removeAllObjects]; read_(); read_();
    }
}
` });

const proc = Object.assign(new EventEmitter(), { stdin: new EventEmitter(), stdout: new EventEmitter() });
const spawn = cp.spawn;
cp.spawn = () => proc;
const { PcMedia } = require('../web/pcmedia.js');
cp.spawn = spawn;
function stream(t) {
  const media = new PcMedia({ platform: 'none' });
  media._stream();
  t.after(() => proc.stdout.removeAllListeners());
  return media;
}

test('300 seconds of linear playback with 40 KiB of base64 artwork', (t) => {
  const out = cp.execFileSync(exe, { maxBuffer: 5e6 });
  const media = stream(t);
  media.active(false); // A later subscriber still needs EventEmitter.on.
  let changes = 0;
  media.on('change', () => changes++);
  const parse = t.mock.method(JSON, 'parse');
  proc.stdout.emit('data', out);
  const metrics = { lines: out.toString().trimEnd().split('\n').length, bytes: out.length, parses: parse.mock.callCount(), changes };
  console.log(metrics);
  assert.equal(metrics.lines, 1);
  assert.ok(metrics.bytes > 40960 && metrics.bytes < 42000);
  assert.equal(metrics.parses, 1);
  assert.equal(changes, 1);
});

test('seeks, speed, rapid toggles and cover replacement or loss reach the stream', async (t) => {
  const lines = cp.execFileSync(exe, ['changes'], { encoding: 'utf8' }).trimEnd().split('\n');
  const records = lines.map(line => JSON.parse(line));
  assert.deepEqual(records.map(m => m.position), [10, 19, 19, 19, 27, 27, 27, 27, 29, 0, 2, undefined]);
  assert.ok(records.slice(1, 8).every(m => !('art' in m)));
  assert.equal(records[3].rate, 2);
  assert.notEqual(records[8].art, records[0].art);
  assert.equal(records[9].art, '');
  assert.equal(records[10].art, records[8].art);
  assert.deepEqual(records[11], {});

  const media = stream(t);
  const playback = [];
  media.on('playback', p => playback.push(p));
  let time = 0;
  t.mock.method(performance, 'now', () => time * 1000);
  const send = (index, at) => { time = at; proc.stdout.emit('data', lines[index] + '\n'); };
  send(0, 0);
  media.read = async () => '{}';
  await media.poll();
  send(1, 6);
  time = 9;
  assert.equal(media.state().position, 22);
  send(2, 9);
  assert.equal(media.state().position, 19);
  send(3, 9);
  time = 12;
  assert.equal(media.state().position, 25);
  send(4, 13);
  time = 16;
  assert.equal(media.state().position, 27);
  send(5, 16); send(6, 16); send(7, 16);
  assert.deepEqual(playback.slice(3).map(p => p.playing), [true, false, false, true, true]);
  assert.equal(new Set(playback.slice(3).map(p => p.revision)).size, 5);
  assert.equal(media.art(), records[0].art);
  send(8, 17);
  assert.equal(media.art(), records[8].art);
  send(9, 18);
  assert.equal(media.art(), '');
  send(10, 19);
  time = 200;
  assert.equal(media.state().position, 300);
  send(11, 201);
  assert.equal(media.art(), '');
  assert.deepEqual(media.state(), {});
});
