import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { api } from './api';

/**
 * Live updates (socket.io). The server sends { kind, module? } after every change:
 *   entries (module: report | followup), activities, masters, users, me, audit.
 * Screens subscribe with useLive() and reload their own data through the API.
 * After a dropped connection comes back, a 'reconnect' signal reloads everything that may have been missed.
 *
 * Development: same origin (Vite proxies /socket.io). Production: VITE_SOCKET_URL = the API server
 * (Vercel cannot forward sockets), authenticated with a short-lived token instead of the cookie.
 */

let socket = null;
const listeners = new Set();
const emit = (event) => listeners.forEach((l) => l(event));

export function connectLive() {
  if (socket) return;
  let connectedOnce = false;
  socket = io(import.meta.env.VITE_SOCKET_URL || undefined, {
    transports: ['websocket', 'polling'],
    // Called on every (re)connect, so an expired token is never reused.
    auth: (cb) =>
      api
        .get('/auth/socket-token')
        .then((d) => cb({ token: d.token }))
        .catch(() => cb({})),
  });
  socket.on('changed', emit);
  socket.on('connect', () => {
    if (connectedOnce) emit({ kind: 'reconnect' });
    connectedOnce = true;
  });
  // A refused handshake is not retried by socket.io itself: try again a bit later.
  socket.on('connect_error', () => {
    setTimeout(() => socket && !socket.connected && !socket.active && socket.connect(), 5000);
  });
}

export function disconnectLive() {
  socket?.disconnect();
  socket = null;
}

/**
 * Calls `handler(event)` when one of `kinds` changes ('reconnect' is always included).
 * Bursts (e.g. a bulk upload) are merged into one call.
 */
export function useLive(kinds, handler, delay = 300) {
  const ref = useRef(handler);
  ref.current = handler;
  const key = kinds.join(',');

  useEffect(() => {
    const wanted = new Set([...key.split(','), 'reconnect']);
    let timer = null;
    let last = null;
    const listener = (event) => {
      if (!wanted.has(event.kind)) return;
      last = event;
      clearTimeout(timer);
      timer = setTimeout(() => ref.current(last), delay);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      clearTimeout(timer);
    };
  }, [key, delay]);
}
