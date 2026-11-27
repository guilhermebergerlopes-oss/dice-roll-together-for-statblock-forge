import { createConnection, type Socket } from 'node:net';
import { randomUUID } from 'node:crypto';
import { PinnedTlsWebSocketClient } from '../client/pinnedTlsWebSocket.ts';
import { RelayTunnelStream, type RelaySocketLike } from './relayTunnelStream.ts';

export interface RelayAgentConfig {
  relayUrl: string;
  roomId: string;
  agentToken: string;
  localHostPort: number;
}

export type RelayAgentStatus = 'stopped' | 'connecting' | 'connected' | 'reconnecting' | 'error';
export interface RelayAgentSnapshot { status: RelayAgentStatus; message: string | null; connectedAt: number | null; activeStreams: number; }

function relayEndpoint(value: string, path: '/agent' | '/player'): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'wss:' || !url.hostname || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('Enter the public relay origin as wss://relay.example.com (without a path, credentials or query).');
  }
  if (!url.port) url.port = '443';
  url.pathname = path;
  return url.toString();
}

function validateConfig(config: RelayAgentConfig): void {
  if (!/^[a-f0-9]{32}$/.test(config.roomId)) throw new Error('Relay room ID must contain 32 lowercase hexadecimal characters.');
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(config.agentToken)) throw new Error('Relay agent token is invalid.');
  if (!Number.isInteger(config.localHostPort) || config.localHostPort < 1 || config.localHostPort > 65535) throw new Error('The local GM host port is invalid.');
}

function send(peer: RelaySocketLike, type: string, payload: Record<string, unknown>): void {
  peer.send(JSON.stringify({ protocol: 1, type, messageId: randomUUID(), sentAt: Date.now(), payload }));
}

/** Maintains the GM's outbound relay connection and bridges each opaque stream to
 * the local HTTPS/WSS listener. The relay cannot decrypt the nested GM TLS link. */
export class RelayAgentClient {
  private peer: PinnedTlsWebSocketClient | null = null;
  private readonly config: RelayAgentConfig;
  private readonly onChange: (snapshot: RelayAgentSnapshot) => void;
  private readonly socketFactory: (url: string) => PinnedTlsWebSocketClient;
  private readonly streams = new Map<string, { socket: Socket; tunnel: RelayTunnelStream }>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private fatal = false;
  private attempt = 0;
  private status: RelayAgentSnapshot = { status: 'stopped', message: null, connectedAt: null, activeStreams: 0 };
  private readonly endpoint: string;

  constructor(
    config: RelayAgentConfig,
    onChange: (snapshot: RelayAgentSnapshot) => void = () => undefined,
    socketFactory: (url: string) => PinnedTlsWebSocketClient = (url) => new PinnedTlsWebSocketClient(url, null),
  ) {
    this.config = config;
    this.onChange = onChange;
    this.socketFactory = socketFactory;
    validateConfig(config);
    this.endpoint = relayEndpoint(config.relayUrl, '/agent');
  }

  getSnapshot(): RelayAgentSnapshot { return { ...this.status, activeStreams: this.streams.size }; }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.fatal = false;
    this.setStatus('connecting', null);
    try { await this.openAndRegister(); }
    catch (error) {
      this.started = false;
      this.setStatus('error', error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.started = false;
    this.fatal = true;
    if (this.retry) clearTimeout(this.retry);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.retry = null;
    this.heartbeat = null;
    for (const entry of this.streams.values()) { entry.socket.destroy(); entry.tunnel.destroy(); }
    this.streams.clear();
    this.peer?.close(1000, 'GM relay agent stopped');
    this.peer = null;
    this.setStatus('stopped', null);
  }

  private openAndRegister(): Promise<void> {
    return new Promise((resolve, reject) => {
      const peer = this.socketFactory(this.endpoint);
      this.peer = peer;
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) { settled = true; peer.close(); reject(new Error('Timed out connecting the GM relay agent.')); }
      }, 12_000);
      peer.addEventListener('open', () => {
        try { send(peer, 'relay.agent.register', { roomId: this.config.roomId, agentToken: this.config.agentToken }); }
        catch (error) { if (!settled) { settled = true; clearTimeout(timeout); reject(error instanceof Error ? error : new Error('Could not authenticate the GM relay agent.')); } }
      }, { once: true });
      peer.addEventListener('message', (event) => {
        let message: any;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message?.protocol !== 1 || !message.payload) return;
        if (message.type === 'relay.agent.ready') {
          this.attempt = 0;
          this.setStatus('connected', null);
          this.startHeartbeat(peer);
          if (!settled) { settled = true; clearTimeout(timeout); resolve(); }
        } else if (message.type === 'relay.rejected') {
          this.fatal = true;
          const reason = typeof message.payload.reason === 'string' ? message.payload.reason : 'The relay rejected the GM agent.';
          this.setStatus('error', reason);
          if (!settled) { settled = true; clearTimeout(timeout); reject(new Error(reason)); }
          peer.close(1008, 'Relay rejected agent');
        } else if (message.type === 'relay.stream.open' && typeof message.payload.streamId === 'string') {
          void this.openLocalStream(peer, message.payload.streamId);
        } else if (message.type === 'relay.stream.closed' && typeof message.payload.streamId === 'string') {
          this.closeLocalStream(message.payload.streamId);
        }
      });
      peer.addEventListener('error', (event) => {
        const error = event.error instanceof Error ? event.error : new Error(event.message || 'Relay connection error.');
        if (!settled) { settled = true; clearTimeout(timeout); reject(error); }
      });
      peer.addEventListener('close', () => {
        clearTimeout(timeout);
        if (this.peer === peer) this.peer = null;
        if (this.heartbeat) clearInterval(this.heartbeat);
        this.heartbeat = null;
        this.closeAllStreams();
            if (!settled) { settled = true; reject(new Error('The relay closed before the GM agent was registered.')); }
        if (this.started && !this.fatal) this.scheduleReconnect();
      });
    });
  }

  private startHeartbeat(peer: PinnedTlsWebSocketClient): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      if (peer.readyState === PinnedTlsWebSocketClient.OPEN) {
        try { send(peer, 'relay.heartbeat', {}); } catch { peer.close(1011, 'Heartbeat failed'); }
      }
    }, 25_000);
  }

  private scheduleReconnect(): void {
    if (this.retry || !this.started || this.fatal) return;
    this.attempt += 1;
    const delay = Math.min(30_000, 1_000 * (2 ** Math.min(this.attempt - 1, 5)));
    this.setStatus('reconnecting', `Relay disconnected. Reconnecting in ${Math.ceil(delay / 1000)} seconds.`);
    this.retry = setTimeout(() => {
      this.retry = null;
      if (!this.started || this.fatal) return;
      void this.openAndRegister().catch((error: unknown) => {
        this.setStatus('reconnecting', error instanceof Error ? error.message : String(error));
        this.scheduleReconnect();
      });
    }, delay);
  }

  private async openLocalStream(peer: PinnedTlsWebSocketClient, streamId: string): Promise<void> {
    if (!this.started || peer !== this.peer || peer.readyState !== PinnedTlsWebSocketClient.OPEN || this.streams.has(streamId)) return;
    const socket = createConnection({ host: '127.0.0.1', port: this.config.localHostPort });
    socket.setNoDelay(true);
    socket.once('error', () => {
      try { send(peer, 'relay.stream.close', { streamId }); } catch { /* Relay is unavailable. */ }
      this.closeLocalStream(streamId);
    });
    socket.once('connect', () => {
      if (!this.started || peer !== this.peer || peer.readyState !== PinnedTlsWebSocketClient.OPEN) { socket.destroy(); return; }
      const tunnel = new RelayTunnelStream(peer, streamId, 'agent');
      this.streams.set(streamId, { socket, tunnel });
      socket.pipe(tunnel).pipe(socket);
      tunnel.on('error', () => socket.destroy());
      socket.on('close', () => this.closeLocalStream(streamId, false));
      try { send(peer, 'relay.stream.accept', { streamId }); }
      catch { this.closeLocalStream(streamId); }
      this.setStatus('connected', null);
    });
  }

  private closeLocalStream(streamId: string, destroySocket = true): void {
    const entry = this.streams.get(streamId);
    if (!entry) return;
    this.streams.delete(streamId);
    if (destroySocket && !entry.socket.destroyed) entry.socket.destroy();
    if (!entry.tunnel.destroyed) entry.tunnel.destroy();
    this.setStatus(this.status.status, this.status.message);
  }

  private closeAllStreams(): void {
    for (const [id, entry] of this.streams) {
      this.streams.delete(id);
      entry.socket.destroy();
      entry.tunnel.destroy();
    }
    this.setStatus(this.status.status, this.status.message);
  }

  private setStatus(status: RelayAgentStatus, message: string | null): void {
    this.status = { status, message, connectedAt: status === 'connected' ? (this.status.connectedAt ?? Date.now()) : null, activeStreams: this.streams.size };
    try { this.onChange(this.getSnapshot()); } catch { /* UI listeners must not break relay state. */ }
  }
}
