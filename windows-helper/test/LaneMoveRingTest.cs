// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
using System;
using MacShare;

class LaneMoveRingTest
{
    static void Check(bool actual, bool expected, string name)
    {
        if (actual != expected) throw new Exception(name);
    }

    static void Near(double actual, double expected, string name)
    {
        if (!(Math.Abs(actual - expected) <= 1e-9)) throw new Exception(name + " got " + actual);
    }

    static void Main()
    {
        LaneMoveRing ring = new LaneMoveRing();
        double dx, dy;
        ring.Drive(3, 1);

        ring.Enqueue(3, 1, 2);
        ring.Enqueue(3, 3, 4);
        ring.Enqueue(3, -0.5, 1);
        Check(ring.TryDrainCoalesced(out dx, out dy), true, "coalesce");
        Near(dx, 3.5, "coalesce dx");
        Near(dy, 7, "coalesce dy");
        Check(ring.TryDrainCoalesced(out dx, out dy), false, "empty after drain");
        if (ring.Queued != 0) throw new Exception("queue empty");

        for (int i = 0; i < LaneMoveRing.Capacity + 16; i++) ring.Enqueue(3, 1, -1);
        Check(ring.TryDrainCoalesced(out dx, out dy), true, "overflow drain");
        Near(dx, LaneMoveRing.Capacity + 16, "overflow dx");
        Near(dy, -(LaneMoveRing.Capacity + 16), "overflow dy");
        if (ring.Queued != 0) throw new Exception("overflow emptied");

        ring.Enqueue(3, 1e200, 0);
        ring.Enqueue(3, 1e200, 0);
        Check(ring.TryDrainCoalesced(out dx, out dy), true, "large delta");
        Near(dx, 2e200, "large dx");

        ring.Enqueue(3, 0, 0);
        ring.Enqueue(3, 0, 0);
        Check(ring.TryDrainCoalesced(out dx, out dy), false, "zero-only");

        ring.Enqueue(3, 8, 9);
        ring.Drive(4, 2);
        Check(ring.IsDriven(3, 1), false, "old fence after partner changes");
        Check(ring.IsDriven(4, 2), true, "current fence");
        Check(ring.Enqueue(3, 8, 9), false, "old peer after partner changes");
        Check(ring.TryDrainCoalesced(out dx, out dy), false, "old motion retired");
        Check(ring.Enqueue(4, 10, 11), true, "active motion");
        ring.Clear();
        Check(ring.TryDrainCoalesced(out dx, out dy), false, "secure desktop exit clears pending motion");
        Check(ring.IsDriven(4, 2), true, "secure desktop exit keeps the current fence");
        Check(ring.Enqueue(4, 10, 11), true, "motion continues on the same route");
        ring.Retire(3);
        Check(ring.IsDriven(4, 2), true, "stale stop leaves the active peer");
        ring.Retire();
        Check(ring.Enqueue(4, 10, 11), false, "input after Stop");
        Check(ring.TryDrainCoalesced(out dx, out dy), false, "Stop clears pending motion");

        Console.WriteLine("LaneMoveRing: passed");
    }
}
