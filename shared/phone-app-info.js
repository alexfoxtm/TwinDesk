// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const P = require('./protocol.js');

function openPhoneAppInfo(phone, request) {
  if (request && Object.hasOwn(request, 'profile')) return;
  const pkg = request?.package;
  if (typeof pkg !== 'string' || pkg.length > 200 ||
      !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg)) return;
  const server = phone?.bridge?.server;
  const target = server?.current;
  if (target?.os !== P.OS.ANDROID || !target.deviceId || target.deviceId !== request.deviceId) return;
  const assets = phone.assetsView();
  const eligible = assets && Object.prototype.hasOwnProperty.call(assets, 'appsDeviceId')
    ? assets.appsDeviceId : assets.deviceId;
  if (eligible !== target.deviceId || !assets.apps.some((app) => app.id === pkg)) return;
  server.sendToClient({ t: P.T.PHONE_APP_INFO, package: pkg });
}

module.exports = { openPhoneAppInfo };
