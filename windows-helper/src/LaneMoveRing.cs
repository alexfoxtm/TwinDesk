// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pending lane moves from the UDP thread: a fixed-capacity ring. When the UI thread drains, every
// slot still queued is summed into one delta (as mac-helper's Lane.swift), so injection keeps up with
// high-rate move streams.
using System;

namespace MacShare
{
    sealed class LaneMoveRing
    {
        public const int Capacity = 1024;

        readonly double[] ring = new double[Capacity * 2];
        readonly object gate = new object();
        int head, tail;
        uint lane, route;

        // The UI thread selects the exact driven lane before native code can deliver early moves.
        public void Drive(uint lane, uint route)
        {
            if (route == 0) { Retire(lane); return; }
            lock (gate)
            {
                if (this.lane == lane && this.route == route) return;
                this.lane = lane;
                this.route = route;
                head = tail = 0;
            }
        }

        public bool IsDriven(uint lane, uint route)
        {
            lock (gate) return route != 0 && this.lane == lane && this.route == route;
        }

        public void Retire(uint? lane = null)
        {
            lock (gate)
            {
                if (lane.HasValue && lane.Value != this.lane) return;
                route = 0;
                head = tail = 0;
            }
        }

        public void Clear()
        {
            lock (gate) head = tail = 0;
        }

        public bool Enqueue(uint lane, double dx, double dy)
        {
            lock (gate)
            {
                if (route == 0 || lane != this.lane) return false;
                if (head - tail < Capacity)
                {
                    int i = (head % Capacity) * 2;
                    ring[i] = dx;
                    ring[i + 1] = dy;
                    head++;
                }
                else // full (the UI thread is stuck): add to the newest, nothing is lost
                {
                    int i = ((head - 1) % Capacity) * 2;
                    ring[i] += dx;
                    ring[i + 1] += dy;
                }
                return true;
            }
        }

        // One coalesced delta for everything still in the ring; false when empty.
        public bool TryDrainCoalesced(out double dx, out double dy)
        {
            lock (gate)
            {
                if (tail == head)
                {
                    dx = dy = 0;
                    return false;
                }
                dx = dy = 0;
                while (tail != head)
                {
                    int i = (tail % Capacity) * 2;
                    dx += ring[i];
                    dy += ring[i + 1];
                    tail++;
                }
                head = tail = 0;
                return dx != 0 || dy != 0;
            }
        }

        public int Queued
        {
            get { lock (gate) return head - tail; }
        }

    }
}
