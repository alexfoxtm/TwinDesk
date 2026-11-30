// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { execFile } = require('child_process');
const { isIPv4 } = require('net');
const { networkInterfaces } = require('os');
const { promisify } = require('util');
const { ifaceFor } = require('./lantype.js');
const { localAddress } = require('./local-net.js');

const exec = promisify(execFile);
const run = async (command, args) => (await exec(command, args, {
  encoding: 'utf8', timeout: 2500, maxBuffer: 256 * 1024, env: { ...process.env, LC_ALL: 'C' },
})).stdout;
const ipv4 = (address) => String(address || '').replace(/^::ffff:/i, '');
const port = (value) => Number.isInteger(value) && value >= 1 && value <= 65535;
const media = /^(?:Wi-Fi|AirPort|Ethernet|Thunderbolt Ethernet|Ethernet Adapter \(\w+\)|USB [0-9/]+ LAN)$/;

async function physicalInterface(platform, flow, command = run, pid = process.pid) {
  // Only macOS currently exposes a supported observation of this live TCP flow. A
  // routing-table lookup, even with the full tuple, cannot establish which device it uses.
  if (platform !== 'darwin') return null;
  const { local, remote, localPort, remotePort, iface } = flow;
  const [flows, ports, route] = await Promise.all([
    command('/usr/bin/nettop', ['-L', '1', '-n', '-m', 'tcp', '-p', String(pid), '-J', 'interface,state']),
    command('/usr/sbin/networksetup', ['-listallhardwareports']),
    command('/sbin/route', ['-n', 'get', '-inet', '-ifscope', iface, remote]),
  ]);
  // nettop's kernel TCP descriptor reports the interface of the established socket.
  const lines = flows.trimEnd().split(/\r?\n/);
  if (lines[0] !== ',interface,state,' || !lines[1]?.endsWith(`.${pid},,,`)) return null;
  const key = `tcp4 ${local}:${localPort}<->${remote}:${remotePort},`;
  const matches = lines.slice(2).filter(line => line.startsWith(key));
  if (matches.length !== 1 || matches[0] !== `${key}${iface},Established,`) return null;
  const hardware = [...ports.matchAll(/^Hardware Port: (.+)\r?\nDevice: (\w+)[ \t]*$/gm)]
    .filter(m => m[2] === iface);
  if (hardware.length !== 1 || !media.test(hardware[0][1])) return null;
  const routeIface = route.match(/^\s*interface:\s*(\w+)\s*$/m)?.[1];
  const flags = route.match(/^\s*flags:\s*<([^>]+)>/m)?.[1]?.split(',');
  return routeIface === iface && flags?.includes('UP') && !flags.some(f => ['GATEWAY', 'REJECT', 'BLACKHOLE'].includes(f))
    ? iface : null;
}

function lanVerifier(interfaces = networkInterfaces, physical = flow => physicalInterface(process.platform, flow)) {
  const observed = new WeakMap();

  function inspect(ws) {
    const socket = ws?._socket;
    const local = ipv4(socket?.localAddress);
    const remote = ipv4(socket?.remoteAddress);
    if (ws?.readyState !== 1 || !socket || socket.destroyed || !isIPv4(local) || !isIPv4(remote) ||
        local === remote || local.startsWith('127.') || remote.startsWith('127.') ||
        !localAddress(remote) || !localAddress(local)) return null;
    const { localPort, remotePort } = socket;
    if (!port(localPort) || !port(remotePort)) return null;
    const matches = Object.entries(interfaces()).flatMap(([iface, list]) =>
      list.filter(a => a.address === local).map(address => ({ iface, address })));
    if (matches.length !== 1) return null;
    const { iface, address } = matches[0];
    if (!/^\w+$/.test(iface) || !ifaceFor(remote, { [iface]: [address] })) return null;
    const revision = JSON.stringify([local, localPort, remote, remotePort, iface, address.netmask, address.mac]);
    return { socket, revision, local, localPort, remote, remotePort, iface };
  }

  function observe(tenure) {
    const flow = inspect(tenure.ws);
    const before = observed.get(tenure);
    if (!flow) { observed.delete(tenure); return null; }
    if (before?.flow.socket === flow.socket && before.flow.revision === flow.revision) return before;
    const next = { flow, pending: null };
    observed.set(tenure, next);
    return next;
  }

  return async function verify(tenure) {
    try {
      const sample = observe(tenure);
      if (!sample) return null;
      const current = () => {
        try { return observe(tenure) === sample; } catch { return false; }
      };
      // Share overlapping probes for this exact observed socket and revision. A later
      // check takes a fresh OS sample instead of reusing a positive route indefinitely.
      if (!sample.pending) {
        sample.pending = Promise.resolve().then(() => physical(sample.flow)).catch(() => null).then(iface => {
          if (iface !== sample.flow.iface && observed.get(tenure) === sample) observed.delete(tenure);
          return iface;
        }).finally(() => { sample.pending = null; });
      }
      const iface = await sample.pending;
      return iface === sample.flow.iface && current() ? current : null;
    } catch {
      return null;
    }
  };
}

module.exports = { lanVerifier, physicalInterface };
