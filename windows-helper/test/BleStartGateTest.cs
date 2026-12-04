// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
using System;
using MacShare;

class BleStartGateTest
{
    static void Main()
    {
        BleStartGate gate = new BleStartGate();
        int first = gate.Capture();
        bool published = false;
        if (!gate.Use(first, () => published = true) || !published) throw new Exception("the current Start may publish");

        string dropped = null;
        gate.Retire(() => dropped = "provider");
        if (dropped != "provider") throw new Exception("Stop drops the provider at the generation boundary");
        published = false;
        if (gate.Use(first, () => published = true) || published) throw new Exception("a Start queued before Stop must not publish");

        int retry = gate.Capture();
        gate.Retire(() => { });
        if (gate.Owns(retry)) throw new Exception("a retry waiting on the old generation is retired with Stop");
        int again = gate.Capture();
        published = false;
        if (!gate.Use(again, () => published = true) || !published) throw new Exception("a Start requested after Stop may publish");
        if (again == first) throw new Exception("Stop moves the generation");

        Console.WriteLine("BleStartGate: passed");
    }
}
