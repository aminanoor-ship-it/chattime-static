// Stand-in for the Socket.IO server: delivers live events to the people who should hear them.
//
// Every open tab has its own hub. Events are delivered to this tab's connected "sockets" and
// relayed over a BroadcastChannel so other tabs of the same browser receive them too.
// Presence (who is online) is worked out from which tabs have a signed-in socket, plus the
// demo bots, which are always online.

import { db, commit, tabChannel } from './store.js';
import { iso, randomHex } from './util.js';

export const tabId = randomHex(6);
const localSockets = new Set();
const remoteTabs = new Map(); // tabId -> { users: number[], ts }
const TAB_TTL_MS = 25000;
let lastOnline = new Set();

// ---- Membership helpers ----
export function memberIds(conversationId) {
  return db.members.filter((m) => m.conversation_id === Number(conversationId) && !m.left_at).map((m) => m.user_id);
}

function audienceOf(userId) {
  const mine = new Set(db.members.filter((m) => m.user_id === userId && !m.left_at).map((m) => m.conversation_id));
  const audience = new Set();
  for (const member of db.members) {
    if (!member.left_at && member.user_id !== userId && mine.has(member.conversation_id)) audience.add(member.user_id);
  }
  return [...audience];
}

// ---- Delivery ----
function deliverLocal(users, event, payload) {
  for (const socket of localSockets) {
    if (users === '*' || users.includes(socket.userId)) socket._receive(event, payload);
  }
}

function emit(users, event, payload) {
  if (users !== '*' && !users.length) return;
  deliverLocal(users, event, payload);
  tabChannel?.postMessage({ k: 'emit', users, event, payload });
}

export const toUser = (userId, event, payload) => emit([Number(userId)], event, payload);
export const toUsers = (userIds, event, payload) => emit([...new Set(userIds.map(Number))], event, payload);
export const toConversation = (conversationId, event, payload) => emit(memberIds(conversationId), event, payload);
export const toEveryone = (event, payload) => emit('*', event, payload);

// Typing indicators go to everyone in the conversation except the person typing.
export function typingToConversation(conversationId, senderId, payload) {
  emit(memberIds(conversationId).filter((id) => id !== senderId), 'typing:update', payload);
}

export function disconnectUser(userId) {
  const id = Number(userId);
  for (const socket of [...localSockets]) if (socket.userId === id) socket._serverDisconnect();
  tabChannel?.postMessage({ k: 'kick', userId: id });
}

// ---- Presence ----
export function onlineUserIds() {
  const online = new Set();
  for (const socket of localSockets) online.add(socket.userId);
  const now = Date.now();
  for (const [id, tab] of remoteTabs) {
    if (now - tab.ts > TAB_TTL_MS) remoteTabs.delete(id);
    else tab.users.forEach((userId) => online.add(userId));
  }
  for (const user of db.users) if (user.is_bot && user.account_status === 'active') online.add(user.id);
  return online;
}

export const isOnline = (userId) => onlineUserIds().has(Number(userId));
export const onlineCount = () => onlineUserIds().size;

function recomputePresence(lastSeenFor = {}) {
  const online = onlineUserIds();
  for (const id of online) {
    if (!lastOnline.has(id)) deliverLocal(audienceOf(id), 'presence:update', { user_id: id, online: true });
  }
  for (const id of lastOnline) {
    if (!online.has(id)) {
      deliverLocal(audienceOf(id), 'presence:update', { user_id: id, online: false, last_seen_at: lastSeenFor[id] || iso() });
    }
  }
  lastOnline = online;
}

function announce() {
  tabChannel?.postMessage({ k: 'tab', tabId, users: [...new Set([...localSockets].map((s) => s.userId))] });
}

export function registerSocket(socket) {
  localSockets.add(socket);
  announce();
  recomputePresence();
}

export function unregisterSocket(socket) {
  if (!localSockets.delete(socket)) return;
  announce();
  const userId = socket.userId;
  if (!isOnline(userId)) {
    const user = db.users.find((u) => u.id === userId);
    const at = iso();
    if (user) {
      user.last_seen_at = at;
      commit().catch(() => {});
    }
    tabChannel?.postMessage({ k: 'left', userId, at });
    recomputePresence({ [userId]: at });
  }
}

export function presenceFor(userId) {
  const audience = new Set(audienceOf(userId));
  return [...onlineUserIds()].filter((id) => audience.has(id));
}

// ---- Wiring ----
export function startHub() {
  if (!tabChannel) return;
  lastOnline = onlineUserIds();
  tabChannel.onmessage = (event) => {
    const message = event.data || {};
    switch (message.k) {
      case 'emit': deliverLocal(message.users, message.event, message.payload); break;
      case 'kick':
        for (const socket of [...localSockets]) if (socket.userId === message.userId) socket._serverDisconnect();
        break;
      case 'tab':
        remoteTabs.set(message.tabId, { users: message.users, ts: Date.now() });
        recomputePresence();
        break;
      case 'left': recomputePresence({ [message.userId]: message.at }); break;
      case 'hello': announce(); break;
      default: break;
    }
  };
  tabChannel.postMessage({ k: 'hello' });
  setInterval(() => { announce(); recomputePresence(); }, 8000);
  window.addEventListener('pagehide', () => {
    tabChannel.postMessage({ k: 'tab', tabId, users: [] });
    for (const socket of localSockets) tabChannel.postMessage({ k: 'left', userId: socket.userId, at: iso() });
  });
}
