import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import User, { ROLES } from '../models/User.js';

/**
 * Live updates with socket.io.
 *
 * After every change (recorded in the audit log) the server sends a small "changed" signal; each open
 * screen then reloads its own data through the normal API, so access rules still decide what each
 * user sees. Signals carry no entry data, only what kind of thing changed.
 *
 * The browser authenticates with a short-lived token from /api/auth/socket-token (in production the
 * socket connects straight to Render, where the login cookie of the Vercel site is not sent).
 */

let io = null;
const SOCKET_PURPOSE = 'socket';

export const signSocketToken = (user) =>
  jwt.sign({ sub: String(user._id), purpose: SOCKET_PURPOSE }, process.env.JWT_SECRET, { expiresIn: '2m' });

export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    // Auth is by token, not cookies, so any origin may connect (the token is what is checked).
    cors: { origin: true, credentials: false },
  });

  io.use(async (socket, next) => {
    try {
      const payload = jwt.verify(String(socket.handshake.auth?.token || ''), process.env.JWT_SECRET);
      if (payload.purpose !== SOCKET_PURPOSE) throw new Error('bad token');
      const user = await User.findById(payload.sub).select('role isActive').lean();
      if (!user || !user.isActive) throw new Error('inactive');
      socket.data.user = user;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const { _id, role } = socket.data.user;
    socket.join(`user:${_id}`);
    if (role === ROLES.SUPER_ADMIN) socket.join('admins');
  });
  return io;
}

/** Signal kinds per audit entity. */
const KIND = {
  Report: 'entries',
  'Follow-up': 'entries',
  Activity: 'activities',
  Jamiat: 'masters',
  Jamaat: 'masters',
  User: 'users',
  'Hifz Case': 'hifz',
  'Hifz Us Sehhat': 'hifz',
  Settings: 'settings',
};

/**
 * Called by audit() after a change is recorded.
 * - entries / activities / masters: everyone reloads what they show (the API filters by access).
 * - users: Super Admins reload the user list; the changed user reloads their own access
 *   (or is logged out if deactivated / password reset).
 * - the audit log page of Super Admins reloads on anything.
 */
export function notifyChange(entity, entityId) {
  if (!io) return;
  const kind = KIND[entity];
  if (kind === 'users') {
    io.to('admins').emit('changed', { kind: 'users' });
    if (entityId) io.to(`user:${entityId}`).emit('changed', { kind: 'me' });
  } else if (kind) {
    io.emit('changed', { kind, module: entity === 'Report' ? 'report' : entity === 'Follow-up' ? 'followup' : undefined });
  }
  io.to('admins').emit('changed', { kind: 'audit' });
}
