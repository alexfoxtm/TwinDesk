// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A Windows Bluetooth Start may publish only for the generation it captured. Stop retires that
// generation in the same lock as dropping the current provider, so a Start already inside the
// queue, or a retry that was waiting to enter it, cannot advertise afterwards.
using System;

namespace MacShare
{
    sealed class BleStartGate
    {
        int generation;
        readonly object sync = new object();

        public int Capture()
        {
            lock (sync) return generation;
        }

        public bool Owns(int captured)
        {
            lock (sync) return captured == generation;
        }

        // Stop. body runs before any later Use of the retired generation can publish.
        public void Retire(Action body)
        {
            lock (sync)
            {
                generation++;
                if (body != null) body();
            }
        }

        // The queue boundary: publish only while this attempt is still current.
        // False means the caller disposes the provider it built and does not advertise it.
        public bool Use(int captured, Action body)
        {
            lock (sync)
            {
                if (captured != generation) return false;
                if (body != null) body();
                return true;
            }
        }

        public void With(Action body)
        {
            lock (sync) { if (body != null) body(); }
        }
    }
}
