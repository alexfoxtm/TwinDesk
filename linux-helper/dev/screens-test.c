// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Unit test for the Wayland helper's monitor geometry (screens.c), run on any machine:
//   node linux-helper/dev/screens-test.js
// A pointer move into a second monitor must land on it. On KDE Wayland KWin maps an absolute
// pointer over the whole workspace and clamps a point into the nearest output, so the model must
// follow that place rather than refuse at the first monitor's edge (#183).
#include "helper.h"
#include <X11/extensions/Xrandr.h>
#include <stdio.h>

// As the helper has them; no X server here.
Display *dpy_in = 0;
Window root_in = 0;
Screen *DefaultScreenOfDisplay(Display *d) { (void)d; return 0; }
int WidthOfScreen(Screen *s) { (void)s; return 1920; }
int HeightOfScreen(Screen *s) { (void)s; return 1080; }
XRRMonitorInfo *XRRGetMonitors(Display *d, Window w, int active, int *n) { (void)d; (void)w; (void)active; *n = 0; return 0; }
void XRRFreeMonitors(XRRMonitorInfo *m) { (void)m; }
int portals_walk_stop(int x, int y, int tx, int ty, int *ox, int *oy) { (void)x; (void)y; (void)tx; (void)ty; (void)ox; (void)oy; return 0; }

static int fails;
static void check(const char *name, int cond) {
  printf("%s %s\n", cond ? "PASS" : "FAIL", name);
  if (!cond) fails++;
}

int main(void) {
  int ox, oy;
  const int right[] = { SIDE_RIGHT };

  // Two 1920x1080 monitors side by side: a move past the shared edge lands on the second.
  screens_set("0,0,1920,1080,1;1920,0,1920,1080,0");
  screens_walk(2500, 500, 1800, 500, right, 1, &ox, &oy);
  check("side by side: the second monitor is reached", ox == 2500 && oy == 500);
  check("side by side: the shared edge is not outer", !screens_on_outer_edge(1919, 500, SIDE_RIGHT));
  check("side by side: the far edge is outer", screens_on_outer_edge(3839, 500, SIDE_RIGHT));

  // The pointer keeps its fraction of a pixel (#349): at the bottom of the first monitor the
  // rounded target is one pixel below every monitor. KWin clamps it into the nearest output (the
  // second monitor), so the move must land there, not stay on the first.
  screens_walk(2020, 1080, 1919, 1079, right, 1, &ox, &oy);
  check("sub-pixel at the shared edge: the second monitor is reached", ox > 1920 && oy == 1079);

  // KWin picks the nearest output: a point 300 px below a lower second monitor still belongs to
  // the first one, so the model must not run ahead of the compositor into the second.
  screens_set("0,0,1920,1080,1;1920,600,1920,1080,0");
  screens_walk(2100, 300, 1919, 300, right, 1, &ox, &oy);
  check("offset monitor: a point outside it stays on the first", ox <= 1919);
  screens_walk(2100, 700, 1919, 700, right, 1, &ox, &oy);
  check("offset monitor: a point inside it is reached", ox == 2100 && oy == 700);

  // A taller monitor beyond the edge reaches only part of it. Past that stretch nothing of ours is
  // beyond the point, so it is an outer edge: shared/layout-world.js decides from the point, and a
  // Multi-device peer can sit on a stretch of the edge with no monitor of ours behind it (#183).
  // The walk must still cross where the two monitors do share the edge.
  screens_set("0,0,1920,1080,1;1920,0,2560,1440,0");
  check("a taller monitor beyond: the point past its stretch is outer", screens_on_outer_edge(1920, 1200, SIDE_LEFT));
  screens_walk(2500, 800, 1800, 800, right, 1, &ox, &oy);
  check("a taller monitor beyond: the walk still crosses", ox == 2500 && oy == 800);

  // A real outer edge still stops a return move there.
  screens_set("0,0,1920,1080,1;1920,0,1920,1080,0");
  screens_walk(4000, 500, 3800, 500, right, 1, &ox, &oy);
  check("a move off the far edge is held at it", ox == 3839 && oy == 500);

  return fails ? 1 : 0;
}
