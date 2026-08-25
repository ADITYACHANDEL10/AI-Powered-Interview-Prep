import { io } from 'socket.io-client';

/**
 * Socket singleton.
 *
 * One connection is shared by the whole app. React 18 StrictMode mounts effects
 * twice in development, so creating a socket per component would open and
 * abandon connections on every mount; a module-level instance with explicit
 * connect/disconnect avoids that entirely.
 */
let socket = null;

export function getSocket() {
  if (!socket) {
    socket = io(import.meta.env.VITE_SOCKET_URL || '/', {
      // Skip the HTTP long-poll handshake: we know the server speaks WebSocket
      // and the upgrade dance adds latency to the first turn.
      transports: ['websocket', 'polling'],
      autoConnect: false,
      reconnectionAttempts: 8,
      reconnectionDelay: 600,
      reconnectionDelayMax: 4000,
      timeout: 12000,
    });
  }
  return socket;
}

export function connectSocket() {
  const s = getSocket();
  if (!s.connected) s.connect();
  return s;
}

export function disconnectSocket() {
  if (socket?.connected) socket.disconnect();
}

export default getSocket;
