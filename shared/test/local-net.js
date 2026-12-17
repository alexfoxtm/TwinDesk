// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The localAddress contract: private, link-local, ULA and loopback are local; the tailnet, the
// relay, and the internet never are. Run with: node shared/test/local-net.js
'use strict';

const assert = require('assert');
const { localAddress } = require('../local-net.js');

const local = (addr, why, relayAddrs) => assert.strictEqual(localAddress(addr, relayAddrs), true, `${addr} is local (${why})`);
const remote = (addr, why, relayAddrs) => assert.strictEqual(localAddress(addr, relayAddrs), false, `${addr} is not local (${why})`);

// Private IPv4 (RFC 1918) and loopback.
for (const a of ['10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.1.10', '127.0.0.1']) local(a, 'private or loopback IPv4');
// Link-local IPv4.
for (const a of ['169.254.10.20', '169.254.255.255']) local(a, 'link-local IPv4');
// Link-local IPv6, with and without a zone id.
for (const a of ['fe80::1', 'fe80::1%en0', 'fe80::1%25en0', 'feBF::abcd']) local(a, 'link-local IPv6');
// Unique local IPv6 (fc00::/7), and loopback.
for (const a of ['fd00::1', 'fc00::1', 'FD12:3456::78', '::1']) local(a, 'ULA or IPv6 loopback');
// An IPv4-mapped local address is judged by the IPv4 it carries.
for (const a of ['::ffff:192.168.1.10', '::ffff:10.0.0.5']) local(a, 'IPv4-mapped local address');

// The tailnet (100.64.0.0/10) is never local, at its edges too.
for (const a of ['100.64.0.1', '100.70.0.2', '100.127.255.254', '::ffff:100.70.0.2']) remote(a, 'tailnet');
// The embedded Tailscale range fd7a:115c:a1e0::/48 is never local.
for (const a of ['fd7a:115c:a1e0::1', 'fd7a:115c:a1e0:ab12::5']) remote(a, 'embedded tailnet');
// Public addresses are never local.
for (const a of ['8.8.8.8', '1.1.1.1', '203.0.113.5', '2001:4860:4860::8888', '2606:4700::1111']) remote(a, 'public');
// Just outside 100.64.0.0/10 is still not a local range here.
for (const a of ['100.63.255.255', '100.128.0.1']) remote(a, 'outside every local range');
// Nothing to judge.
for (const a of ['', undefined, null]) remote(a, 'empty');

// An address the relay brought in is never local, even when the address itself is private.
remote('10.1.2.3', 'relay address', new Set(['10.1.2.3']));
remote('192.168.1.10', 'relay address', new Set(['192.168.1.10']));
remote('fd00::1', 'relay address', new Set(['fd00::1']));
// The relay set is compared after normalization: mapped IPv4 and case.
remote('::ffff:10.1.2.3', 'relay address, IPv4-mapped', new Set(['10.1.2.3']));
remote('FD00::1', 'relay address, uppercase', new Set(['fd00::1']));
// A relay address that is not the one asked about changes nothing.
local('10.1.2.4', 'not in the relay set', new Set(['10.1.2.3']));

console.log('local-net: private, link-local, ULA and loopback accepted; tailnet, relay and public rejected');
