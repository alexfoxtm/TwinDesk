// TwinDesk — GPL-3.0, see LICENSE.
// Which computers were sent each phone notification, so its removal reaches every one that is
// still connected in the same pairing, and no other. Bounded: the oldest notification id goes
// first, and one id keeps only a few computers. A caller clears it on a Forget, a re-pair and a
// disconnect (Notifs.onWelcome / onClosed), so nothing outlives the session it was noted in.
package com.twindesk.android

internal class NotifSent(private val maxIds: Int = 80, private val maxPerId: Int = 8) {
    // The saved pairing a notification went to: the computer's id and its certificate pin.
    // The socket is not part of it: a reconnect in the same pairing is still that computer.
    data class To(val id: String, val fp: String)

    private val byId = object : LinkedHashMap<String, LinkedHashSet<To>>(32, 0.75f, true) {
        override fun removeEldestEntry(e: MutableMap.MutableEntry<String, LinkedHashSet<To>>?) = size > maxIds
    }

    fun note(key: String, id: String, fp: String) {
        if (key.isEmpty() || id.isEmpty() || fp.isEmpty()) return
        synchronized(byId) {
            val set = byId.getOrPut(key) { LinkedHashSet() }
            set.add(To(id, fp))
            while (set.size > maxPerId) set.remove(set.first())
        }
    }

    // Who has this id, taken out of the record: one removal is reported once.
    fun take(key: String): List<To> = synchronized(byId) { byId.remove(key)?.toList() ?: emptyList() }

    fun clear() = synchronized(byId) { byId.clear() }

    fun size(): Int = synchronized(byId) { byId.size }
}
