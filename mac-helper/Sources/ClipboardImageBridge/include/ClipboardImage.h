// TwinDesk — GPL-3.0, see LICENSE.
#import <AppKit/AppKit.h>

static inline NSData * _Nullable TDClipboardImagePNG(NSPasteboard * _Nonnull pasteboard, uint64_t deadlineNs) {
  @try {
    if (clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) >= deadlineNs) return nil;
    NSData *png = [pasteboard dataForType:NSPasteboardTypePNG];
    if (clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) >= deadlineNs) return nil;
    if (png.length) return png;

    NSImage *image = [[NSImage alloc] initWithPasteboard:pasteboard];
    if (clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) >= deadlineNs) return nil;
    CGImageRef bitmap = [image CGImageForProposedRect:NULL context:nil hints:nil];
    if (!bitmap || clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) >= deadlineNs) return nil;
    NSBitmapImageRep *representation = [[NSBitmapImageRep alloc] initWithCGImage:bitmap];
    if (clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) >= deadlineNs) return nil;
    return [representation representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
  } @catch (NSException *exception) {
    // AppKit can raise when a pasteboard representation is invalid.
    return nil;
  }
}
