// TwinDesk — GPL-3.0, see LICENSE.
// An instance without its constructor, for a class that would need a device's Context: this module's
// tests are plain JVM ones. Only what the tested path reads may be used on it.
package com.twindesk.tv

@Suppress("UNCHECKED_CAST")
internal fun <T : Any> bare(type: Class<T>): T {
    val unsafe = Class.forName("sun.misc.Unsafe").getDeclaredField("theUnsafe").apply { isAccessible = true }.get(null)
    return unsafe.javaClass.getMethod("allocateInstance", Class::class.java).invoke(unsafe, type) as T
}

internal fun Any.get(name: String): Any? = javaClass.getDeclaredField(name).apply { isAccessible = true }.get(this)
internal fun Any.put(name: String, value: Any?) { javaClass.getDeclaredField(name).apply { isAccessible = true }.set(this, value) }
