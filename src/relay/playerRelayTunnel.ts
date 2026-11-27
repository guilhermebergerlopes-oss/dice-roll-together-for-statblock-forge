import { randomUUID } from 'node:crypto';
import { PinnedTlsWebSocketClient } from '../client/pinnedTlsWebSocket.ts';
import { normalizeCertificateFingerprint } from '../security/ephemeralTlsIdentity.ts';
import { RelayTunnelStream } from './relayTunnelStream.ts';

export interface PlayerRelayConfig {
  relayUrl: string;
  roomId: string;
  playerToken: string;
  hostPort: number;
  hostFingerprint: string;
}

function makeEndpoint(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'wss:' || !url.hostname || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('Enter the relay origin as wss://relay.example.com without a path, credentials or query.');
  }
  if (!url.port) url.port = '443';
  url.pathname = '/player';
  return url.toString();
}

function validate(config: PlayerRelayConfig): void {
  if (!/^[a-f0-9]{32}$/.test(config.roomId)) throw new Error('Relay room ID must contain 32 lowercase hexadecimal characters.');
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(config.playerToken)) throw new Error('Relay player token is invalid.');
  if (!Number.isInteger(config.hostPort) || config.hostPort < 1 || config.hostPort > 65535) throw new Error('GM host port is invalid.');
  normalizeCertificateFingerprint(config.hostFingerprint);
}

function send(peer: PinnedTlsWebSocketClient, type: string, payload: Record<string, unknown>): void {
  peer.send(JSON.stringify({ protocol: 1, type, messageId: randomUUID(), sentAt: Date.now(), payload }));
}

async function waitForRelayStream(peer: PinnedTlsWebSocketClient, roomId: string, playerToken: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error, streamId?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      peer.removeEventListener('message', onMessage);
      peer.removeEventListener('close', onClose);
      if (error) reject(error); else resolve(streamId!);
    };
    const onMessage = (event: { data?: unknown }): void => {
      if (typeof event.data !== 'string') return;
      let message: any;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message?.protocol !== 1 || !message.payload) return;
      if (message.type === 'relay.rejected') {
        finish(new Error(typeof message.payload.reason === 'string' ? message.payload.reason : 'The relay rejected the player connection.'));
      } else if (message.type === 'relay.stream.ready' && typeof message.payload.streamId === 'string') {
        finish(undefined, message.payload.streamId);
      }
    };
    const onClose = (): void => finish(new Error('The relay closed before opening the player tunnel.'));
    const timeout = setTimeout(() => finish(new Error('Timed out waiting for the GM relay agent.')), timeoutMs);
    peer.addEventListener('message', onMessage);
    peer.addEventListener('close', onClose, { once: true });
    try { send(peer, 'relay.player.open', { roomId, playerToken }); }
    catch (error) { finish(error instanceof Error ? error : new Error('Could not open the relay stream.')); }
  });
}

/** Opens the public relay connection, then places the existing pinned GM TLS +
 * WebSocket client inside an opaque byte tunnel. The relay never sees DRT JSON. */
export async function createPlayerRelaySocket(
  config: PlayerRelayConfig,
  socketFactory: (url: string, fingerprint: string | null, timeoutMs?: number, transport?: import('node:stream').Duplex) => PinnedTlsWebSocketClient = (url, fingerprint, timeout, transport) => new PinnedTlsWebSocketClient(url, fingerprint, timeout, transport),
): Promise<PinnedTlsWebSocketClient> {
  validate(config);
  const relayPeer = socketFactory(makeEndpoint(config.relayUrl), null);
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) { settled = true; relayPeer.close(); reject(new Error('Timed out connecting to the relay.')); }
      }, 12_000);
      relayPeer.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      relayPeer.addEventListener('error', (event) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(event.error instanceof Error ? event.error : new Error(event.message || 'Could not connect to the relay.'));
      }, { once: true });
    });
    const streamId = await waitForRelayStream(relayPeer, config.roomId, config.playerToken, 20_000);
    const tunnel = new RelayTunnelStream(relayPeer, streamId, 'player');
    const hostUrl = `wss://127.0.0.1:${config.hostPort}/ws`;
    const hostSocket = socketFactory(hostUrl, config.hostFingerprint, 15_000, tunnel);
    const heartbeat = setInterval(() => {
      if (relayPeer.readyState === PinnedTlsWebSocketClient.OPEN) {
        try { send(relayPeer, 'relay.heartbeat', {}); } catch { relayPeer.close(1011, 'Relay heartbeat failed'); }
      }
    }, 25_000);
    hostSocket.addEventListener('close', () => {
      clearInterval(heartbeat);
      relayPeer.close(1000, 'Player host tunnel closed');
    }, { once: true });
    hostSocket.addEventListener('error', () => {
      clearInterval(heartbeat);
      // Let every consumer observe the original pinned-TLS failure before
      // tearing down the outer relay socket (which also closes the host tunnel).
      queueMicrotask(() => relayPeer.close(1011, 'GM TLS tunnel failed'));
    }, { once: true });
    relayPeer.addEventListener('close', () => {
      clearInterval(heartbeat);
      if (hostSocket.readyState < PinnedTlsWebSocketClient.CLOSING) hostSocket.close(1012, 'Relay connection lost');
    }, { once: true });
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) { settled = true; hostSocket.close(); reject(new Error('Timed out establishing the pinned TLS connection to the GM through the relay.')); }
      }, 18_000);
      hostSocket.addEventListener('open', () => {
        if (settled) return;
        settled = true; clearTimeout(timeout); resolve();
      }, { once: true });
      hostSocket.addEventListener('error', (event) => {
        if (settled) return;
        settled = true; clearTimeout(timeout);
        reject(event.error instanceof Error ? event.error : new Error(event.message || 'The GM TLS tunnel could not be established.'));
      }, { once: true });
      hostSocket.addEventListener('close', () => {
        if (!settled) { settled = true; clearTimeout(timeout); reject(new Error('The GM closed the relayed TLS tunnel before the session opened.')); }
      }, { once: true });
      if (hostSocket.readyState === PinnedTlsWebSocketClient.OPEN && !settled) { settled = true; clearTimeout(timeout); resolve(); }
    });
    return hostSocket;
  } catch (error) {
    relayPeer.close(1011, 'Could not establish the GM tunnel');
    throw error;
  }
}
