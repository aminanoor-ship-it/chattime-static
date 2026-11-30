// Entry point of the in-browser backend: boot, request handling and socket events.

import {
  db, loadDb, sync, commit, resetEverything,
} from './store.js';
import * as hub from './hub.js';
import * as svc from './services.js';
import { dispatch, resolveSession, getToken } from './routes.js';
import { seed } from './seed.js';
import { installBots } from './bots.js';
import { HttpError, toId } from './util.js';

// One piece of work at a time per browser (and across tabs when the browser supports locks),
// so two requests can never overwrite each other's changes.
let chain = Promise.resolve();
export function exclusive(work) {
  const run = () => (navigator.locks?.request
    ? navigator.locks.request('chattime-db', work)
    : work());
  const result = chain.then(run, run);
  chain = result.catch(() => {});
  return result;
}

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

let booted = null;
export function boot() {
  if (!booted) {
    booted = (async () => {
      const first = await loadDb();
      if (first) { seed(); await commit(); }
      hub.startHub();
      installBots(exclusive, sync, commit);
    })();
  }
  return booted;
}

export async function handle(method, url, options = {}) {
  await boot();
  return exclusive(async () => {
    await sync();
    const mutating = method.toUpperCase() !== 'GET';
    try {
      const result = await dispatch(method, url, options);
      if (mutating) await commit();
      return { status: result.status, data: clone(result.data) };
    } catch (error) {
      if (mutating) await commit().catch(() => {});
      throw error;
    }
  });
}

export async function resetDemo() {
  await resetEverything();
  location.reload();
}

// ---------------------------------------------------------------- sockets
export async function authenticateSocket(socket) {
  await boot();
  return exclusive(async () => {
    await sync();
    const found = resolveSession(getToken());
    if (!found) return null;
    socket.userId = found.user.id;
    return found.user.id;
  });
}

export function afterConnect(socket) {
  const userId = socket.userId;
  socket._receive('presence:initial', hub.presenceFor(userId));
  exclusive(async () => {
    await sync();
    svc.markDelivered(userId);
    await commit();
  }).catch(() => {});
}

function failure(error) {
  return { ok: false, message: error instanceof HttpError ? error.message : 'Something went wrong. Try again.' };
}

function respond(ack, work) {
  exclusive(async () => {
    await sync();
    try {
      const result = await work();
      await commit();
      return { ok: true, ...(result || {}) };
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      await commit().catch(() => {});
      return failure(error);
    }
  }).then((reply) => { if (typeof ack === 'function') setTimeout(() => ack(clone(reply)), 0); });
}

export function socketEvent(socket, event, payload = {}, ack) {
  const userId = socket.userId;
  const me = () => svc.findUser(userId);
  switch (event) {
    case 'conversation:join':
      return respond(ack, () => ({ joined: Boolean(svc.getMembership(toId(payload.conversation_id), userId)) }));
    case 'message:send':
      return respond(ack, async () => {
        const result = await svc.createMessage({
          conversationId: toId(payload.conversation_id), sender: me(), body: payload.body, replyToId: payload.reply_to_message_id,
          attachmentIds: payload.attachment_ids, clientMessageId: payload.client_message_id,
        });
        return { message: result.message, duplicate: result.duplicate };
      });
    case 'message:edit':
      return respond(ack, async () => ({ message: await svc.editMessage(toId(payload.message_id), userId, payload.body) }));
    case 'message:delete':
      return respond(ack, async () => ({ message: await svc.deleteMessage(toId(payload.message_id), userId) }));
    case 'reaction:add':
      return respond(ack, () => svc.setReaction(toId(payload.message_id), me(), payload.emoji, true));
    case 'reaction:remove':
      return respond(ack, () => svc.setReaction(toId(payload.message_id), me(), payload.emoji, false));
    case 'message:delivered': {
      const ids = Array.isArray(payload.message_ids) ? payload.message_ids : [payload.message_id];
      return respond(null, () => { svc.markDelivered(userId, ids); });
    }
    case 'conversation:read':
      return respond(ack, () => {
        const conversationId = toId(payload.conversation_id);
        if (conversationId) svc.markRead(conversationId, userId);
      });
    case 'typing:start':
    case 'typing:stop': {
      const typing = event === 'typing:start';
      const conversationId = toId(payload.conversation_id);
      if (!conversationId || !svc.getMembership(conversationId, userId)) return undefined;
      const now = Date.now();
      if (typing && now - (socket._lastTyping || 0) < 400) return undefined;
      socket._lastTyping = now;
      return hub.typingToConversation(conversationId, userId, {
        conversation_id: conversationId, user_id: userId, display_name: me()?.display_name, typing,
      });
    }
    default:
      return undefined;
  }
}

export function stoppedTyping(socket) {
  for (const member of db.members) {
    if (member.user_id === socket.userId && !member.left_at) {
      hub.typingToConversation(member.conversation_id, socket.userId, { conversation_id: member.conversation_id, user_id: socket.userId, typing: false });
    }
  }
}

export { hub };
