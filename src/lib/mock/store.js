// The in-browser "database".
//
// All tables live in one plain object (`db`) that is saved to IndexedDB after every change.
// Several tabs of the same browser share it: each tab re-reads the saved copy when another tab
// has changed it, which is what lets two tabs behave like two different people chatting.
// Uploaded files are kept in a separate IndexedDB record each so saving a message stays fast.

import { randomHex } from './util.js';

const DB_NAME = 'chattime-static';
const VERSION_KEY = 'chattime:v';

export const db = {};

export function blankDb() {
  return {
    schema: 1,
    seq: {},
    users: [], sessions: [], reset_tokens: [], contacts: [], blocks: [],
    conversations: [], members: [], direct_pairs: [],
    messages: [], attachments: [], reactions: [], receipts: [], invites: [],
    notifications: [], notif_prefs: [], reports: [], audit: [],
    settings: {},
  };
}

export function replaceDb(data) {
  for (const key of Object.keys(db)) delete db[key];
  Object.assign(db, blankDb(), data);
}

export const nextId = (table) => {
  db.seq[table] = (db.seq[table] || 0) + 1;
  return db.seq[table];
};

// ---- IndexedDB key/value wrapper (falls back to memory if the browser blocks storage) ----
let idbPromise = null;
let memoryOnly = false;
const memoryStore = new Map();

function openIdb() {
  if (!idbPromise) {
    idbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('kv');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
  }
  return idbPromise;
}

async function kvGet(key) {
  if (!memoryOnly) {
    try {
      const database = await openIdb();
      return await new Promise((resolve, reject) => {
        const request = database.transaction('kv').objectStore('kv').get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } catch (_error) { memoryOnly = true; }
  }
  return memoryStore.get(key);
}

async function kvPut(key, value) {
  if (!memoryOnly) {
    try {
      const database = await openIdb();
      return await new Promise((resolve, reject) => {
        const tx = database.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Storage write aborted'));
      });
    } catch (error) {
      if (error?.name === 'QuotaExceededError') throw error;
      memoryOnly = true;
    }
  }
  memoryStore.set(key, value);
  return undefined;
}

async function kvDelete(key) {
  if (!memoryOnly) {
    try {
      const database = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = database.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return;
    } catch (_error) { memoryOnly = true; }
  }
  memoryStore.delete(key);
}

// ---- Cross-tab versioning ----
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('chattime-static') : null;
export const tabChannel = channel;
let seenVersion = null;

const readVersion = () => {
  try { return localStorage.getItem(VERSION_KEY) || '0'; } catch (_error) { return '0'; }
};

// Loads the saved database. Resolves true when nothing was saved yet (first visit).
export async function loadDb() {
  const saved = await kvGet('state');
  seenVersion = readVersion();
  if (saved) {
    replaceDb(saved);
    return false;
  }
  replaceDb({});
  return true;
}

// Call before reading: picks up changes made by another tab.
export async function sync() {
  const current = readVersion();
  if (current === seenVersion) return;
  const saved = await kvGet('state');
  if (saved) replaceDb(saved);
  seenVersion = current;
}

let writeQueue = Promise.resolve();

// Saves the database, then tells other tabs. Writes are queued so they cannot overtake each other.
export function commit() {
  writeQueue = writeQueue.then(async () => {
    await kvPut('state', db);
    const version = `${Date.now()}-${randomHex(3)}`;
    try { localStorage.setItem(VERSION_KEY, version); } catch (_error) { /* private mode */ }
    seenVersion = version;
    channel?.postMessage({ k: 'changed' });
  });
  return writeQueue;
}

export async function resetEverything() {
  memoryStore.clear();
  try {
    const database = await openIdb();
    database.close();
    idbPromise = null;
    await new Promise((resolve) => {
      const request = indexedDB.deleteDatabase(DB_NAME);
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
  } catch (_error) { /* nothing stored */ }
  try { localStorage.removeItem(VERSION_KEY); } catch (_error) { /* ignore */ }
}

// ---- Uploaded files (stored as data URLs so they work in every tab and in notifications) ----
const fileCache = new Map();

export async function saveFile(key, dataUrl) {
  await kvPut(`file:${key}`, dataUrl);
  fileCache.set(key, dataUrl);
}

export async function loadFile(key) {
  if (fileCache.has(key)) return fileCache.get(key);
  const value = await kvGet(`file:${key}`);
  if (value) fileCache.set(key, value);
  return value || null;
}

export async function removeFile(key) {
  fileCache.delete(key);
  await kvDelete(`file:${key}`);
}
