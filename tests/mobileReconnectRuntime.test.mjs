import test from 'node:test';
import assert from 'node:assert/strict';
import { SupabasePlayerSocket, encryptRoomPayload } from '../src/cloud/supabaseRoomTransport.ts';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs = 4_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await wait(15);
  }
  assert.fail('Timed out waiting for the mobile transport state to change.');
}

class FakeWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = FakeWebSocket.CONNECTING;
  sent = [];
  constructor() {
    super();
    setTimeout(() => {
      if (this.readyState !== FakeWebSocket.CONNECTING) return;
      this.readyState = FakeWebSocket.OPEN;
      this.dispatchEvent(new Event('open'));
    }, 0);
  }
  send(raw) {
    if (this.readyState !== FakeWebSocket.OPEN) throw new Error('fake socket is not open');
    const message = JSON.parse(String(raw));
    this.sent.push(message);
    if (message.event === 'phx_join') {
      setTimeout(() => {
        if (this.readyState !== FakeWebSocket.OPEN) return;
        this.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({ event: 'phx_reply', ref: message.ref, payload: { status: 'ok' } }),
        }));
      }, 0);
    }
  }
  close(code = 1000, reason = '') {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatchEvent(new Event('close'));
  }
  drop() { this.close(1006, 'simulated mobile background socket loss'); }
  broadcast(topic, payload) {
    this.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({ event: 'broadcast', topic, payload: { payload } }),
    }));
  }
}

const roomId = '123e4567-e89b-12d3-a456-426614174000';
const playerId = '223e4567-e89b-12d3-a456-426614174000';
const gmId = '323e4567-e89b-12d3-a456-426614174000';
const roomSecret = Buffer.alloc(32, 7).toString('base64url');
const invite = {
  version: 1,
  provider: 'supabase',
  projectUrl: 'https://example.supabase.co',
  publishableKey: 'sb_publishable_unit_test_key_1234567890',
  roomId,
  inviteToken: 'invite-token',
  roomSecret,
  sessionCode: 'ABCD-1234',
  gmUserId: gmId,
  createdAt: Date.now(),
};

// Node does not currently expose CloseEvent, while Obsidian's WebView does.
const previousCloseEvent = globalThis.CloseEvent;
globalThis.CloseEvent ??= class CloseEvent extends Event {
  constructor(type, init = {}) { super(type); this.code = init.code ?? 1000; this.reason = init.reason ?? ''; this.wasClean = init.wasClean ?? true; }
};

test('Supabase mobile player socket reconnects channels after a dropped WebSocket without changing player identity', async (t) => {
  t.after(() => { if (previousCloseEvent === undefined) delete globalThis.CloseEvent; else globalThis.CloseEvent = previousCloseEvent; });
  const createdSockets = [];
  let signupCount = 0;
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/auth/v1/signup') {
      signupCount += 1;
      return new Response(JSON.stringify({ access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600, user: { id: playerId } }), { status: 200 });
    }
    if (url.pathname === '/rest/v1/drt_room_events') return new Response('[]', { status: 200 });
    if (url.pathname.startsWith('/rest/v1/rpc/')) return new Response('', { status: 200 });
    assert.fail(`Unexpected request: ${url.pathname}`);
  };
  const socket = await SupabasePlayerSocket.create({
    config: { projectUrl: invite.projectUrl, publishableKey: invite.publishableKey },
    invite,
    displayName: 'Mobile player',
    storage: { load: async () => null, save: async () => undefined, clear: async () => undefined },
    fetcher,
    webSocketFactory: () => {
      const webSocket = new FakeWebSocket();
      createdSockets.push(webSocket);
      return webSocket;
    },
  });
  assert.equal(socket.readyState, WebSocket.OPEN);
  assert.equal(createdSockets.length, 1);

  const approval = {
    protocol: 1, type: 'session.approved', messageId: 'approval-message', sentAt: Date.now(),
    payload: { playerId: 'player-local-id', resumeToken: 'resume-token', role: 'player' },
  };
  const encryptedApproval = await encryptRoomPayload(roomSecret, roomId, approval);
  createdSockets[0].broadcast(`realtime:drt:${roomId}:player:${playerId}`, {
    sender_user_id: gmId,
    recipient_user_id: playerId,
    payload: encryptedApproval,
  });
  await waitFor(() => createdSockets[0].sent.some((message) => message.event === 'phx_join' && message.topic === `realtime:drt:${roomId}:events`));

  createdSockets[0].drop();
  await waitFor(() => createdSockets.length >= 2);
  await waitFor(() => createdSockets[1].sent.some((message) => message.event === 'phx_join' && message.topic === `realtime:drt:${roomId}:player:${playerId}`));
  await waitFor(() => createdSockets[1].sent.some((message) => message.event === 'phx_join' && message.topic === `realtime:drt:${roomId}:events`));
  assert.equal(socket.readyState, WebSocket.OPEN, 'the DRT player protocol socket stays open across a temporary realtime drop');
  assert.equal(signupCount, 1, 'the reconnect reuses the original anonymous Supabase user');
  socket.close();
});
