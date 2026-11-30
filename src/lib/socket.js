// A stand-in for the socket.io client. Same methods the app uses (on, off, emit, connect,
// disconnect, timeout), but events travel to the in-browser backend instead of a network.

import {
  authenticateSocket, afterConnect, socketEvent, stoppedTyping, hub,
} from './mock/index.js';

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

class MockSocket {
  constructor() {
    this.handlers = new Map();
    this.connected = false;
    this.userId = null;
    this.buffer = [];
    this.generation = 0;
    this.connecting = false;
  }

  on(event, handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(handler);
    return this;
  }

  off(event, handler) {
    this.handlers.get(event)?.delete(handler);
    return this;
  }

  fire(event, ...args) {
    for (const handler of [...(this.handlers.get(event) || [])]) {
      try { handler(...args); } catch (error) { console.error(error); }
    }
  }

  // Called by the hub: delivery is always asynchronous, like a real network message.
  _receive(event, payload) {
    if (!this.connected) return;
    const copy = clone(payload);
    setTimeout(() => { if (this.connected) this.fire(event, copy); }, 0);
  }

  connect() {
    if (this.connected || this.connecting) return this;
    this.connecting = true;
    const generation = this.generation + 1;
    this.generation = generation;
    authenticateSocket(this).then((userId) => {
      if (generation !== this.generation) return;
      this.connecting = false;
      if (!userId) {
        this.fire('connect_error', new Error('unauthorized'));
        return;
      }
      this.connected = true;
      hub.registerSocket(this);
      this.fire('connect');
      afterConnect(this);
      const pending = this.buffer;
      this.buffer = [];
      for (const [event, payload, ack] of pending) socketEvent(this, event, payload, ack);
    });
    return this;
  }

  _close(reason) {
    this.generation += 1;
    this.connecting = false;
    this.buffer = [];
    if (!this.connected) return;
    stoppedTyping(this);
    this.connected = false;
    hub.unregisterSocket(this);
    this.fire('disconnect', reason);
  }

  disconnect() {
    this._close('io client disconnect');
    return this;
  }

  _serverDisconnect() {
    this._close('io server disconnect');
  }

  emit(event, payload, ack) {
    if (!this.connected) {
      if (this.connecting) this.buffer.push([event, payload, ack]);
      return this;
    }
    socketEvent(this, event, clone(payload), ack);
    return this;
  }

  timeout(ms) {
    return {
      emit: (event, payload, callback) => {
        let finished = false;
        const timer = setTimeout(() => { finished = true; callback(new Error('timeout')); }, ms);
        this.emit(event, payload, (response) => {
          if (finished) return;
          clearTimeout(timer);
          callback(null, response);
        });
      },
    };
  }
}

export const socket = new MockSocket();

// Emits an event and resolves with the reply, rejecting on { ok: false } or timeout.
export function request(event, payload, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    socket.timeout(timeoutMs).emit(event, payload, (error, response) => {
      if (error) return reject(Object.assign(new Error('The server did not respond. Check your connection.'), { ok: false }));
      if (!response?.ok) return reject(Object.assign(new Error(response?.message || 'Something went wrong.'), { ok: false }));
      return resolve(response);
    });
  });
}
