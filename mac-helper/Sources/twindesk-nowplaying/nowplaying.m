// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plays on this Mac, from any app (a browser's YouTube too), with its artwork: macOS's own Now
// Playing (MediaRemote.framework). Since macOS 15.4 it answers only Apple's own processes, so this
// is a library loaded into /usr/bin/perl (shared/web/pcmedia.js starts it):
//   /usr/bin/perl -e 'require DynaLoader; DynaLoader::dl_load_file($ARGV[0], 0) or die; sleep 1 while 1' <this dylib>
// Loaded, it starts a thread of its own (the loader's lock is held until the constructor returns,
// and MediaRemote loads more as it goes) and perl sleeps: one JSON line on stdout whenever what plays changes
//   {title, artist, album, app, bundle, playing, duration, position, rate, art: 'data:image/jpeg;base64,…' | ''}
// (omitted art keeps the previous cover, {} when nothing plays), and commands one a line on stdin: play, pause, toggle, next, previous.
// Calls can send "pause <revision>" or "play <revision>" to act on a fresh, matching snapshot.
// stdin closed (TwinDesk gone): it exits.
#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <ImageIO/ImageIO.h>
#include <math.h>
#include <time.h>
#include <dlfcn.h>

typedef void (*GetInfoFn)(dispatch_queue_t, void (^)(NSDictionary *));
typedef void (*GetPlayingFn)(dispatch_queue_t, void (^)(Boolean));
typedef void (*GetClientFn)(dispatch_queue_t, void (^)(id));
typedef NSString *(*ClientStrFn)(id);
typedef void (*RegisterFn)(dispatch_queue_t);
typedef Boolean (*SendFn)(int, NSDictionary *);

static GetInfoFn getInfo;
static GetPlayingFn getPlaying;
static GetClientFn getClient;
static ClientStrFn clientBundle, clientParent;
static SendFn sendCommand;
static dispatch_queue_t q;
static NSData *lastArtData;
static NSString *lastArt = @"";
static NSString *lastEmittedArt;
static NSArray *lastStaticKey;
static double lastEmittedPos, lastEmittedAt, lastEmittedRate;
static BOOL busy, again;
static NSArray *lastTrack, *lastPlayback;
static NSUInteger trackNumber, playbackRevision;
static BOOL playbackKnown, playbackPlaying;
static void (^afterRead)(void);

static NSString *appName(NSString *bundle) {
    if (!bundle.length) return @"";
    NSURL *u = [[NSWorkspace sharedWorkspace] URLForApplicationWithBundleIdentifier:bundle];
    NSString *n = u ? [[NSFileManager defaultManager] displayNameAtPath:u.path] : nil;
    if ([n hasSuffix:@".app"]) n = [n substringToIndex:n.length - 4];
    return n ?: @"";
}

// The artwork, at most 300 px a side as JPEG (a phone's Lock Screen and Media page need no more).
static NSString *thumb(NSData *d) {
    if (!d.length) return @"";
    CGImageSourceRef src = CGImageSourceCreateWithData((__bridge CFDataRef)d, NULL);
    if (!src) return @"";
    NSDictionary *o = @{ (id)kCGImageSourceCreateThumbnailFromImageAlways: @YES, (id)kCGImageSourceThumbnailMaxPixelSize: @300,
                         (id)kCGImageSourceCreateThumbnailWithTransform: @YES };
    CGImageRef img = CGImageSourceCreateThumbnailAtIndex(src, 0, (__bridge CFDictionaryRef)o);
    CFRelease(src);
    if (!img) return @"";
    NSMutableData *out = [NSMutableData data];
    CGImageDestinationRef dst = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)out, CFSTR("public.jpeg"), 1, NULL);
    if (dst) {
        CGImageDestinationAddImage(dst, img, (__bridge CFDictionaryRef)@{ (id)kCGImageDestinationLossyCompressionQuality: @0.75 });
        CGImageDestinationFinalize(dst);
        CFRelease(dst);
    }
    CGImageRelease(img);
    return out.length ? [@"data:image/jpeg;base64," stringByAppendingString:[out base64EncodedStringWithOptions:0]] : @"";
}

static void emitLine(NSDictionary *d) {
    NSData *j = [NSJSONSerialization dataWithJSONObject:d options:0 error:nil];
    // JSON is already UTF-8. Write the cover and metadata without a round trip through NSString.
    if (j.length) fwrite(j.bytes, 1, j.length, stdout);
    else fputs("{}", stdout);
    fputc('\n', stdout);
    fflush(stdout);
}

static void updatePlayback(NSString *bundle, NSString *title, NSDictionary *info, BOOL playing) {
    NSArray *track = @[ bundle ?: @"", title,
                        info[@"kMRMediaRemoteNowPlayingInfoArtist"] ?: @"",
                        info[@"kMRMediaRemoteNowPlayingInfoAlbum"] ?: @"",
                        info[@"kMRMediaRemoteNowPlayingInfoContentItemIdentifier"] ?:
                            info[@"kMRMediaRemoteNowPlayingInfoUniqueIdentifier"] ?: @"" ];
    if (![track isEqual:lastTrack]) {
        lastTrack = track;
        trackNumber++;
        lastArtData = nil;
        lastArt = @"";
    }
    NSNumber *elapsed = info[@"kMRMediaRemoteNowPlayingInfoElapsedTime"];
    id position = !playing && [elapsed isKindOfClass:NSNumber.class] ? elapsed : NSNull.null;
    NSArray *playback = @[ @(trackNumber), @(playing), position ];
    if (![playback isEqual:lastPlayback]) {
        lastPlayback = playback;
        playbackRevision++;
    }
    playbackKnown = bundle.length && title.length;
    playbackPlaying = playing;
}

static void emitSnapshot(NSString *bundle, NSString *title, NSDictionary *info) {
    if (!title.length) {
        if (!lastStaticKey || lastStaticKey.count) emitLine(@{});
        lastStaticKey = @[];
        lastEmittedArt = nil;
        return;
    }
    // Missing data on the same track keeps its cover. A replacement can have the same byte count.
    NSData *art = info[@"kMRMediaRemoteNowPlayingInfoArtworkData"];
    if ([art isKindOfClass:NSData.class] && ![art isEqualToData:lastArtData]) {
        lastArtData = [art copy];
        lastArt = thumb(art);
    }
    NSNumber *dur = info[@"kMRMediaRemoteNowPlayingInfoDuration"];
    double duration = [dur isKindOfClass:NSNumber.class] && isfinite(dur.doubleValue) ? dur.doubleValue : 0;
    NSNumber *playbackRate = info[@"kMRMediaRemoteNowPlayingInfoPlaybackRate"];
    double rate = [playbackRate isKindOfClass:NSNumber.class] ? playbackRate.doubleValue : 1;
    if (!isfinite(rate) || rate <= 0 || rate > 16) rate = 1;
    NSNumber *elapsed = info[@"kMRMediaRemoteNowPlayingInfoElapsedTime"];
    NSDate *sampledAt = info[@"kMRMediaRemoteNowPlayingInfoTimestamp"];
    double position = [elapsed isKindOfClass:NSNumber.class] ? elapsed.doubleValue : -1;
    if (position >= 0 && playbackPlaying && [sampledAt isKindOfClass:NSDate.class]) {
        position += fmax(0, -sampledAt.timeIntervalSinceNow) * rate;
    }
    if (!isfinite(position) || position < 0) position = -1;
    if (duration > 0) position = fmin(position, duration);

    NSString *artist = [info[@"kMRMediaRemoteNowPlayingInfoArtist"] description] ?: @"";
    NSString *album = [info[@"kMRMediaRemoteNowPlayingInfoAlbum"] description] ?: @"";
    NSArray *key = @[ title, artist, album, bundle ?: @"", @(playbackPlaying), @(duration), @(rate),
                      @(trackNumber), @(playbackRevision) ];
    double now = clock_gettime_nsec_np(CLOCK_MONOTONIC) / 1e9;
    BOOL sameArt = [lastArt isEqualToString:lastEmittedArt];
    if (sameArt && [key isEqual:lastStaticKey]) {
        // Compare with the receiver's anchor, never with a skipped poll. Missing timing is distinct.
        if (position < 0 && lastEmittedPos < 0) return;
        if (position >= 0 && lastEmittedPos >= 0) {
            double expected = lastEmittedPos + (now - lastEmittedAt) * lastEmittedRate;
            if (duration > 0) expected = fmin(expected, duration);
            if (playbackPlaying ? fabs(position - expected) <= 2.5 : position == lastEmittedPos) return;
        }
    }
    NSMutableDictionary *line = [@{
        @"title": title, @"artist": artist, @"album": album,
        @"bundle": bundle ?: @"", @"app": appName(bundle), @"playing": @(playbackPlaying),
        @"playback": playbackKnown ? @{ @"track": @(trackNumber), @"revision": @(playbackRevision), @"playing": @(playbackPlaying) } : NSNull.null,
        @"duration": @(duration), @"position": position >= 0 ? @(position) : NSNull.null, @"rate": @(rate)
    } mutableCopy];
    if (!sameArt || !lastArt.length) line[@"art"] = lastArt;
    emitLine(line);
    lastStaticKey = key;
    lastEmittedArt = lastArt;
    lastEmittedPos = position;
    lastEmittedAt = now;
    lastEmittedRate = rate;
}

static void read_(void) {
    if (busy) { again = YES; return; }
    busy = YES;
    void (^done)(void) = afterRead;
    afterRead = nil;
    getInfo(q, ^(NSDictionary *info) {
        getPlaying(q, ^(Boolean playing) {
            getClient(q, ^(id client) {
                NSString *b = client && clientParent ? clientParent(client) : nil;
                if (!b.length && client && clientBundle) b = clientBundle(client);
                NSString *title = [info[@"kMRMediaRemoteNowPlayingInfoTitle"] description] ?: @"";
                updatePlayback(b, title, info, playing ? YES : NO);
                emitSnapshot(b, title, info);
                if (done && again) afterRead = done; // a notification arrived during this read
                else if (done) done();
                busy = NO;
                if (again) { again = NO; read_(); }
            });
        });
    });
}

static void guardedCommand(NSString *action, NSInteger revision) {
    if (afterRead) return; // the caller sends at most one guarded command at a time
    BOOL pause = [action isEqualToString:@"pause"];
    afterRead = ^{
        BOOL accepted = playbackKnown && playbackRevision == (NSUInteger)revision &&
                        playbackPlaying == pause && sendCommand && sendCommand(pause ? 1 : 0, nil);
        emitLine(@{ @"guarded": action, @"accepted": @(accepted) });
        if (accepted) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 400 * NSEC_PER_MSEC), q, ^{ read_(); });
    };
    read_();
}

static void commands(void) {
    // MediaRemote's commands: 0 play, 1 pause, 2 toggle, 4 next, 5 previous.
    NSDictionary *codes = @{ @"play": @0, @"pause": @1, @"toggle": @2, @"next": @4, @"previous": @5 };
    char line[64];
    while (fgets(line, sizeof line, stdin)) {
        NSString *c = [[NSString stringWithUTF8String:line] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        NSNumber *n = codes[c];
        if (!n) {
            NSArray<NSString *> *parts = [c componentsSeparatedByString:@" "];
            if (parts.count != 2 || ![@[@"pause", @"play"] containsObject:parts[0]] || parts[1].integerValue <= 0) continue;
            dispatch_async(q, ^{ guardedCommand(parts[0], parts[1].integerValue); });
            continue;
        }
        if (sendCommand) sendCommand(n.intValue, nil);
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 400 * NSEC_PER_MSEC), q, ^{ read_(); });
    }
    exit(0); // stdin closed: TwinDesk is gone
}

static void playbackNotification(NSNumber *playing) {
    // An entire pause/resume or resume/pause can occur between snapshots.
    if (playbackKnown && [playing isKindOfClass:NSNumber.class] && playing.boolValue != playbackPlaying) playbackRevision++;
    read_();
}

static void run(void) {
    void *h = dlopen("/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote", RTLD_NOW);
    getInfo = (GetInfoFn)dlsym(h, "MRMediaRemoteGetNowPlayingInfo");
    getPlaying = (GetPlayingFn)dlsym(h, "MRMediaRemoteGetNowPlayingApplicationIsPlaying");
    getClient = (GetClientFn)dlsym(h, "MRMediaRemoteGetNowPlayingClient");
    clientBundle = (ClientStrFn)dlsym(h, "MRNowPlayingClientGetBundleIdentifier");
    clientParent = (ClientStrFn)dlsym(h, "MRNowPlayingClientGetParentAppBundleIdentifier");
    sendCommand = (SendFn)dlsym(h, "MRMediaRemoteSendCommand");
    RegisterFn reg = (RegisterFn)dlsym(h, "MRMediaRemoteRegisterForNowPlayingNotifications");
    if (!getInfo || !getPlaying || !getClient) { printf("{\"error\":\"no MediaRemote\"}\n"); fflush(stdout); exit(2); }
    q = dispatch_queue_create("td.nowplaying", DISPATCH_QUEUE_SERIAL);
    if (reg) reg(q);
    for (NSString *n in @[ @"kMRMediaRemoteNowPlayingInfoDidChangeNotification", @"kMRMediaRemoteNowPlayingApplicationIsPlayingDidChangeNotification",
                           @"kMRMediaRemoteNowPlayingApplicationDidChangeNotification" ]) {
        [[NSNotificationCenter defaultCenter] addObserverForName:n object:nil queue:nil usingBlock:^(NSNotification *note) {
            dispatch_async(q, ^{
                playbackNotification(note.userInfo[@"kMRMediaRemoteNowPlayingApplicationIsPlayingUserInfoKey"]);
            });
        }];
    }
    // Some apps don't announce every change: a look every 3 s as well.
    dispatch_source_t t = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, q);
    dispatch_source_set_timer(t, DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC, NSEC_PER_SEC / 2);
    dispatch_source_set_event_handler(t, ^{ read_(); });
    dispatch_resume(t);
    commands();
}

__attribute__((constructor)) static void start(void) {
    [NSThread detachNewThreadWithBlock:^{ run(); }];
}
