// The demo contacts: always online, they read, "type" and answer so the app feels alive.

import { db } from './store.js';
import * as hub from './hub.js';
import * as svc from './services.js';
import { sleep, pick, between } from './util.js';

const GREETINGS = /\b(hi|hello|hey|habari|sasa|niaje|mambo|jambo|yo)\b/i;

function answer(bot, text, attachmentKind) {
  const first = bot.display_name.split(' ')[0];
  if (attachmentKind === 'image') return pick(['Nice photo! 😍', 'Love this one 📸', 'That looks great!']);
  if (attachmentKind === 'audio') return pick(['Got your voice note 🎧 — voice works nicely here.', 'I cannot listen in a demo, but the player looks good! 🎤']);
  if (attachmentKind) return pick(['Thanks, got the file 👍', 'File received. Everything stays in your browser, by the way.']);
  const t = text.toLowerCase();
  if (GREETINGS.test(t)) return pick([`Hey! It's ${first} 👋`, 'Habari! 😊 Good to hear from you.', 'Sasa! What are we building today?']);
  if (/how are you|how r u|uko aje|u good/.test(t)) return pick(['Doing great, thanks for asking! You?', 'Poa sana 😄 busy day but good.']);
  if (/thank|asante/.test(t)) return pick(['Anytime! 🙌', 'Karibu!', 'No problem at all.']);
  if (/bye|goodnight|good night|see you|later/.test(t)) return pick(['Bye for now 👋', 'Talk soon!', 'Usiku mwema 🌙']);
  if (/help|what can you do|how does this work/.test(t)) {
    return 'This is a static demo of ChatTime: replies, reactions, replies-to, edits, deleting, pinning, groups and file sharing all work. Everyone here except you is a bot.';
  }
  if (/time|saa ngapi/.test(t)) return `It's ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} on your device.`;
  if (/joke/.test(t)) return pick(['Why did the developer go broke? He used up all his cache. 😄', 'There are 10 kinds of people: those who understand binary and those who do not.']);
  if (/server|aws|s3|cloudfront|host/.test(t)) return 'Yes — this whole app is static files. No server, no database; your browser plays that part.';
  if (/\?\s*$/.test(t)) return pick(['Good question. Let me think about that… I would say yes 🙂', 'Hmm, not sure. What do you think?', 'Probably! I will check and tell you.']);
  return pick(['Got it 👍', 'Makes sense.', 'Interesting! Tell me more.', 'Haha, true 😄', 'Noted ✅']);
}

export function installBots(exclusive, sync, commit) {
  const act = (work) => exclusive(async () => {
    await sync();
    try { await work(); } catch (_error) { /* e.g. the chat was blocked meanwhile */ }
    await commit();
  });

  svc.afterMessage.push((message, sender) => {
    if (message.message_type === 'system') return;
    const bots = db.users.filter((u) => u.is_bot && u.account_status === 'active' && u.id !== sender.id
      && hub.memberIds(message.conversation_id).includes(u.id));
    if (!bots.length || sender.is_bot) return;
    const conversation = db.conversations.find((c) => c.id === message.conversation_id);
    const text = message.body || '';
    let responders = bots;
    if (conversation.type === 'group') {
      const mentioned = bots.filter((b) => text.includes(`@${b.username}`));
      responders = mentioned.length ? mentioned : (Math.random() < 0.65 ? [pick(bots)] : []);
    }
    const attachmentKind = message.attachments[0]?.kind || null;
    const conversationId = message.conversation_id;

    responders.forEach((bot, index) => {
      (async () => {
        await sleep(300 + index * 400);
        await act(async () => { svc.markDelivered(bot.id, [message.id]); });
        await sleep(between(500, 1100));
        await act(async () => { svc.markRead(conversationId, bot.id); });
        const typing = (on) => hub.typingToConversation(conversationId, bot.id, {
          conversation_id: conversationId, user_id: bot.id, display_name: bot.display_name, typing: on,
        });
        typing(true);
        await sleep(between(1200, 2600));
        typing(false);
        await act(async () => {
          const fresh = db.users.find((u) => u.id === bot.id);
          await svc.createMessage({ conversationId, sender: fresh, body: answer(fresh, text, attachmentKind) });
        });
      })();
    });
  });
}
