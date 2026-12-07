'use strict';

const net = require('node:net');

/**
 * Loopback is 127.0.0.0/8 and ::1, plus 127.x written as an IPv4-mapped IPv6
 * address. Everything else, the wildcards 0.0.0.0 and :: included, can be
 * reached from other machines.
 */
function isLoopback(address) {
  const lower = address.toLowerCase();
  if (lower === '::1') return true;
  const v4 = lower.startsWith('::ffff:') ? lower.slice('::ffff:'.length) : lower;
  return net.isIPv4(v4) && v4.startsWith('127.');
}

/**
 * The network address a server is listening on, from server.address(), or
 * null when it is listening on a Unix socket or pipe. Some hosts' process
 * managers (LiteSpeed's lsnode on Hostinger) quietly turn listen(port) into
 * a socket, where address() is the socket's path: nothing on the network can
 * reach that, so there is no address to judge.
 */
function reachableAddress(info) {
  if (!info || typeof info === 'string') return null;
  return info.address;
}

module.exports = { isLoopback, reachableAddress };
