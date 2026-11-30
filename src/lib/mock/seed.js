// First-visit demo data: two sign-in accounts, four always-online bots and a few conversations.

import { db, nextId } from './store.js';
import { iso, randomHex, hashPassword } from './util.js';
import { previewFor, activateMember, findUser } from './services.js';

export const DEMO_PASSWORD = 'Demo@1234';
export const DEMO_LOGIN = { username: 'demo', email: 'demo@chattime.demo', password: DEMO_PASSWORD };
export const ADMIN_LOGIN = { username: 'admin', email: 'admin@chattime.demo', password: DEMO_PASSWORD };

const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();

function addUser({ username, display_name, bio, role = 'user', bot = false, minutesAgoJoined = 60 * 24 * 30 }) {
  const salt = randomHex(8);
  const row = {
    id: nextId('users'), username, email: `${username}@chattime.demo`,
    password_hash: bot ? randomHex(32) : hashPassword(DEMO_PASSWORD, salt), salt,
    display_name, phone: null, bio, avatar_data: null, role, account_status: 'active',
    created_at: ago(minutesAgoJoined), last_seen_at: bot ? null : ago(90), is_bot: bot,
  };
  db.users.push(row);
  db.notif_prefs.push({ user_id: row.id, desktop_enabled: true, sound_enabled: true, email_enabled: false });
  return row;
}

function addConversation(fields, members, createdMinutesAgo) {
  const id = nextId('conversations');
  db.conversations.push({
    id, type: 'group', name: null, description: null, avatar_data: null, created_by: members[0].id, created_at: ago(createdMinutesAgo),
    last_message_at: null, last_message_preview: null, pinned_message_id: null, join_policy: 'invite_only', allow_member_invites: false, ...fields,
  });
  members.forEach((user, index) => {
    activateMember(id, user.id);
    const row = db.members.find((m) => m.conversation_id === id && m.user_id === user.id);
    row.joined_at = ago(createdMinutesAgo);
    if (fields.type !== 'direct' && index === 0) row.member_role = 'owner';
  });
  if (fields.type === 'direct') {
    const [a, b] = members.map((m) => m.id);
    db.direct_pairs.push({ user_low_id: Math.min(a, b), user_high_id: Math.max(a, b), conversation_id: id });
  }
  return id;
}

// Adds a message without sending any live events. `unreadBy` lists people who have not opened it yet.
export function pushMessage(conversationId, senderId, body, minutesAgo, { unreadBy = [], type = 'text', replyTo = null } = {}) {
  const row = {
    id: nextId('messages'), conversation_id: conversationId, sender_id: senderId, client_message_id: null, message_type: type,
    body, reply_to_message_id: replyTo, edited_at: null, deleted_at: null, created_at: ago(minutesAgo),
  };
  db.messages.push(row);
  if (type !== 'system') {
    for (const member of db.members) {
      if (member.conversation_id === conversationId && !member.left_at && member.user_id !== senderId) {
        const unread = unreadBy.includes(member.user_id);
        db.receipts.push({
          message_id: row.id, user_id: member.user_id, status: unread ? 'sent' : 'read',
          delivered_at: unread ? null : row.created_at, read_at: unread ? null : row.created_at,
        });
      }
    }
  }
  const conversation = db.conversations.find((c) => c.id === conversationId);
  conversation.last_message_at = row.created_at;
  conversation.last_message_preview = previewFor(row).slice(0, 255);
  return row;
}

export function seed() {
  const admin = addUser({ username: 'admin', display_name: 'Admin User', bio: 'Runs the ChatTime demo.', role: 'admin', minutesAgoJoined: 60 * 24 * 60 });
  const demo = addUser({ username: 'demo', display_name: 'Demo User', bio: 'Trying out ChatTime.', minutesAgoJoined: 60 * 24 * 20 });
  const amina = addUser({ username: 'amina', display_name: 'Amina Yusuf', bio: 'Product designer · coffee first ☕', bot: true });
  const brian = addUser({ username: 'brian', display_name: 'Brian Otieno', bio: 'Backend developer. Nairobi.', bot: true });
  const hodan = addUser({ username: 'hodan', display_name: 'Hodan Warsame', bio: 'Community & support', bot: true });
  const kevin = addUser({ username: 'kevin', display_name: 'Kevin Mwangi', bio: 'Football, matatus and memes.', bot: true });

  // --- Amina (private chat) ---
  const dmAmina = addConversation({ type: 'direct' }, [demo, amina], 60 * 24 * 3);
  pushMessage(dmAmina, amina.id, 'Karibu on ChatTime! 👋 I live in your browser, so reply to me any time.', 60 * 24 * 3);
  pushMessage(dmAmina, demo.id, 'Thanks Amina! Is this a real server?', 60 * 24 * 3 - 4);
  pushMessage(dmAmina, amina.id, 'Nope — this copy is fully static. Your chats are stored in this browser only.', 60 * 24 * 3 - 6);
  pushMessage(dmAmina, amina.id, 'Try sending me a message, a photo or a voice note. I will answer 🙂', 22, { unreadBy: [demo.id] });
  pushMessage(dmAmina, amina.id, 'Tip: open a second tab and sign in as admin to see two people chatting live.', 21, { unreadBy: [demo.id] });

  // --- Brian (private chat) ---
  const dmBrian = addConversation({ type: 'direct' }, [demo, brian], 60 * 24 * 2);
  pushMessage(dmBrian, demo.id, 'Hey Brian, did the deployment go through?', 60 * 24 * 2);
  pushMessage(dmBrian, brian.id, 'Yes. S3 plus CloudFront, took about ten minutes.', 60 * 24 * 2 - 3);
  pushMessage(dmBrian, demo.id, 'Nice. Thanks!', 60 * 24 * 2 - 5);

  // --- Team group ---
  const team = addConversation(
    { type: 'group', name: 'ChatTime Team', description: 'Announcements and everyday chat for the team.' },
    [admin, demo, amina, brian, hodan, kevin],
    60 * 24 * 10,
  );
  pushMessage(team, admin.id, 'Admin User created the group “ChatTime Team”', 60 * 24 * 10, { type: 'system' });
  pushMessage(team, admin.id, 'Admin User added Demo User, Amina Yusuf and 3 others', 60 * 24 * 10 - 1, { type: 'system' });
  const welcome = pushMessage(team, admin.id, 'Welcome everyone! Please keep project chat in this group.', 60 * 24 * 9);
  pushMessage(team, hodan.id, 'Thanks for setting this up 🙌', 60 * 24 * 9 - 10);
  pushMessage(team, brian.id, 'Release notes are going out on Friday.', 60 * 24 * 5, { replyTo: welcome.id });
  pushMessage(team, kevin.id, 'Who is bringing snacks to the demo? 😄', 60 * 5);
  pushMessage(team, amina.id, 'Me! I will bring mandazi.', 60 * 5 - 4);
  const conversation = db.conversations.find((c) => c.id === team);
  conversation.pinned_message_id = welcome.id;

  // --- Football group ---
  const football = addConversation(
    { type: 'group', name: 'Weekend Football ⚽', description: 'Saturday 4pm, Kasarani grounds.' },
    [kevin, demo, brian, hodan],
    60 * 24 * 6,
  );
  pushMessage(football, kevin.id, 'Kevin Mwangi created the group “Weekend Football ⚽”', 60 * 24 * 6, { type: 'system' });
  pushMessage(football, kevin.id, 'Pitch is booked for Saturday 4pm. Who is in?', 60 * 24 * 6 - 2);
  pushMessage(football, brian.id, 'Count me in.', 60 * 24 * 6 - 5);
  pushMessage(football, demo.id, 'I am in too.', 60 * 24 * 6 - 8);

  db.notifications.push({
    id: nextId('notifications'), user_id: demo.id, actor_user_id: admin.id, type: 'system', conversation_id: null, message_id: null,
    title: 'Welcome to the ChatTime demo', body: 'Everything you do here stays in this browser.', read_at: null, created_at: ago(30),
  });

  db.settings.registration_open = true;
}

// A newly registered visitor gets a greeting from Amina and a place in the team group.
export function welcomeNewUser(user) {
  const amina = db.users.find((u) => u.username === 'amina');
  const team = db.conversations.find((c) => c.name === 'ChatTime Team');
  if (!amina) return;
  const direct = addConversation({ type: 'direct' }, [amina, user], 1);
  pushMessage(direct, amina.id, `Karibu ${user.display_name.split(' ')[0]}! 👋 I am a demo contact living in your browser. Say hi and I will reply.`, 0, { unreadBy: [user.id] });
  if (team && findUser(user.id)) {
    activateMember(team.id, user.id);
    pushMessage(team.id, user.id, `${user.display_name} joined the group`, 0, { type: 'system' });
  }
}
