// Test-only stand-in for XRandR (see X11/Xlib.h).
#ifndef TWINDESK_TEST_XRANDR_H
#define TWINDESK_TEST_XRANDR_H
#include <X11/Xlib.h>
typedef struct { int x, y, width, height; int mwidth, mheight; int noutput; int primary; } XRRMonitorInfo;
XRRMonitorInfo *XRRGetMonitors(Display *d, Window w, int active, int *n);
void XRRFreeMonitors(XRRMonitorInfo *m);
#endif
