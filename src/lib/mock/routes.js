// The REST API, answered inside the browser. Paths, bodies and replies match the original server.

import { db, nextId, saveFile, removeFile } from './store.js';
import * as hub from './hub.js';
import * as svc from './services.js';
import { welcomeNewUser } from './seed.js';
import {
  HttpError, badRequest, forbidden, notFound, requireId, toId, iso, randomHex, hashPassword, describeDevice,
  USERNAME_PATTERN, EMAIL_PATTERN, PHONE_PATTERN, USERNAME_RULE, PHONE_RULE, passwordProblem, containsCI,
} from './util.js';

const {
  findUser, publicSelf, publicUser, avatarUrl, notify,
} = svc;

// ---------------------------------------------------------------- sessions
const TOKEN_KEY = 'chattime:token';
const SHORT_MS = 24 * 3600 * 1000;
const LONG_MS = 30 * 24 * 3600 * 1000;

export function getToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
  } catch (_error) { return null; }
}
function setToken(token, remember) {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  } catch (_error) { /* storage blocked: the session lasts until reload */ }
}
function clearToken() {
  try { sessionStorage.removeItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY); } catch (_error) { /* ignore */ }
}

export function resolveSession(token) {
  if (!token) return null;
  const session = db.sessions.find((s) => s.token === token && !s.revoked_at && new Date(s.expires_at) > new Date());
  if (!session) return null;
  const user = findUser(session.user_id);
  if (!user || user.account_status !== 'active') return null;
  return { session, user };
}

function startSession(userId, remember) {
  const token = randomHex(24);
  const session = {
    id: nextId('sessions'), user_id: userId, token, device_name: describeDevice(navigator.userAgent),
    ip_address: 'this device', created_at: iso(), last_active_at: iso(), expires_at: iso(remember ? LONG_MS : SHORT_MS), revoked_at: null,
  };
  db.sessions.push(session);
  setToken(token, remember);
  return session;
}

function revokeSessions(userId, exceptId = null) {
  let count = 0;
  for (const s of db.sessions) {
    if (s.user_id === userId && !s.revoked_at && s.id !== exceptId) { s.revoked_at = iso(); count += 1; }
  }
  return count;
}

// ---------------------------------------------------------------- helpers
const str = (value) => String(value ?? '');
const bool = (value) => Boolean(value);

function ensurePrefs(userId) {
  let row = db.notif_prefs.find((p) => p.user_id === userId);
  if (!row) {
    row = { user_id: userId, desktop_enabled: true, sound_enabled: true, email_enabled: false };
    db.notif_prefs.push(row);
  }
  return row;
}
const prefsOut = (row) => ({ desktop_enabled: row.desktop_enabled, sound_enabled: row.sound_enabled, email_enabled: row.email_enabled });

function requireStrongPassword(password) {
  const problem = passwordProblem(password);
  if (problem) throw badRequest(problem);
}

function listNames(users) {
  const names = users.map((user) => user.display_name);
  if (names.length <= 3) return names.join(', ').replace(/, ([^,]*)$/, ' and $1');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
}

const readAsDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(badRequest('That file could not be read.'));
  reader.readAsDataURL(file);
});

// ---- file type rules (allow-list by MIME type and extension) ----
const EXT_TYPES = {
  jpg: ['image/jpeg', 'image'], jpeg: ['image/jpeg', 'image'], png: ['image/png', 'image'], gif: ['image/gif', 'image'], webp: ['image/webp', 'image'],
  pdf: ['application/pdf', 'document'], txt: ['text/plain', 'document'], csv: ['text/csv', 'document'], md: ['text/markdown', 'document'],
  doc: ['application/msword', 'document'], docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'document'],
  xls: ['application/vnd.ms-excel', 'document'], xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'document'],
  ppt: ['application/vnd.ms-powerpoint', 'document'], pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'document'],
  zip: ['application/zip', 'document'],
  mp3: ['audio/mpeg', 'audio'], wav: ['audio/wav', 'audio'], ogg: ['audio/ogg', 'audio'], m4a: ['audio/mp4', 'audio'], weba: ['audio/webm', 'audio'],
  mp4: ['video/mp4', 'video'], webm: ['video/webm', 'video'], mov: ['video/quicktime', 'video'],
};

function detectFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const declared = (file.type || '').split(';')[0].toLowerCase();
  const byExt = EXT_TYPES[ext];
  if (/^image\/(jpeg|png|gif|webp)$/.test(declared)) return { mime: declared, category: 'image' };
  if (/^audio\//.test(declared)) return { mime: declared, category: 'audio' };
  if (/^video\/(mp4|webm|quicktime)$/.test(declared)) return { mime: declared, category: 'video' };
  if (byExt) return { mime: byExt[0], category: byExt[1] };
  throw badRequest('This file type is not allowed.');
}

// Shrinks a profile/group photo to a small square so it can live inside the saved data.
function resizeImage(file, size = 256) {
  return new Promise((resolve, reject) => {
    const { category } = detectFile(file);
    if (category !== 'image') return reject(badRequest('Photos must be JPG, PNG, GIF or WebP images.'));
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const side = Math.min(image.width, image.height);
      const canvas = document.createElement('canvas');
      canvas.width = size; canvas.height = size;
      canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(badRequest('That image could not be read.')); };
    image.src = url;
  });
}

// ---------------------------------------------------------------- audit
function audit(ctx, action, targetType, targetId, details = null) {
  db.audit.push({
    id: nextId('audit'), admin_user_id: ctx.user.id, action, target_type: targetType, target_id: targetId, details, ip_address: 'this device', created_at: iso(),
  });
}

// ---------------------------------------------------------------- route table
const routes = [];
const add = (method, path, options, handler) => {
  const names = [];
  const pattern = new RegExp(`^${path.replace(/:([A-Za-z]+)/g, (_m, name) => { names.push(name); return '([^/]+)'; })}$`);
  routes.push({ method, pattern, names, options, handler });
};
const open = { auth: false };
const user = { auth: true };
const admin = { auth: true, admin: true };

// ---- auth ----
add('POST', '/auth/register', open, async ({ body }) => {
  if (!svc.getSettings().registration_open) throw new HttpError(403, 'New registrations are currently closed.');
  const username = str(body.username).trim();
  const email = str(body.email).trim().toLowerCase();
  const displayName = str(body.display_name).trim();
  const phone = str(body.phone).trim();
  const password = str(body.password);
  if (displayName.length < 2 || displayName.length > 80) throw badRequest('Full name must be 2–80 characters.');
  if (!USERNAME_PATTERN.test(username)) throw badRequest(USERNAME_RULE);
  if (!EMAIL_PATTERN.test(email) || email.length > 255) throw badRequest('Enter a valid email address.');
  if (phone && !PHONE_PATTERN.test(phone)) throw badRequest(PHONE_RULE);
  requireStrongPassword(password);
  if (body.accept_terms !== true) throw badRequest('Please agree to the Terms and Privacy Policy.');
  if (db.users.some((u) => u.email === email)) throw new HttpError(409, 'That email is already registered.');
  if (db.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) throw new HttpError(409, 'That username is already registered.');

  const salt = randomHex(8);
  const row = {
    id: nextId('users'), username, email, password_hash: hashPassword(password, salt), salt, display_name: displayName,
    phone: phone || null, bio: null, avatar_data: null, role: 'user', account_status: 'active', created_at: iso(), last_seen_at: null, is_bot: false,
  };
  db.users.push(row);
  ensurePrefs(row.id);
  welcomeNewUser(row);
  startSession(row.id, false);
  return { status: 201, data: { user: publicSelf(row) } };
});

add('POST', '/auth/login', open, async ({ body }) => {
  const login = str(body.login).trim();
  const password = str(body.password);
  if (!login || !password) throw badRequest('Enter your email or username and your password.');
  const found = db.users.find((u) => u.username === login || u.email === login.toLowerCase());
  if (!found || found.is_bot || found.password_hash !== hashPassword(password, found.salt)) throw new HttpError(401, 'Incorrect email/username or password.');
  if (found.account_status !== 'active') {
    throw new HttpError(403, found.account_status === 'suspended' ? 'This account has been suspended. Contact support for help.' : 'This account is not active.');
  }
  startSession(found.id, body.remember === true);
  return { user: publicSelf(found) };
});

add('GET', '/auth/me', user, ({ user: me }) => ({ user: publicSelf(me) }));

add('POST', '/auth/logout', open, ({ session }) => {
  if (session) session.revoked_at = iso();
  clearToken();
  return { message: 'Signed out.' };
});

add('POST', '/auth/forgot-password', open, ({ body }) => {
  const email = str(body.email).trim().toLowerCase();
  const reply = { message: 'If that email is registered, a reset link is on its way.' };
  if (!EMAIL_PATTERN.test(email)) return reply;
  const found = db.users.find((u) => u.email === email && u.account_status === 'active' && !u.is_bot);
  if (found) {
    const token = randomHex(32);
    db.reset_tokens.push({ id: nextId('reset_tokens'), user_id: found.id, token, expires_at: iso(30 * 60000), used_at: null });
    // No email can be sent from a static site, so the link is handed straight back for the demo.
    reply.demo_reset_link = `${location.origin}${location.pathname}#/reset-password?token=${token}`;
  }
  return reply;
});

add('POST', '/auth/reset-password', open, ({ body }) => {
  const token = str(body.token);
  const password = str(body.password);
  if (!/^[a-f0-9]{64}$/.test(token)) throw badRequest('This reset link is invalid or has expired.');
  requireStrongPassword(password);
  const row = db.reset_tokens.find((t) => t.token === token && !t.used_at && new Date(t.expires_at) > new Date());
  if (!row) throw badRequest('This reset link is invalid or has expired.');
  const target = findUser(row.user_id);
  target.salt = randomHex(8);
  target.password_hash = hashPassword(password, target.salt);
  for (const t of db.reset_tokens) if (t.user_id === row.user_id && !t.used_at) t.used_at = iso();
  revokeSessions(row.user_id);
  hub.disconnectUser(row.user_id);
  return { message: 'Password updated. You can now log in.' };
});

add('POST', '/auth/change-password', user, ({ user: me, session, body }) => {
  if (me.password_hash !== hashPassword(str(body.current_password), me.salt)) throw badRequest('Your current password is incorrect.');
  const next = str(body.new_password);
  requireStrongPassword(next);
  me.salt = randomHex(8);
  me.password_hash = hashPassword(next, me.salt);
  revokeSessions(me.id, session.id);
  hub.disconnectUser(me.id);
  return { message: 'Password changed. Other devices have been signed out.' };
});

// ---- settings ----
add('GET', '/settings', user, () => {
  const { max_upload_mb, allowed_file_categories, message_edit_window_minutes, max_group_members } = svc.getSettings();
  return { settings: { max_upload_mb, allowed_file_categories, message_edit_window_minutes, max_group_members } };
});

// ---- users ----
function respondWithProfile(me) {
  hub.toEveryone('user:updated', publicUser(me));
  return { user: publicSelf(me) };
}

add('GET', '/users', user, ({ user: me, query }) => {
  const q = str(query.q).trim().slice(0, 60);
  if (q.length < 2) return { users: [] };
  const blockedMe = new Set(db.blocks.filter((b) => b.blocked_user_id === me.id).map((b) => b.blocker_user_id));
  const matches = db.users
    .filter((u) => u.account_status === 'active' && u.id !== me.id && !blockedMe.has(u.id)
      && (containsCI(u.username, q) || containsCI(u.display_name, q) || u.email === q.toLowerCase()))
    .sort((a, b) => (Number(b.username === q) - Number(a.username === q)) || a.display_name.localeCompare(b.display_name))
    .slice(0, 30);
  return {
    users: matches.map((u) => ({
      ...publicUser(u),
      is_contact: db.contacts.some((c) => c.owner_user_id === me.id && c.contact_user_id === u.id),
      blocked_by_me: db.blocks.some((b) => b.blocker_user_id === me.id && b.blocked_user_id === u.id),
    })),
  };
});

add('PATCH', '/users/me', user, ({ user: me, body }) => {
  const updates = {};
  if ('display_name' in body) {
    const value = str(body.display_name).trim();
    if (value.length < 2 || value.length > 80) throw badRequest('Full name must be 2–80 characters.');
    updates.display_name = value;
  }
  if ('username' in body) {
    const value = str(body.username).trim();
    if (!USERNAME_PATTERN.test(value)) throw badRequest(USERNAME_RULE);
    if (db.users.some((u) => u.id !== me.id && u.username.toLowerCase() === value.toLowerCase())) throw new HttpError(409, 'That username is already taken.');
    updates.username = value;
  }
  if ('bio' in body) {
    const value = str(body.bio).trim();
    if (value.length > 300) throw badRequest('About can be up to 300 characters.');
    updates.bio = value || null;
  }
  if ('phone' in body) {
    const value = str(body.phone).trim();
    if (value && !PHONE_PATTERN.test(value)) throw badRequest(PHONE_RULE);
    updates.phone = value || null;
  }
  if (!Object.keys(updates).length) throw badRequest('Nothing to update.');
  Object.assign(me, updates);
  return respondWithProfile(me);
});

add('POST', '/users/me/avatar', user, async ({ user: me, body }) => {
  if (!body.file) throw badRequest('Choose a photo.');
  me.avatar_data = await resizeImage(body.file);
  return respondWithProfile(me);
});

add('DELETE', '/users/me/avatar', user, ({ user: me }) => {
  me.avatar_data = null;
  return respondWithProfile(me);
});

add('GET', '/users/me/sessions', user, ({ user: me, session }) => ({
  sessions: db.sessions
    .filter((s) => s.user_id === me.id && !s.revoked_at && new Date(s.expires_at) > new Date())
    .sort((a, b) => new Date(b.last_active_at || b.created_at) - new Date(a.last_active_at || a.created_at))
    .map((s) => ({
      id: s.id, device_name: s.device_name, ip_address: s.ip_address, created_at: s.created_at,
      last_active_at: s.last_active_at, expires_at: s.expires_at, current: s.id === session.id,
    })),
}));

add('DELETE', '/users/me/sessions/:id', user, ({ user: me, session, params }) => {
  const id = requireId(params.id, 'session');
  if (id === session.id) throw badRequest('Use “Log out” to end the session you are using.');
  const target = db.sessions.find((s) => s.id === id && s.user_id === me.id && !s.revoked_at);
  if (!target) throw notFound('Session not found.');
  target.revoked_at = iso();
  hub.disconnectUser(me.id);
  return { message: 'Session ended.' };
});

add('GET', '/users/me/notification-preferences', user, ({ user: me }) => ({ preferences: prefsOut(ensurePrefs(me.id)) }));

add('PATCH', '/users/me/notification-preferences', user, ({ user: me, body }) => {
  const row = ensurePrefs(me.id);
  let changed = false;
  for (const key of ['desktop_enabled', 'sound_enabled', 'email_enabled']) {
    if (key in body) {
      if (typeof body[key] !== 'boolean') throw badRequest('Preferences must be on or off.');
      row[key] = body[key];
      changed = true;
    }
  }
  if (!changed) throw badRequest('Nothing to update.');
  return { preferences: prefsOut(row) };
});

add('GET', '/users/:id', user, ({ user: me, params }) => {
  const id = requireId(params.id, 'user');
  const target = findUser(id);
  if (!target || target.account_status === 'deleted') throw notFound('User not found.');
  const contact = db.contacts.find((c) => c.owner_user_id === me.id && c.contact_user_id === id);
  const mine = new Set(db.members.filter((m) => m.user_id === me.id && !m.left_at).map((m) => m.conversation_id));
  const shared = db.members.filter((m) => m.user_id === id && !m.left_at && mine.has(m.conversation_id)
    && db.conversations.find((c) => c.id === m.conversation_id)?.type === 'group').length;
  return {
    user: {
      ...publicUser(target),
      is_contact: Boolean(contact),
      is_favorite: bool(contact?.is_favorite),
      nickname: contact?.nickname || '',
      blocked_by_me: db.blocks.some((b) => b.blocker_user_id === me.id && b.blocked_user_id === id),
      blocked_me: db.blocks.some((b) => b.blocker_user_id === id && b.blocked_user_id === me.id),
      shared_groups: shared,
      created_at: target.created_at,
    },
  };
});

// ---- contacts & blocks ----
function otherActiveUser(me, rawId) {
  const id = requireId(rawId, 'user');
  if (id === me.id) throw badRequest('You cannot do that to your own account.');
  const target = findUser(id);
  if (!target || target.account_status === 'deleted') throw notFound('User not found.');
  return id;
}

add('GET', '/contacts', user, ({ user: me }) => ({
  contacts: db.contacts
    .filter((c) => c.owner_user_id === me.id && findUser(c.contact_user_id)?.account_status === 'active')
    .map((c) => ({ ...publicUser(findUser(c.contact_user_id)), nickname: c.nickname || '', is_favorite: bool(c.is_favorite), added_at: c.created_at }))
    .sort((a, b) => (Number(b.is_favorite) - Number(a.is_favorite)) || (a.nickname || a.display_name).localeCompare(b.nickname || b.display_name)),
}));

add('POST', '/contacts/:userId', user, ({ user: me, params }) => {
  const id = otherActiveUser(me, params.userId);
  if (!db.contacts.some((c) => c.owner_user_id === me.id && c.contact_user_id === id)) {
    db.contacts.push({ owner_user_id: me.id, contact_user_id: id, nickname: null, is_favorite: false, created_at: iso() });
  }
  return { status: 201, data: { message: 'Contact added.' } };
});

add('PATCH', '/contacts/:userId', user, ({ user: me, params, body }) => {
  const id = requireId(params.userId, 'user');
  const row = db.contacts.find((c) => c.owner_user_id === me.id && c.contact_user_id === id);
  const updates = {};
  if ('nickname' in body) {
    const nickname = str(body.nickname).trim();
    if (nickname.length > 80) throw badRequest('Nickname can be up to 80 characters.');
    updates.nickname = nickname || null;
  }
  if ('is_favorite' in body) updates.is_favorite = Boolean(body.is_favorite);
  if (!Object.keys(updates).length) throw badRequest('Nothing to update.');
  if (!row) throw notFound('Contact not found.');
  Object.assign(row, updates);
  return { message: 'Contact updated.' };
});

add('DELETE', '/contacts/:userId', user, ({ user: me, params }) => {
  const id = requireId(params.userId, 'user');
  db.contacts = db.contacts.filter((c) => !(c.owner_user_id === me.id && c.contact_user_id === id));
  return { message: 'Contact removed.' };
});

add('GET', '/blocks', user, ({ user: me }) => ({
  blocked: db.blocks.filter((b) => b.blocker_user_id === me.id)
    .map((b) => ({ ...publicUser(findUser(b.blocked_user_id)), blocked_at: b.created_at }))
    .reverse(),
}));

function refreshDirectChat(userId, otherId) {
  const low = Math.min(userId, otherId);
  const high = Math.max(userId, otherId);
  const pair = db.direct_pairs.find((p) => p.user_low_id === low && p.user_high_id === high);
  if (pair) hub.toUsers([userId, otherId], 'conversation:refresh', { conversation_id: pair.conversation_id });
}

add('POST', '/blocks/:userId', user, ({ user: me, params }) => {
  const id = otherActiveUser(me, params.userId);
  if (!db.blocks.some((b) => b.blocker_user_id === me.id && b.blocked_user_id === id)) {
    db.blocks.push({ blocker_user_id: me.id, blocked_user_id: id, created_at: iso() });
  }
  refreshDirectChat(me.id, id);
  return { status: 201, data: { message: 'User blocked.' } };
});

add('DELETE', '/blocks/:userId', user, ({ user: me, params }) => {
  const id = requireId(params.userId, 'user');
  db.blocks = db.blocks.filter((b) => !(b.blocker_user_id === me.id && b.blocked_user_id === id));
  refreshDirectChat(me.id, id);
  return { message: 'User unblocked.' };
});

// ---- conversations ----
const cid = (params) => requireId(params.id, 'conversation');
const conversationRow = (id) => db.conversations.find((c) => c.id === id);

add('GET', '/conversations', user, ({ user: me }) => ({ conversations: svc.listConversations(me.id) }));

add('POST', '/conversations/direct', user, ({ user: me, body }) => {
  const targetId = requireId(body.user_id, 'user');
  if (targetId === me.id) throw badRequest('Choose someone else to chat with.');
  const target = findUser(targetId);
  if (!target || target.account_status !== 'active') throw notFound('That user is not available.');
  const low = Math.min(me.id, targetId);
  const high = Math.max(me.id, targetId);
  const pair = db.direct_pairs.find((p) => p.user_low_id === low && p.user_high_id === high);
  if (pair) {
    const member = db.members.find((m) => m.conversation_id === pair.conversation_id && m.user_id === me.id);
    if (member) member.is_archived = false;
    return { conversation: svc.getConversationForUser(pair.conversation_id, me.id), existing: true };
  }
  if (svc.isBlockedBetween(me.id, targetId)) throw forbidden('You cannot start a chat with this person.');
  const { id } = svc.createDirectConversation(me.id, targetId);
  hub.toUsers([me.id, targetId], 'conversation:refresh', { conversation_id: id });
  return { status: 201, data: { conversation: svc.getConversationForUser(id, me.id), existing: false } };
});

function validateNewMembers(userIds, adderId, limitConversationId = null) {
  const ids = [...new Set(userIds.map(toId))];
  if (ids.some((id) => !id)) throw badRequest('One or more selected people are invalid.');
  if (!ids.length) return [];
  const valid = ids.map(findUser).filter((u) => u && u.account_status === 'active');
  if (valid.length !== ids.length) throw badRequest('One or more selected people are unavailable.');
  if (ids.some((id) => svc.isBlockedBetween(adderId, id))) throw forbidden('You cannot add someone you have blocked or who has blocked you.');
  const limit = svc.getSettings().max_group_members;
  const current = limitConversationId ? hub.memberIds(limitConversationId).length : 1;
  if (current + ids.length > limit) throw badRequest(`Groups can have up to ${limit} members.`);
  return valid;
}

add('POST', '/conversations/groups', user, async ({ user: me, body }) => {
  const name = str(body.name).trim();
  const description = str(body.description).trim();
  if (name.length < 2 || name.length > 100) throw badRequest('Group name must be 2–100 characters.');
  if (description.length > 500) throw badRequest('Description can be up to 500 characters.');
  const requested = (Array.isArray(body.member_ids) ? body.member_ids : []).filter((id) => Number(id) !== me.id);
  const members = validateNewMembers(requested, me.id);

  const id = nextId('conversations');
  db.conversations.push({
    id, type: 'group', name, description: description || null, avatar_data: null, created_by: me.id, created_at: iso(),
    last_message_at: null, last_message_preview: null, pinned_message_id: null, join_policy: 'invite_only', allow_member_invites: false,
  });
  svc.activateMember(id, me.id);
  db.members.find((m) => m.conversation_id === id && m.user_id === me.id).member_role = 'owner';
  for (const member of members) svc.activateMember(id, member.id);
  const systemIds = [svc.insertSystemMessage(id, me.id, `${me.display_name} created the group “${name}”`)];
  if (members.length) systemIds.push(svc.insertSystemMessage(id, me.id, `${me.display_name} added ${listNames(members)}`));
  for (const member of members) {
    notify({ userId: member.id, actorId: me.id, type: 'member_added', conversationId: id, title: `${me.display_name} added you to ${name}` });
  }
  for (const systemId of systemIds) await svc.emitMessage(systemId);
  svc.broadcastConversationRefresh(id);
  return { status: 201, data: { conversation: svc.getConversationForUser(id, me.id) } };
});

add('GET', '/conversations/:id', user, async ({ user: me, params }) => {
  const conversation = svc.getConversationForUser(cid(params), me.id);
  const pinned = conversation.pinned_message_id ? await svc.getMessagesByIds([conversation.pinned_message_id]) : [];
  return { conversation: { ...conversation, pinned_message: pinned[0] || null } };
});

add('PATCH', '/conversations/:id', user, async ({ user: me, params, body }) => {
  const id = cid(params);
  svc.requireGroupManager(id, me.id);
  const updates = {};
  const notes = [];
  if ('name' in body) {
    const name = str(body.name).trim();
    if (name.length < 2 || name.length > 100) throw badRequest('Group name must be 2–100 characters.');
    updates.name = name;
    notes.push(`${me.display_name} renamed the group to “${name}”`);
  }
  if ('description' in body) {
    const description = str(body.description).trim();
    if (description.length > 500) throw badRequest('Description can be up to 500 characters.');
    updates.description = description || null;
    notes.push(`${me.display_name} updated the group description`);
  }
  if ('allow_member_invites' in body) updates.allow_member_invites = Boolean(body.allow_member_invites);
  if ('join_policy' in body) {
    if (!['invite_only', 'link'].includes(body.join_policy)) throw badRequest('Invalid join policy.');
    updates.join_policy = body.join_policy;
  }
  if (!Object.keys(updates).length) throw badRequest('Nothing to update.');
  Object.assign(conversationRow(id), updates);
  const ids = notes.map((note) => svc.insertSystemMessage(id, me.id, note));
  for (const systemId of ids) await svc.emitMessage(systemId);
  svc.broadcastConversationRefresh(id);
  return { conversation: svc.getConversationForUser(id, me.id) };
});

add('POST', '/conversations/:id/avatar', user, async ({ user: me, params, body }) => {
  const id = cid(params);
  svc.requireGroupManager(id, me.id);
  if (!body.file) throw badRequest('Choose a photo.');
  const dataUrl = await resizeImage(body.file);
  conversationRow(id).avatar_data = dataUrl;
  svc.broadcastConversationRefresh(id);
  return { avatar_url: dataUrl };
});

add('PATCH', '/conversations/:id/preferences', user, ({ user: me, params, body }) => {
  const id = cid(params);
  svc.requireMember(id, me.id);
  const member = db.members.find((m) => m.conversation_id === id && m.user_id === me.id);
  let changed = false;
  for (const key of ['is_muted', 'is_pinned', 'is_archived']) {
    if (key in body) { member[key] = Boolean(body[key]); changed = true; }
  }
  if (!changed) throw badRequest('Nothing to update.');
  hub.toUser(me.id, 'conversation:refresh', { conversation_id: id });
  return { conversation: svc.getConversationForUser(id, me.id) };
});

add('GET', '/conversations/:id/members', user, ({ user: me, params }) => {
  const id = cid(params);
  svc.requireMember(id, me.id);
  const order = { owner: 0, admin: 1, member: 2 };
  return {
    members: db.members.filter((m) => m.conversation_id === id && !m.left_at)
      .map((m) => ({ ...publicUser(findUser(m.user_id)), member_role: m.member_role, joined_at: m.joined_at }))
      .sort((a, b) => (order[a.member_role] - order[b.member_role]) || a.display_name.localeCompare(b.display_name)),
  };
});

function canInvite(id, userId) {
  const membership = svc.requireMember(id, userId);
  if (membership.type !== 'group') throw forbidden('Members can only be added to groups.');
  if (['owner', 'admin'].includes(membership.member_role)) return membership;
  if (!conversationRow(id).allow_member_invites) throw forbidden('Only the group owner or an admin can add people.');
  return membership;
}

add('POST', '/conversations/:id/members', user, async ({ user: me, params, body }) => {
  const id = cid(params);
  const membership = canInvite(id, me.id);
  const current = new Set(hub.memberIds(id));
  const requested = (Array.isArray(body.user_ids) ? body.user_ids : []).filter((uid) => !current.has(Number(uid)));
  if (!requested.length) throw badRequest('Choose at least one person who is not already in the group.');
  const added = validateNewMembers(requested, me.id, id);
  for (const person of added) svc.activateMember(id, person.id);
  const systemId = svc.insertSystemMessage(id, me.id, `${me.display_name} added ${listNames(added)}`);
  for (const person of added) {
    notify({ userId: person.id, actorId: me.id, type: 'member_added', conversationId: id, title: `${me.display_name} added you to ${membership.name}` });
  }
  await svc.emitMessage(systemId);
  svc.broadcastConversationRefresh(id);
  return { status: 201, data: { message: `${added.length} ${added.length === 1 ? 'person' : 'people'} added.` } };
});

add('DELETE', '/conversations/:id/members/:userId', user, async ({ user: me, params }) => {
  const id = cid(params);
  const targetId = requireId(params.userId, 'user');
  if (targetId === me.id) throw badRequest('Use “Leave group” to leave.');
  const manager = svc.requireGroupManager(id, me.id);
  const target = svc.getMembership(id, targetId);
  if (!target) throw notFound('That person is not in this group.');
  if (target.member_role === 'owner') throw forbidden('The group owner cannot be removed.');
  if (target.member_role === 'admin' && manager.member_role !== 'owner') throw forbidden('Only the owner can remove an admin.');
  svc.deactivateMember(id, targetId);
  const systemId = svc.insertSystemMessage(id, me.id, `${me.display_name} removed ${findUser(targetId).display_name}`);
  await svc.emitMessage(systemId);
  svc.broadcastConversationRefresh(id, [targetId]);
  return { message: 'Member removed.' };
});

add('PATCH', '/conversations/:id/members/:userId', user, async ({ user: me, params, body }) => {
  const id = cid(params);
  const targetId = requireId(params.userId, 'user');
  if (!['admin', 'member'].includes(body.role)) throw badRequest('Choose admin or member.');
  const mine = svc.requireMember(id, me.id);
  if (mine.type !== 'group' || mine.member_role !== 'owner') throw forbidden('Only the group owner can change roles.');
  const target = svc.getMembership(id, targetId);
  if (!target || target.member_role === 'owner') throw badRequest('That role cannot be changed.');
  db.members.find((m) => m.conversation_id === id && m.user_id === targetId).member_role = body.role;
  const targetUser = findUser(targetId);
  const systemId = svc.insertSystemMessage(
    id, me.id,
    body.role === 'admin' ? `${me.display_name} made ${targetUser.display_name} an admin` : `${targetUser.display_name} is no longer an admin`,
  );
  await svc.emitMessage(systemId);
  svc.broadcastConversationRefresh(id);
  return { message: 'Role updated.' };
});

add('POST', '/conversations/:id/leave', user, async ({ user: me, params }) => {
  const id = cid(params);
  const membership = svc.requireMember(id, me.id);
  if (membership.type !== 'group') throw badRequest('You can archive a private chat instead of leaving it.');
  if (membership.member_role === 'owner') {
    const rank = { admin: 0, member: 1 };
    const successor = db.members.filter((m) => m.conversation_id === id && !m.left_at && m.user_id !== me.id)
      .sort((a, b) => (rank[a.member_role] - rank[b.member_role]) || new Date(a.joined_at) - new Date(b.joined_at))[0];
    if (successor) successor.member_role = 'owner';
  }
  svc.deactivateMember(id, me.id);
  const systemId = svc.insertSystemMessage(id, me.id, `${me.display_name} left the group`);
  await svc.emitMessage(systemId);
  svc.broadcastConversationRefresh(id, [me.id]);
  return { message: 'You left the group.' };
});

add('GET', '/conversations/:id/messages', user, ({ user: me, params, query }) => {
  const id = cid(params);
  svc.requireMember(id, me.id);
  return svc.listMessages(id, { beforeId: query.before, afterId: query.after, limit: query.limit });
});

add('GET', '/conversations/:id/messages/search', user, async ({ user: me, params, query }) => {
  const id = cid(params);
  svc.requireMember(id, me.id);
  return { messages: await svc.searchMessages(id, query.q) };
});

add('POST', '/conversations/:id/messages', user, async ({ user: me, params, body }) => {
  const result = await svc.createMessage({
    conversationId: cid(params), sender: me, body: body.body, replyToId: body.reply_to_message_id,
    attachmentIds: body.attachment_ids, clientMessageId: body.client_message_id,
  });
  return { status: result.duplicate ? 200 : 201, data: result };
});

add('POST', '/conversations/:id/read', user, ({ user: me, params }) => {
  svc.markRead(cid(params), me.id);
  return { ok: true };
});

add('PUT', '/conversations/:id/pin', user, async ({ user: me, params, body }) => {
  const messageId = body.message_id === null ? null : requireId(body.message_id, 'message');
  return { pinned_message: await svc.setPinnedMessage(cid(params), me.id, messageId) };
});

const URL_PATTERN = /https?:\/\/[^\s<>"']+/g;

add('GET', '/conversations/:id/shared', user, async ({ user: me, params, query }) => {
  const id = cid(params);
  svc.requireMember(id, me.id);
  const { kind } = query;
  const convoMessages = db.messages.filter((m) => m.conversation_id === id && !m.deleted_at);
  if (kind === 'links') {
    const items = convoMessages.filter((m) => /https?:\/\//.test(m.body || '')).sort((a, b) => b.id - a.id).slice(0, 60)
      .flatMap((m) => (m.body.match(URL_PATTERN) || []).map((url) => ({
        message_id: m.id, url, sender_name: findUser(m.sender_id)?.display_name, created_at: m.created_at,
      })));
    return { items };
  }
  if (!['media', 'files'].includes(kind)) throw badRequest('Choose media, files or links.');
  const ids = new Map(convoMessages.map((m) => [m.id, m]));
  const wantMedia = kind === 'media';
  const rows = db.attachments
    .filter((a) => ids.has(a.message_id) && (/^(image|video)\//.test(a.mime_type) === wantMedia))
    .sort((a, b) => b.id - a.id).slice(0, 60);
  const items = await Promise.all(rows.map(async (row) => ({
    ...(await svc.serializeAttachment(row)),
    message_id: row.message_id,
    sender_name: findUser(ids.get(row.message_id).sender_id)?.display_name,
  })));
  return { items };
});

add('POST', '/conversations/:id/invites', user, ({ user: me, params, body }) => {
  const id = cid(params);
  canInvite(id, me.id);
  const token = randomHex(18);
  const days = Math.min(Math.max(Number(body.expires_in_days) || 7, 1), 30);
  const maxUses = toId(body.max_uses);
  db.invites.push({
    id: nextId('invites'), conversation_id: id, invited_by: me.id, token, expires_at: iso(days * 86400000), max_uses: maxUses, use_count: 0, revoked_at: null,
  });
  return { status: 201, data: { token, expires_in_days: days, max_uses: maxUses } };
});

add('DELETE', '/conversations/:id/invites', user, ({ user: me, params }) => {
  const id = cid(params);
  svc.requireGroupManager(id, me.id);
  for (const invite of db.invites) if (invite.conversation_id === id && !invite.revoked_at) invite.revoked_at = iso();
  return { message: 'All invite links for this group have been turned off.' };
});

// ---- invites ----
function findInvite(token) {
  const invite = db.invites.find((i) => i.token === String(token) && !i.revoked_at
    && (!i.expires_at || new Date(i.expires_at) > new Date()) && (!i.max_uses || i.use_count < i.max_uses));
  if (!invite) throw notFound('This invite link is invalid or has expired.');
  return invite;
}

add('GET', '/invites/:token', user, ({ user: me, params }) => {
  const invite = findInvite(params.token);
  const convo = conversationRow(invite.conversation_id);
  const members = hub.memberIds(invite.conversation_id);
  return {
    invite: {
      conversation_id: invite.conversation_id, name: convo.name, description: convo.description, avatar_url: avatarUrl(convo),
      inviter_name: findUser(invite.invited_by)?.display_name, member_count: members.length, already_member: members.includes(me.id),
    },
  };
});

add('POST', '/invites/:token/accept', user, async ({ user: me, params }) => {
  const invite = findInvite(params.token);
  const id = invite.conversation_id;
  if (svc.getMembership(id, me.id)) return { conversation: svc.getConversationForUser(id, me.id), already_member: true };
  if (svc.isBlockedBetween(me.id, invite.invited_by)) throw forbidden('You cannot join through this invite.');
  if (hub.memberIds(id).length >= svc.getSettings().max_group_members) throw new HttpError(409, 'This group is full.');
  invite.use_count += 1;
  svc.activateMember(id, me.id);
  const systemId = svc.insertSystemMessage(id, me.id, `${me.display_name} joined using an invite link`);
  await svc.emitMessage(systemId);
  svc.broadcastConversationRefresh(id);
  return { conversation: svc.getConversationForUser(id, me.id), already_member: false };
});

// ---- messages ----
const mid = (params) => requireId(params.id, 'message');
add('PATCH', '/messages/:id', user, async ({ user: me, params, body }) => ({ message: await svc.editMessage(mid(params), me.id, body.body) }));
add('DELETE', '/messages/:id', user, async ({ user: me, params }) => ({ message: await svc.deleteMessage(mid(params), me.id) }));
add('POST', '/messages/:id/reactions', user, ({ user: me, params, body }) => svc.setReaction(mid(params), me, body.emoji, true));
add('DELETE', '/messages/:id/reactions/:emoji', user, ({ user: me, params }) => svc.setReaction(mid(params), me, decodeURIComponent(params.emoji), false));

// ---- uploads ----
add('POST', '/uploads', user, async ({ user: me, body }) => {
  const conversationId = requireId(body.conversation_id, 'conversation');
  svc.requireMember(conversationId, me.id);
  const { file } = body;
  if (!file) throw badRequest('Choose a file to upload.');
  const settings = svc.getSettings();
  if (file.size > settings.max_upload_mb * 1024 * 1024) throw new HttpError(413, `Files can be up to ${settings.max_upload_mb} MB.`);
  const { mime, category } = detectFile(file);
  if (!settings.allowed_file_categories.includes(category)) {
    throw badRequest(`${category[0].toUpperCase()}${category.slice(1)} files are not allowed right now.`);
  }
  const key = randomHex(16);
  await saveFile(key, await readAsDataUrl(new Blob([file], { type: mime })));
  const row = {
    id: nextId('attachments'), message_id: null, uploaded_by: me.id,
    original_filename: (file.name || 'file').replace(/[\\/\0]/g, '_').slice(0, 200), storage_key: key, mime_type: mime, size_bytes: file.size, created_at: iso(),
  };
  db.attachments.push(row);
  return { status: 201, data: { attachment: await svc.serializeAttachment(row) } };
});

// ---- notifications ----
add('GET', '/notifications', user, ({ user: me }) => {
  const rows = db.notifications.filter((n) => n.user_id === me.id).sort((a, b) => b.id - a.id);
  return { notifications: rows.slice(0, 100).map(svc.serializeNotification), unread_count: rows.filter((n) => !n.read_at).length };
});

add('PATCH', '/notifications/read-all', user, ({ user: me }) => {
  for (const n of db.notifications) if (n.user_id === me.id && !n.read_at) n.read_at = iso();
  hub.toUser(me.id, 'notification:read', { all: true });
  return { ok: true };
});

add('PATCH', '/notifications/:id/read', user, ({ user: me, params }) => {
  const id = requireId(params.id, 'notification');
  const row = db.notifications.find((n) => n.id === id && n.user_id === me.id);
  if (!row) throw notFound('Notification not found.');
  row.read_at = row.read_at || iso();
  hub.toUser(me.id, 'notification:read', { id });
  return { ok: true };
});

add('DELETE', '/notifications', user, ({ user: me }) => {
  db.notifications = db.notifications.filter((n) => !(n.user_id === me.id && n.read_at));
  return { ok: true };
});

// ---- reports ----
const REASONS = ['spam', 'harassment', 'inappropriate_content', 'impersonation', 'other'];

add('POST', '/reports', user, ({ user: me, body }) => {
  const targetType = body.target_type;
  const targetId = requireId(body.target_id, 'report target');
  const details = str(body.details).trim();
  if (!['user', 'message', 'conversation'].includes(targetType)) throw badRequest('Choose what you are reporting.');
  if (!REASONS.includes(body.reason)) throw badRequest('Choose a reason for the report.');
  if (details.length > 2000) throw badRequest('Details can be up to 2,000 characters.');
  if (targetType === 'user') {
    if (targetId === me.id) throw badRequest('You cannot report yourself.');
    if (!findUser(targetId)) throw notFound('User not found.');
  } else if (targetType === 'message') {
    const message = db.messages.find((m) => m.id === targetId);
    if (!message) throw notFound('Message not found.');
    svc.requireMember(message.conversation_id, me.id);
    if (message.sender_id === me.id) throw badRequest('You cannot report your own message.');
  } else {
    svc.requireMember(targetId, me.id);
  }
  if (db.reports.some((r) => r.reporter_user_id === me.id && r.target_type === targetType && r.target_id === targetId && ['open', 'under_review'].includes(r.status))) {
    throw new HttpError(409, 'You already have an open report about this. Our team will review it.');
  }
  db.reports.push({
    id: nextId('reports'), reporter_user_id: me.id, target_type: targetType, target_id: targetId, reason: body.reason, details: details || null,
    status: 'open', resolution_note: null, reviewed_by_user_id: null, reviewed_at: null, created_at: iso(),
  });
  return { status: 201, data: { message: 'Thanks — your report was sent to the moderators.' } };
});

// ---- admin ----
const PAGE_SIZE = 20;
const pageOf = (value) => Math.max(Number.parseInt(value, 10) || 1, 1);
const paginate = (rows, query) => {
  const current = pageOf(query.page);
  return { slice: rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE), page: current, pages: Math.max(Math.ceil(rows.length / PAGE_SIZE), 1), total: rows.length };
};

add('GET', '/admin/dashboard', admin, () => {
  const people = db.users.filter((u) => u.account_status !== 'deleted');
  const week = Date.now() - 7 * 86400000;
  const real = db.messages.filter((m) => !m.deleted_at && m.message_type !== 'system');
  const counts = new Map();
  for (const m of db.messages) {
    if (m.message_type === 'system') continue;
    const day = m.created_at.slice(0, 10);
    counts.set(day, (counts.get(day) || 0) + 1);
  }
  const days = [];
  for (let i = 13; i >= 0; i -= 1) {
    const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    days.push({ day, total: counts.get(day) || 0 });
  }
  const stored = db.attachments.filter((a) => a.message_id);
  return {
    users: {
      total: people.length,
      active: people.filter((u) => u.account_status === 'active').length,
      suspended: people.filter((u) => u.account_status === 'suspended').length,
      new_this_week: people.filter((u) => new Date(u.created_at) > week).length,
      admins: people.filter((u) => u.role === 'admin').length,
      online_now: hub.onlineCount(),
    },
    conversations: {
      total: db.conversations.length,
      groups: db.conversations.filter((c) => c.type === 'group').length,
      direct: db.conversations.filter((c) => c.type === 'direct').length,
    },
    messages: { total: real.length, last_24h: real.filter((m) => new Date(m.created_at) > Date.now() - 86400000).length, daily: days },
    reports: { open: db.reports.filter((r) => r.status === 'open').length, under_review: db.reports.filter((r) => r.status === 'under_review').length },
    storage: { bytes: stored.reduce((sum, a) => sum + a.size_bytes, 0), files: stored.length },
    recent_users: [...people].sort((a, b) => b.id - a.id).slice(0, 5)
      .map((u) => ({ id: u.id, username: u.username, display_name: u.display_name, avatar_url: avatarUrl(u), created_at: u.created_at })),
  };
});

add('GET', '/admin/users', admin, ({ query }) => {
  const q = str(query.q).trim().slice(0, 60);
  let rows = db.users.filter((u) => u.account_status !== 'deleted');
  if (q) rows = rows.filter((u) => containsCI(u.username, q) || containsCI(u.email, q) || containsCI(u.display_name, q));
  if (['active', 'suspended'].includes(query.status)) rows = rows.filter((u) => u.account_status === query.status);
  if (['user', 'admin'].includes(query.role)) rows = rows.filter((u) => u.role === query.role);
  rows = [...rows].sort((a, b) => b.id - a.id);
  const { slice, page, pages, total } = paginate(rows, query);
  const online = hub.onlineUserIds();
  return {
    users: slice.map((u) => ({
      id: u.id, username: u.username, email: u.email, display_name: u.display_name, avatar_url: avatarUrl(u), role: u.role,
      account_status: u.account_status, created_at: u.created_at, last_seen_at: u.last_seen_at, online: online.has(u.id),
      active_sessions: db.sessions.filter((s) => s.user_id === u.id && !s.revoked_at && new Date(s.expires_at) > new Date()).length,
      reports_against: db.reports.filter((r) => r.target_type === 'user' && r.target_id === u.id).length,
    })),
    page, pages, total,
  };
});

function loadTarget(ctx) {
  const id = requireId(ctx.params.id, 'user');
  if (id === ctx.user.id) throw badRequest('You cannot change your own account from the admin panel.');
  const target = findUser(id);
  if (!target || target.account_status === 'deleted') throw notFound('User not found.');
  return target;
}

function revokeAll(target) {
  const count = revokeSessions(target.id);
  hub.toUser(target.id, 'account:signed_out', { message: 'You were signed out by an administrator.' });
  hub.disconnectUser(target.id);
  return count;
}

add('PATCH', '/admin/users/:id/status', admin, (ctx) => {
  const target = loadTarget(ctx);
  const { status } = ctx.body;
  const reason = str(ctx.body.reason).trim().slice(0, 300);
  if (!['active', 'suspended'].includes(status)) throw badRequest('Choose active or suspended.');
  if (target.is_bot) throw badRequest('Demo accounts cannot be changed.');
  if (target.role === 'admin' && status === 'suspended') throw forbidden('Remove admin access before suspending this account.');
  const previous = target.account_status;
  target.account_status = status;
  if (status === 'suspended') {
    hub.toUser(target.id, 'account:suspended', { message: 'Your account has been suspended.' });
    revokeAll(target);
  }
  audit(ctx, status === 'suspended' ? 'user.suspend' : 'user.reactivate', 'user', target.id, { previous, reason: reason || undefined });
  return { message: `${target.display_name} is now ${status}.` };
});

add('PATCH', '/admin/users/:id/role', admin, (ctx) => {
  const target = loadTarget(ctx);
  const { role } = ctx.body;
  if (!['user', 'admin'].includes(role)) throw badRequest('Choose user or admin.');
  if (role === target.role) return { message: 'No change.' };
  if (role === 'admin' && target.account_status !== 'active') throw badRequest('Only active accounts can become admins.');
  const from = target.role;
  target.role = role;
  audit(ctx, 'user.role_change', 'user', target.id, { from, to: role });
  notify({
    userId: target.id, actorId: ctx.user.id, type: 'security',
    title: role === 'admin' ? 'You are now a ChatTime administrator' : 'Your administrator access was removed',
  });
  hub.toUser(target.id, 'account:updated', {});
  return { message: `${target.display_name} is now ${role === 'admin' ? 'an admin' : 'a regular user'}.` };
});

add('POST', '/admin/users/:id/revoke-sessions', admin, (ctx) => {
  const target = loadTarget(ctx);
  const count = revokeAll(target);
  audit(ctx, 'user.revoke_sessions', 'user', target.id, { sessions: count });
  return { message: `Ended ${count} session${count === 1 ? '' : 's'} for ${target.display_name}.` };
});

async function describeTarget(type, id) {
  if (type === 'user') {
    const u = findUser(id);
    return u ? { kind: 'user', id: u.id, label: `${u.display_name} (@${u.username})`, user_id: u.id, account_status: u.account_status, role: u.role } : null;
  }
  if (type === 'message') {
    const m = db.messages.find((x) => x.id === id);
    if (!m) return null;
    const u = findUser(m.sender_id);
    const files = db.attachments.filter((a) => a.message_id === id);
    return {
      kind: 'message', id: m.id, label: `Message by ${u.display_name} (@${u.username})`,
      content: m.deleted_at ? null : (m.body || svc.previewFor(m)), attachments: files.map((f) => f.original_filename),
      deleted: Boolean(m.deleted_at), sent_at: m.created_at, conversation_id: m.conversation_id,
      user_id: u.id, account_status: u.account_status, role: u.role,
    };
  }
  const c = conversationRow(id);
  return c ? {
    kind: 'conversation', id: c.id, label: c.type === 'group' ? `Group “${c.name}”` : 'Private chat',
    content: c.type === 'group' ? c.description : null, members: hub.memberIds(c.id).length, user_id: c.type === 'group' ? c.created_by : null,
  } : null;
}

add('GET', '/admin/reports', admin, async ({ query }) => {
  const order = { open: 0, under_review: 1, resolved: 2, dismissed: 3 };
  let rows = [...db.reports];
  if (order[query.status] !== undefined) rows = rows.filter((r) => r.status === query.status);
  rows.sort((a, b) => (order[a.status] - order[b.status]) || b.id - a.id);
  const { slice, page, pages, total } = paginate(rows, query);
  const reports = await Promise.all(slice.map(async (r) => ({
    id: r.id, target_type: r.target_type, target_id: r.target_id, reason: r.reason, details: r.details, status: r.status,
    resolution_note: r.resolution_note, created_at: r.created_at, reviewed_at: r.reviewed_at,
    reviewer_name: r.reviewed_by_user_id ? findUser(r.reviewed_by_user_id)?.display_name : null,
    reporter: { id: r.reporter_user_id, display_name: findUser(r.reporter_user_id)?.display_name, username: findUser(r.reporter_user_id)?.username },
    target: await describeTarget(r.target_type, r.target_id),
  })));
  return { reports, page, pages, total };
});

add('PATCH', '/admin/reports/:id', admin, (ctx) => {
  const id = requireId(ctx.params.id, 'report');
  const { status } = ctx.body;
  const note = str(ctx.body.resolution_note).trim();
  if (!['open', 'under_review', 'resolved', 'dismissed'].includes(status)) throw badRequest('Choose a valid status.');
  if (note.length > 1000) throw badRequest('Notes can be up to 1,000 characters.');
  const report = db.reports.find((r) => r.id === id);
  if (!report) throw notFound('Report not found.');
  const previous = report.status;
  Object.assign(report, { status, resolution_note: note || null, reviewed_by_user_id: ctx.user.id });
  if (['resolved', 'dismissed'].includes(status)) report.reviewed_at = iso();
  audit(ctx, 'report.update', 'report', id, { from: previous, to: status });
  if (['resolved', 'dismissed'].includes(status) && !['resolved', 'dismissed'].includes(previous)) {
    notify({
      userId: report.reporter_user_id, type: 'system',
      title: status === 'resolved' ? 'Your report was reviewed and action was taken' : 'Your report was reviewed',
      body: 'Thank you for helping keep ChatTime safe.',
    });
  }
  return { message: 'Report updated.' };
});

add('POST', '/admin/reports/:id/remove-message', admin, async (ctx) => {
  const id = requireId(ctx.params.id, 'report');
  const report = db.reports.find((r) => r.id === id && r.target_type === 'message');
  if (!report) throw notFound('This report is not about a message.');
  await svc.deleteMessage(report.target_id, ctx.user.id, { moderator: true });
  audit(ctx, 'message.moderator_delete', 'message', report.target_id, { report_id: id });
  return { message: 'Message removed.' };
});

add('GET', '/admin/settings', admin, () => ({ settings: svc.getSettings() }));

add('PATCH', '/admin/settings', admin, (ctx) => {
  const { settings, changes } = svc.updateSettings(ctx.body);
  if (Object.keys(changes).length) audit(ctx, 'settings.update', 'settings', null, changes);
  hub.toEveryone('settings:updated', {});
  return { settings, message: 'Settings saved.' };
});

add('GET', '/admin/audit-logs', admin, ({ query }) => {
  const rows = [...db.audit].sort((a, b) => b.id - a.id);
  const { slice, page, pages } = paginate(rows, query);
  return {
    logs: slice.map((l) => ({
      id: l.id, action: l.action, target_type: l.target_type, target_id: l.target_id,
      target_name: l.target_type === 'user' ? findUser(l.target_id)?.display_name : undefined,
      details: l.details, ip_address: l.ip_address, created_at: l.created_at,
      admin: { display_name: findUser(l.admin_user_id)?.display_name, username: findUser(l.admin_user_id)?.username },
    })),
    page, pages,
  };
});

// ---------------------------------------------------------------- dispatcher
function splitUrl(url) {
  const [path, search = ''] = url.split('?');
  const query = {};
  for (const [key, value] of new URLSearchParams(search)) query[key] = value;
  return { path: path.replace(/\/+$/, '') || '/', query };
}

export async function dispatch(method, url, { params = {}, data = {} } = {}) {
  const { path, query: urlQuery } = splitUrl(url);
  const query = { ...urlQuery, ...params };
  const upper = method.toUpperCase();
  for (const route of routes) {
    if (route.method !== upper) continue;
    const match = route.pattern.exec(path);
    if (!match) continue;
    const routeParams = {};
    route.names.forEach((name, index) => { routeParams[name] = match[index + 1]; });
    const resolved = resolveSession(getToken());
    if (route.options.auth && !resolved) throw new HttpError(401, 'Please sign in to continue.');
    if (route.options.admin && resolved.user.role !== 'admin') throw new HttpError(403, 'Administrator access is required.');
    if (resolved) {
      const lastActive = new Date(resolved.session.last_active_at || 0).getTime();
      if (Date.now() - lastActive > 60000) resolved.session.last_active_at = iso();
    }
    const ctx = {
      user: resolved?.user, session: resolved?.session, params: routeParams, query, body: data || {},
    };
    const result = await route.handler(ctx);
    if (result && typeof result === 'object' && 'status' in result && 'data' in result && Object.keys(result).length === 2) return result;
    return { status: 200, data: result };
  }
  throw new HttpError(404, 'Not found.');
}
