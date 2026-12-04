// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AuroraShellTest {
    private fun named(id: String, name: String = "Desk") = AuroraNamed(id, name)

    @Test fun sameNameKeepsSeparateDevicesAndARetiredIdCannotAct() {
        val devices = shellDevices(
            connectedHost = named("mac-a", "Desk"),
            via = "Wi-Fi",
            rttMs = 12,
            linkState = "idle",
            linkHostId = null,
            computers = listOf(named("mac-a", "Desk") to true, named("mac-b", "Desk") to true),
            peerSession = null,
            peerOn = true,
            phones = listOf(named("ph-1", "Desk") to true, named("ph-2", "Desk") to false),
            waitingFor = "ph-1",
        )
        assertEquals(listOf("mac-a", "mac-b", "ph-1"), devices.map { it.id })
        assertEquals(DeviceAct.Overview, devices[0].act)
        assertEquals(DeviceAct.ConnectComputer, devices.single { it.id == "mac-b" }.act)
        assertEquals(false, devices.single { it.id == "mac-b" }.waiting)
        assertEquals(DeviceAct.ConnectPhone, devices.single { it.id == "ph-1" }.act)
        assertEquals(true, devices.single { it.id == "ph-1" }.waiting)
        assertNull(matchingDevice(devices, "gone", DeviceAct.ConnectComputer))
        assertNull(matchingDevice(devices, "mac-b", DeviceAct.Overview))
        assertEquals("mac-b", matchingDevice(devices, "mac-b", DeviceAct.ConnectComputer)?.id)
    }

    @Test fun connectingAndTheOpenSessionStayOnTheirOwnIds() {
        val devices = shellDevices(
            connectedHost = null,
            via = "Wi-Fi",
            rttMs = null,
            linkState = "connecting",
            linkHostId = "mac-b",
            computers = listOf(named("mac-a") to true, named("mac-b") to true, named("mac-c") to false),
            peerSession = named("ph-live", "Pixel"),
            peerOn = true,
            phones = listOf(named("ph-live", "Pixel") to true, named("ph-wait") to true),
            waitingFor = "ph-wait",
        )
        assertEquals(listOf("ph-live", "mac-a", "mac-b", "ph-wait"), devices.map { it.id })
        assertEquals(DeviceSub.PhoneConnected, devices.single { it.id == "ph-live" }.sub)
        assertEquals(DeviceSub.Nearby, devices.single { it.id == "mac-a" }.sub)
        assertEquals(DeviceSub.Connecting, devices.single { it.id == "mac-b" }.sub)
        assertEquals(DeviceSub.Requesting, devices.single { it.id == "ph-wait" }.sub)
        assertEquals(true, auroraShowsPairCard(onConnection = false))
        assertEquals(false, auroraShowsPairCard(onConnection = true))
    }

    @Test fun deviceCardsReflowByWidth() {
        assertEquals(1, auroraDeviceColumns(360f))
        assertEquals(1, auroraDeviceColumns(205f))
        assertEquals(2, auroraDeviceColumns(412f))
        assertEquals(2, auroraDeviceColumns(600f))
        assertEquals(4, auroraDeviceColumns(840f))
    }
}
