// Test-only stand-in for Xlib, so screens.c's monitor geometry can be compiled and run where
// there is no X server (a Mac, CI). Only what helper.h and screens.c name.
#ifndef TWINDESK_TEST_XLIB_H
#define TWINDESK_TEST_XLIB_H
typedef struct _XDisplay Display;
typedef unsigned long Window;
typedef struct _Screen Screen;
typedef struct { int type; } XEvent;
#define True 1
#define False 0
extern Display *dpy_in;
extern Window root_in;
Screen *DefaultScreenOfDisplay(Display *d);
int WidthOfScreen(Screen *s);
int HeightOfScreen(Screen *s);
#endif
