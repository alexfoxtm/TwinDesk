// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { execFileSync } = require('child_process');
const { readFileSync, realpathSync } = require('fs');
const { isIPv4 } = require('net');
const { networkInterfaces } = require('os');
const { ifaceFor } = require('./lantype.js');
const { localAddress } = require('./local-net.js');

const ipv4 = (address) => String(address || '').replace(/^::ffff:/i, '');
const run = (command, args) => execFileSync(command, args, {
  encoding: 'utf8', timeout: 2500, maxBuffer: 256 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
});

// Verify the OS route for the socket's endpoints and the adapter behind that route. Private
// addresses, interface names and even an Ethernet link type alone don't identify hardware.
function physicalInterface(platform, socket, command = run, realpath = realpathSync, read = readFileSync) {
  const local = ipv4(socket?.localAddress);
  const remote = ipv4(socket?.remoteAddress);
  if (!isIPv4(local) || !isIPv4(remote)) return null;
  if (platform === 'linux') {
    const { localPort, remotePort } = socket;
    if (![localPort, remotePort].every(p => Number.isInteger(p) && p >= 1 && p <= 65535)) return null;
    const routes = JSON.parse(command('ip', ['-j', '-4', 'route', 'get', remote, 'from', local,
      'ipproto', 'tcp', 'sport', String(localPort), 'dport', String(remotePort)]));
    const route = routes.length === 1 ? routes[0] : null;
    if (!route?.dev || route.gateway || (route.type && route.type !== 'unicast') ||
        !/^[\w.-]{1,15}$/.test(route.dev) || route.dev === '.' || route.dev === '..') return null;
    const iface = `/sys/class/net/${route.dev}`;
    const device = realpath(`${iface}/device`);
    if (!device.startsWith('/sys/devices/') || device.startsWith('/sys/devices/virtual/') ||
        read(`${iface}/type`, 'utf8').trim() !== '1') return null;
    return route.dev;
  }
  if (platform === 'darwin') {
    const route = command('/sbin/route', ['-n', 'get', '-inet', remote]);
    const iface = route.match(/^\s*interface:\s*(\w+)\s*$/m)?.[1];
    const flags = route.match(/^\s*flags:\s*<([^>]+)>/m)?.[1]?.split(',');
    if (!iface || !flags?.includes('UP') || flags.some(f => ['GATEWAY', 'REJECT', 'BLACKHOLE'].includes(f))) return null;
    const ports = command('/usr/sbin/networksetup', ['-listallhardwareports']);
    const port = [...ports.matchAll(/^Hardware Port: (.+)\r?\nDevice: (\w+)\s*$/gm)].find(m => m[2] === iface)?.[1];
    return port && /^(?:Wi-Fi|AirPort|Ethernet|Thunderbolt Ethernet|Ethernet Adapter \(\w+\)|USB [0-9/]+ LAN)$/.test(port)
      ? iface : null;
  }
  if (platform === 'win32') {
    const script = `
      $ErrorActionPreference = 'Stop'
      $routes = @(Find-NetRoute -LocalIPAddress '${local}' -RemoteIPAddress '${remote}' |
        Where-Object { $_.NextHop -eq '0.0.0.0' -and $_.DestinationPrefix -ne '0.0.0.0/0' })
      if ($routes.Count -ne 1) { exit 1 }
      $adapters = @(Get-NetAdapter -Physical | Where-Object {
        $_.InterfaceIndex -eq $routes[0].InterfaceIndex -and $_.Status -eq 'Up' -and $_.InterfaceType -in 6,71
      })
      if ($adapters.Count -ne 1) { exit 1 }
      $adapters[0].Name
    `;
    return command('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script]).trim() || null;
  }
  return null;
}

function lanSocket(ws, interfaces = networkInterfaces, physical = socket => physicalInterface(process.platform, socket)) {
  const socket = ws?._socket;
  const peer = ipv4(socket?.remoteAddress);
  const local = ipv4(socket?.localAddress);
  if (!isIPv4(peer) || !isIPv4(local) || peer.startsWith('127.') || local.startsWith('127.') ||
      !localAddress(peer) || !localAddress(local)) return false;
  try {
    // An address held by several interfaces cannot identify this socket's interface.
    const matches = Object.entries(interfaces()).filter(([, list]) => list.some(a => a.address === local));
    if (matches.length !== 1) return false;
    const [iface, addresses] = matches[0];
    return !!ifaceFor(peer, { [iface]: addresses.filter(a => a.address === local) }) && physical(socket) === iface;
  } catch {
    return false;
  }
}

module.exports = { lanSocket, physicalInterface };
