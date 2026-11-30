// Business rules, ported from the original Node/MySQL server to plain JavaScript over `db`.
// Function names and response shapes match the original so the React UI works unchanged.

import {
  db, nextId, loadFile, removeFile,
} from './store.js';
import * as hub from './hub.js';
import {
  HttpError, badRequest, forbidden, notFound, toId, iso, containsCI,
} from './util.js';

// Other modules (the demo bots) can listen for every new message.
export const afterMessage = [];

export const findUser = (id) => db.users.find((u) => u.id === Number(id)) || null;
const findConversation = (id) => db.conversations.find((c) => c.id === Number(id)) || null;
const findMessage = (id) => db.messages.find((m) => m.id === Number(id)) || null;

// Avatars are small data URLs kept on the user/group record itself.
export const avatarUrl = (owner) => owner?.avatar_data || null;

// ---------------------------------------------------------------- users
export function publicSelf(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    display_name: user.display_name,
    phone: user.phone || '',
    bio: user.bio || '',
    avatar_url: avatarUrl(user),
    role: user.role,
    created_at: user.created_at,
  };
}

export function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    bio: user.bio || '',
    avatar_url: avatarUrl(user),
    last_seen_at: user.last_seen_at || null,
  };
}

// ---------------------------------------------------------------- settings
export const FILE_CATEGORIES = ['image', 'document', 'audio', 'video'];

const DEFAULT_SETTINGS = {
  max_upload_mb: 10,
  allowed_file_categories: FILE_CATEGORIES,
  message_edit_window_minutes: 15,
  max_group_members: 100,
  registration_open: true,
};

const VALIDATORS = {
  max_upload_mb: (value) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 50) throw badRequest('Maximum upload size must be 1–50 MB.');
    return n;
  },
  allowed_file_categories: (value) => {
    if (!Array.isArray(value)) throw badRequest('Allowed file types must be a list.');
    const clean = [...new Set(value)].filter((item) => FILE_CATEGORIES.includes(item));
    if (clean.length !== value.length) throw badRequest('Unknown file type category.');
    return clean;
  },
  message_edit_window_minutes: (value) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 1440) throw badRequest('Edit window must be 0–1440 minutes.');
    return n;
  },
  max_group_members: (value) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 3 || n > 1000) throw badRequest('Group size limit must be 3–1000.');
    return n;
  },
  registration_open: (value) => {
    if (typeof value !== 'boolean') throw badRequest('Registration setting must be on or off.');
    return value;
  },
};

export function getSettings() {
  const merged = { ...DEFAULT_SETTINGS };
  for (const [key, value] of Object.entries(db.settings)) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    try { merged[key] = VALIDATORS[key](value); } catch (_error) { /* keep default */ }
  }
  return merged;
}

export function updateSettings(patch) {
  const changes = {};
  for (const [key, value] of Object.entries(patch || {})) {
    if (!VALIDATORS[key]) throw badRequest(`Unknown setting: ${key}`);
    changes[key] = VALIDATORS[key](value);
  }
  Object.assign(db.settings, changes);
  return { settings: getSettings(), changes };
}

// ---------------------------------------------------------------- notifications
export function serializeNotification(row) {
  const actor = row.actor_user_id ? findUser(row.actor_user_id) : null;
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    conversation_id: row.conversation_id || null,
    message_id: row.message_id || null,
    read_at: row.read_at,
    created_at: row.created_at,
    actor: actor ? { id: actor.id, display_name: actor.display_name, avatar_url: avatarUrl(actor) } : null,
  };
}

export function notify({
  userId, actorId = null, type, conversationId = null, messageId = null, title, body = null,
}) {
  if (actorId && Number(actorId) === Number(userId)) return null;
  const row = {
    id: nextId('notifications'),
    user_id: Number(userId),
    actor_user_id: actorId ? Number(actorId) : null,
    type,
    conversation_id: conversationId ? Number(conversationId) : null,
    message_id: messageId ? Number(messageId) : null,
    title: String(title).slice(0, 120),
    body: body ? String(body).slice(0, 255) : null,
    read_at: null,
    created_at: iso(),
  };
  db.notifications.push(row);
  const notification = serializeNotification(row);
  hub.toUser(userId, 'notification:new', notification);
  return notification;
}

// ---------------------------------------------------------------- conversations
export function getMembership(conversationId, userId) {
  const member = db.members.find((m) => m.conversation_id === Number(conversationId) && m.user_id === Number(userId) && !m.left_at);
  const conversation = findConversation(conversationId);
  if (!member || !conversation) return null;
  return { member_role: member.member_role, is_muted: member.is_muted, type: conversation.type, name: conversation.name };
}

export function requireMember(conversationId, userId) {
  const membership = getMembership(conversationId, userId);
  if (!membership) throw forbidden('You are not a member of this conversation.');
  return membership;
}

export function requireGroupManager(conversationId, userId) {
  const membership = requireMember(conversationId, userId);
  if (membership.type !== 'group') throw forbidden('This only applies to groups.');
  if (!['owner', 'admin'].includes(membership.member_role)) {
    throw forbidden('Only the group owner or an admin can do that.');
  }
  return membership;
}

export function activateMember(conversationId, userId) {
  const existing = db.members.find((m) => m.conversation_id === Number(conversationId) && m.user_id === Number(userId));
  if (existing) {
    Object.assign(existing, { left_at: null, member_role: 'member', joined_at: iso(), is_archived: false });
    return;
  }
  db.members.push({
    conversation_id: Number(conversationId), user_id: Number(userId), member_role: 'member',
    is_muted: false, is_pinned: false, is_archived: false, joined_at: iso(), left_at: null, last_read_at: null,
  });
}

export function deactivateMember(conversationId, userId) {
  const member = db.members.find((m) => m.conversation_id === Number(conversationId) && m.user_id === Number(userId));
  if (member) Object.assign(member, { left_at: iso(), member_role: 'member', is_pinned: false });
}

export const activeMemberIds = (conversationId) => hub.memberIds(conversationId);

export function isBlockedBetween(a, b) {
  return db.blocks.some((x) => (x.blocker_user_id === Number(a) && x.blocked_user_id === Number(b))
    || (x.blocker_user_id === Number(b) && x.blocked_user_id === Number(a)));
}

export function directPartnerId(conversationId, userId) {
  const pair = db.direct_pairs.find((p) => p.conversation_id === Number(conversationId));
  if (!pair) return null;
  return pair.user_low_id === Number(userId) ? pair.user_high_id : pair.user_low_id;
}

export function previewFor(message) {
  if (message.deleted_at) return 'Message deleted';
  switch (message.message_type) {
    case 'image': return message.body ? `📷 ${message.body}` : '📷 Photo';
    case 'audio': return '🎤 Voice message';
    case 'video': return message.body ? `🎬 ${message.body}` : '🎬 Video';
    case 'file': return message.body ? `📎 ${message.body}` : '📎 File';
    default: return message.body || '';
  }
}

function receiptStats(messageId) {
  const rows = db.receipts.filter((r) => r.message_id === messageId);
  return {
    receipt_total: rows.length,
    read_count: rows.filter((r) => r.status === 'read').length,
    delivered_count: rows.filter((r) => r.status !== 'sent').length,
  };
}

export function aggregateStatus(stats) {
  const total = Number(stats.receipt_total);
  if (!total) return 'sent';
  if (Number(stats.read_count) >= total) return 'read';
  if (Number(stats.delivered_count) >= total) return 'delivered';
  return 'sent';
}

function blockedRelations(userId) {
  const byMe = new Set();
  const me = new Set();
  for (const block of db.blocks) {
    if (block.blocker_user_id === userId) byMe.add(block.blocked_user_id);
    else if (block.blocked_user_id === userId) me.add(block.blocker_user_id);
  }
  return { byMe, me };
}

export function listConversations(userId, onlyConversationId = null) {
  const blocked = blockedRelations(userId);
  const rows = db.members
    .filter((m) => m.user_id === userId && !m.left_at && (!onlyConversationId || m.conversation_id === Number(onlyConversationId)))
    .map((mine) => ({ mine, c: findConversation(mine.conversation_id) }))
    .filter((row) => row.c);

  rows.sort((a, b) => (Number(b.mine.is_pinned) - Number(a.mine.is_pinned))
    || (new Date(b.c.last_message_at || b.c.created_at) - new Date(a.c.last_message_at || a.c.created_at)));

  return rows.slice(0, 300).map(({ mine, c }) => {
    const isDirect = c.type === 'direct';
    const partnerId = isDirect ? directPartnerId(c.id, userId) : null;
    const other = partnerId ? findUser(partnerId) : null;
    const convoMessages = db.messages.filter((m) => m.conversation_id === c.id);
    const last = convoMessages.length ? convoMessages[convoMessages.length - 1] : null;
    const lastSender = last ? findUser(last.sender_id) : null;
    const unread = db.receipts.filter((r) => r.user_id === userId && r.status !== 'read'
      && convoMessages.some((m) => m.id === r.message_id && !m.deleted_at)).length;

    return {
      id: c.id,
      type: c.type,
      title: isDirect ? other?.display_name : c.name,
      description: c.description,
      avatar_url: isDirect ? avatarUrl(other) : avatarUrl(c),
      created_at: c.created_at,
      created_by: c.created_by,
      last_message_at: c.last_message_at,
      last_message_preview: c.last_message_preview || '',
      last_message: last ? {
        id: last.id,
        sender_id: last.sender_id,
        sender_name: lastSender?.display_name,
        message_type: last.message_type,
        status: aggregateStatus(receiptStats(last.id)),
      } : null,
      pinned_message_id: c.pinned_message_id || null,
      join_policy: c.join_policy,
      allow_member_invites: Boolean(c.allow_member_invites),
      member_role: mine.member_role,
      member_count: hub.memberIds(c.id).length,
      unread_count: unread,
      is_muted: Boolean(mine.is_muted),
      is_pinned: Boolean(mine.is_pinned),
      is_archived: Boolean(mine.is_archived),
      other_user: isDirect && other ? {
        id: other.id,
        username: other.username,
        display_name: other.display_name,
        avatar_url: avatarUrl(other),
        bio: other.bio || '',
        last_seen_at: other.last_seen_at,
        online: hub.isOnline(other.id),
        account_status: other.account_status,
        blocked_by_me: blocked.byMe.has(other.id),
        blocked_me: blocked.me.has(other.id),
      } : null,
    };
  });
}

export function getConversationForUser(conversationId, userId) {
  const [conversation] = listConversations(userId, conversationId);
  if (!conversation) throw notFound('Conversation not found.');
  return conversation;
}

export function broadcastConversationRefresh(conversationId, extraUserIds = []) {
  const members = activeMemberIds(conversationId);
  hub.toUsers([...members, ...extraUserIds], 'conversation:refresh', { conversation_id: Number(conversationId) });
}

export function createDirectConversation(creatorId, targetId) {
  const low = Math.min(creatorId, targetId);
  const high = Math.max(creatorId, targetId);
  const existing = db.direct_pairs.find((p) => p.user_low_id === low && p.user_high_id === high);
  if (existing) return { id: existing.conversation_id, existing: true };
  const id = nextId('conversations');
  db.conversations.push({
    id, type: 'direct', name: null, description: null, avatar_data: null, created_by: creatorId, created_at: iso(),
    last_message_at: null, last_message_preview: null, pinned_message_id: null, join_policy: 'invite_only', allow_member_invites: false,
  });
  for (const userId of [creatorId, targetId]) activateMember(id, userId);
  db.direct_pairs.push({ user_low_id: low, user_high_id: high, conversation_id: id });
  return { id, existing: false };
}

// ---------------------------------------------------------------- attachments & messages
const MAX_BODY = 4000;
const MAX_ATTACHMENTS = 10;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMOJI_PATTERN = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️)+$/u;

function attachmentKind(mime) {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  return 'file';
}

export async function serializeAttachment(row) {
  return {
    id: row.id,
    original_filename: row.original_filename,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    kind: attachmentKind(row.mime_type),
    url: await loadFile(row.storage_key),
    created_at: row.created_at,
  };
}

function summarizeReactions(rows) {
  const byEmoji = new Map();
  for (const row of rows) {
    if (!byEmoji.has(row.emoji)) byEmoji.set(row.emoji, { emoji: row.emoji, count: 0, user_ids: [], names: [] });
    const entry = byEmoji.get(row.emoji);
    entry.count += 1;
    entry.user_ids.push(row.user_id);
    entry.names.push(findUser(row.user_id)?.display_name);
  }
  return [...byEmoji.values()];
}

export async function hydrate(rows) {
  return Promise.all(rows.map(async (row) => {
    const deleted = Boolean(row.deleted_at);
    const sender = findUser(row.sender_id);
    const reply = row.reply_to_message_id ? findMessage(row.reply_to_message_id) : null;
    const replySender = reply ? findUser(reply.sender_id) : null;
    const attachments = deleted ? [] : await Promise.all(
      db.attachments.filter((a) => a.message_id === row.id).map(serializeAttachment),
    );
    return {
      id: row.id,
      conversation_id: row.conversation_id,
      client_message_id: row.client_message_id,
      message_type: row.message_type,
      body: deleted ? null : row.body,
      sender: {
        id: row.sender_id, display_name: sender?.display_name, username: sender?.username, avatar_url: avatarUrl(sender),
      },
      reply_to: reply ? {
        id: reply.id,
        sender_id: reply.sender_id,
        sender_name: replySender?.display_name,
        preview: previewFor(reply).slice(0, 140),
        deleted: Boolean(reply.deleted_at),
      } : null,
      attachments,
      reactions: deleted ? [] : summarizeReactions(db.reactions.filter((r) => r.message_id === row.id)),
      status: aggregateStatus(receiptStats(row.id)),
      edited_at: row.edited_at,
      deleted_at: row.deleted_at,
      created_at: row.created_at,
    };
  }));
}

export async function getMessage(id) {
  const row = findMessage(id);
  if (!row) throw notFound('Message not found.');
  return (await hydrate([row]))[0];
}

export const getMessagesByIds = async (ids) => hydrate(ids.map(findMessage).filter(Boolean).sort((a, b) => a.id - b.id));

export async function listMessages(conversationId, { beforeId, afterId, limit = 40 } = {}) {
  const size = Math.min(Math.max(Number(limit) || 40, 1), 100);
  let rows = db.messages.filter((m) => m.conversation_id === Number(conversationId));
  let page;
  let hasMore;
  if (toId(afterId)) {
    rows = rows.filter((m) => m.id > toId(afterId)).sort((a, b) => a.id - b.id);
    hasMore = rows.length > size;
    page = rows.slice(0, size);
  } else {
    if (toId(beforeId)) rows = rows.filter((m) => m.id < toId(beforeId));
    rows = rows.sort((a, b) => b.id - a.id);
    hasMore = rows.length > size;
    page = rows.slice(0, size).reverse();
  }
  return { messages: await hydrate(page), has_more: hasMore };
}

export async function searchMessages(conversationId, query) {
  const q = String(query || '').trim().slice(0, 100);
  if (q.length < 2) return [];
  const rows = db.messages
    .filter((m) => m.conversation_id === Number(conversationId) && !m.deleted_at && m.message_type !== 'system' && containsCI(m.body, q))
    .sort((a, b) => b.id - a.id).slice(0, 50);
  return hydrate(rows);
}

function assertCanPost(conversationId, userId) {
  const membership = requireMember(conversationId, userId);
  if (membership.type === 'direct') {
    const partnerId = directPartnerId(conversationId, userId);
    if (partnerId && isBlockedBetween(userId, partnerId)) {
      throw forbidden('You can no longer send messages in this chat because a block is active.');
    }
  }
  return membership;
}

function messageTypeFor(attachmentRows) {
  if (!attachmentRows.length) return 'text';
  const kinds = new Set(attachmentRows.map((row) => attachmentKind(row.mime_type)));
  if (kinds.size === 1) return [...kinds][0];
  return 'file';
}

export async function createMessage({
  conversationId, sender, body, replyToId, attachmentIds = [], clientMessageId,
}) {
  const text = typeof body === 'string' ? body.trim() : '';
  const fileIds = [...new Set((Array.isArray(attachmentIds) ? attachmentIds : []).map(toId))];
  if (fileIds.some((id) => !id)) throw badRequest('Invalid attachment.');
  if (fileIds.length > MAX_ATTACHMENTS) throw badRequest(`You can attach up to ${MAX_ATTACHMENTS} files at once.`);
  if (!text && !fileIds.length) throw badRequest('Message cannot be empty.');
  if (text.length > MAX_BODY) throw badRequest(`Messages can be up to ${MAX_BODY.toLocaleString()} characters.`);
  const clientId = clientMessageId && UUID_PATTERN.test(clientMessageId) ? clientMessageId.toLowerCase() : null;

  const membership = assertCanPost(conversationId, sender.id);

  if (clientId) {
    const existing = db.messages.find((m) => m.conversation_id === Number(conversationId) && m.sender_id === sender.id && m.client_message_id === clientId);
    if (existing) return { message: await getMessage(existing.id), duplicate: true };
  }

  const replyId = toId(replyToId);
  if (replyId && !db.messages.some((m) => m.id === replyId && m.conversation_id === Number(conversationId))) {
    throw badRequest('The message you replied to is not in this conversation.');
  }

  const attachmentRows = fileIds.length
    ? db.attachments.filter((a) => fileIds.includes(a.id) && a.uploaded_by === sender.id && !a.message_id)
    : [];
  if (attachmentRows.length !== fileIds.length) throw badRequest('One or more attachments are unavailable. Upload them again.');

  const type = messageTypeFor(attachmentRows);
  const row = {
    id: nextId('messages'),
    conversation_id: Number(conversationId),
    sender_id: sender.id,
    client_message_id: clientId,
    message_type: type,
    body: text || null,
    reply_to_message_id: replyId,
    edited_at: null,
    deleted_at: null,
    created_at: iso(),
  };
  db.messages.push(row);
  for (const attachment of attachmentRows) attachment.message_id = row.id;

  const conversation = findConversation(conversationId);
  conversation.last_message_at = row.created_at;
  conversation.last_message_preview = previewFor({ message_type: type, body: text }).replace(/\s+/g, ' ').slice(0, 255);
  for (const userId of activeMemberIds(conversationId)) {
    if (userId !== sender.id) {
      db.receipts.push({ message_id: row.id, user_id: userId, status: 'sent', delivered_at: null, read_at: null });
    }
  }

  const message = await getMessage(row.id);
  hub.toConversation(conversationId, 'message:new', message);
  if (membership.type === 'group' && text) notifyMentions(conversationId, membership.name, sender, text, row.id);
  for (const hook of afterMessage) { try { hook(message, sender); } catch (_error) { /* bots are best-effort */ } }
  return { message, duplicate: false };
}

function notifyMentions(conversationId, groupName, sender, text, messageId) {
  const usernames = [...new Set([...text.matchAll(/@([A-Za-z0-9_.-]{3,30})/g)].map((match) => match[1]))].slice(0, 10);
  if (!usernames.length) return;
  for (const userId of activeMemberIds(conversationId)) {
    const user = findUser(userId);
    if (user && user.id !== sender.id && usernames.includes(user.username)) {
      notify({
        userId: user.id, actorId: sender.id, type: 'mention', conversationId, messageId,
        title: `${sender.display_name} mentioned you in ${groupName}`, body: text.slice(0, 200),
      });
    }
  }
}

// Group events ("Hodan added Yusuf") are stored as system messages.
export function insertSystemMessage(conversationId, actorId, text) {
  const row = {
    id: nextId('messages'),
    conversation_id: Number(conversationId),
    sender_id: Number(actorId),
    client_message_id: null,
    message_type: 'system',
    body: text,
    reply_to_message_id: null,
    edited_at: null,
    deleted_at: null,
    created_at: iso(),
  };
  db.messages.push(row);
  const conversation = findConversation(conversationId);
  conversation.last_message_at = row.created_at;
  conversation.last_message_preview = text.slice(0, 255);
  return row.id;
}

export async function emitMessage(messageId) {
  const message = await getMessage(messageId);
  hub.toConversation(message.conversation_id, 'message:new', message);
  return message;
}

function loadOwnedMessage(messageId, userId) {
  const row = findMessage(messageId);
  if (!row) throw notFound('Message not found.');
  requireMember(row.conversation_id, userId);
  return row;
}

function refreshPreviewIfLatest(conversationId, messageId) {
  const convoMessages = db.messages.filter((m) => m.conversation_id === Number(conversationId));
  const latest = convoMessages[convoMessages.length - 1];
  if (latest && latest.id === Number(messageId)) {
    findConversation(conversationId).last_message_preview = previewFor(latest).slice(0, 255);
  }
}

export async function editMessage(messageId, userId, body) {
  const text = typeof body === 'string' ? body.trim() : '';
  if (!text) throw badRequest('Message cannot be empty.');
  if (text.length > MAX_BODY) throw badRequest(`Messages can be up to ${MAX_BODY.toLocaleString()} characters.`);
  const row = loadOwnedMessage(messageId, userId);
  if (row.sender_id !== Number(userId)) throw forbidden('You can only edit your own messages.');
  if (row.deleted_at || row.message_type === 'system') throw badRequest('This message cannot be edited.');
  if (row.message_type === 'audio') throw badRequest('Voice messages cannot be edited.');
  const windowMinutes = getSettings().message_edit_window_minutes;
  const ageMinutes = (Date.now() - new Date(row.created_at).getTime()) / 60000;
  if (windowMinutes === 0 || ageMinutes > windowMinutes) {
    throw forbidden(windowMinutes === 0 ? 'Editing messages is turned off.' : `Messages can only be edited within ${windowMinutes} minutes.`);
  }
  row.body = text;
  row.edited_at = iso();
  refreshPreviewIfLatest(row.conversation_id, messageId);
  const message = await getMessage(messageId);
  hub.toConversation(row.conversation_id, 'message:updated', message);
  return message;
}

export async function deleteMessage(messageId, userId, { moderator = false } = {}) {
  const row = findMessage(messageId);
  if (!row) throw notFound('Message not found.');
  if (!moderator) {
    requireMember(row.conversation_id, userId);
    if (row.sender_id !== Number(userId)) throw forbidden('You can only delete your own messages.');
  }
  if (row.deleted_at) return getMessage(messageId);

  const files = db.attachments.filter((a) => a.message_id === row.id);
  row.body = null;
  row.deleted_at = iso();
  db.reactions = db.reactions.filter((r) => r.message_id !== row.id);
  db.attachments = db.attachments.filter((a) => a.message_id !== row.id);
  const conversation = findConversation(row.conversation_id);
  if (conversation.pinned_message_id === row.id) conversation.pinned_message_id = null;
  await Promise.all(files.map((file) => removeFile(file.storage_key)));
  refreshPreviewIfLatest(row.conversation_id, messageId);
  const message = await getMessage(messageId);
  hub.toConversation(row.conversation_id, 'message:updated', message);
  hub.toConversation(row.conversation_id, 'conversation:pinned', { conversation_id: row.conversation_id, message: null, only_if_id: row.id });
  return message;
}

export function setReaction(messageId, user, emoji, add) {
  const value = String(emoji || '');
  if (!value || value.length > 16 || !EMOJI_PATTERN.test(value)) throw badRequest('Choose a valid emoji.');
  const row = loadOwnedMessage(messageId, user.id);
  if (row.deleted_at || row.message_type === 'system') throw badRequest('You cannot react to this message.');
  if (add) {
    const mine = db.reactions.filter((r) => r.message_id === row.id && r.user_id === user.id);
    if (mine.length >= 6) throw badRequest('You can add up to 6 reactions to a message.');
    if (!mine.some((r) => r.emoji === value)) {
      db.reactions.push({ message_id: row.id, user_id: user.id, emoji: value, created_at: iso() });
      if (row.sender_id !== user.id) {
        notify({
          userId: row.sender_id, actorId: user.id, type: 'message_reaction', conversationId: row.conversation_id, messageId: row.id,
          title: `${user.display_name} reacted ${value} to your message`, body: row.body ? row.body.slice(0, 200) : null,
        });
      }
    }
  } else {
    db.reactions = db.reactions.filter((r) => !(r.message_id === row.id && r.user_id === user.id && r.emoji === value));
  }
  const payload = {
    message_id: row.id,
    conversation_id: row.conversation_id,
    reactions: summarizeReactions(db.reactions.filter((r) => r.message_id === row.id)),
  };
  hub.toConversation(row.conversation_id, 'message:reactions', payload);
  return payload;
}

function emitStatuses(messageIds) {
  if (!messageIds.length) return;
  const byConversation = new Map();
  for (const id of messageIds) {
    const row = findMessage(id);
    if (!row) continue;
    if (!byConversation.has(row.conversation_id)) byConversation.set(row.conversation_id, []);
    byConversation.get(row.conversation_id).push({ id: row.id, status: aggregateStatus(receiptStats(row.id)) });
  }
  for (const [conversationId, statuses] of byConversation) {
    hub.toConversation(conversationId, 'message:status', { conversation_id: conversationId, statuses });
  }
}

export function markRead(conversationId, userId) {
  requireMember(conversationId, userId);
  const ids = new Set(db.messages.filter((m) => m.conversation_id === Number(conversationId)).map((m) => m.id));
  const pending = db.receipts.filter((r) => r.user_id === Number(userId) && r.status !== 'read' && ids.has(r.message_id));
  const now = iso();
  for (const receipt of pending) {
    receipt.status = 'read';
    receipt.read_at = now;
    receipt.delivered_at = receipt.delivered_at || now;
  }
  const member = db.members.find((m) => m.conversation_id === Number(conversationId) && m.user_id === Number(userId));
  if (member) member.last_read_at = now;
  hub.toUser(userId, 'conversation:read', { conversation_id: Number(conversationId) });
  emitStatuses(pending.map((r) => r.message_id));
}

export function markDelivered(userId, messageIds = null) {
  const wanted = messageIds ? new Set(messageIds.map(toId).filter(Boolean)) : null;
  if (wanted && !wanted.size) return;
  const pending = db.receipts.filter((r) => r.user_id === Number(userId) && r.status === 'sent' && (!wanted || wanted.has(r.message_id)));
  if (!pending.length) return;
  const now = iso();
  for (const receipt of pending) {
    receipt.status = 'delivered';
    receipt.delivered_at = now;
  }
  emitStatuses(pending.map((r) => r.message_id));
}

export async function setPinnedMessage(conversationId, userId, messageId) {
  const membership = requireMember(conversationId, userId);
  if (membership.type === 'group' && !['owner', 'admin'].includes(membership.member_role)) {
    throw forbidden('Only the group owner or an admin can pin messages.');
  }
  let message = null;
  if (messageId) {
    const row = db.messages.find((m) => m.id === Number(messageId) && m.conversation_id === Number(conversationId) && !m.deleted_at && m.message_type !== 'system');
    if (!row) throw badRequest('That message cannot be pinned.');
    message = await getMessage(messageId);
  }
  findConversation(conversationId).pinned_message_id = message ? message.id : null;
  hub.toConversation(conversationId, 'conversation:pinned', { conversation_id: Number(conversationId), message });
  return message;
}

export { HttpError };
