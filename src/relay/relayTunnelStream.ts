import { Duplex } from 'node:stream';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';

export interface RelaySocketLike {
  readonly readyState: number;
  readonly bufferedAmount?: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'message' | 'close' | 'error', callback: (event: any) => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'message' | 'close' | 'error', callback: (event: any) => void): void;
}

const MAX_CHUNK_BYTES = 6 * 1024;
const MAX_BUFFERED_BYTES = 256 * 1024;
const MAX_INBOUND_QUEUE_BYTES = 512 * 1024;

function envelope(type: string, payload: Record<string, unknown>): string {
  return JSON.stringify({ protocol: 1, type, messageId: randomUUID(), sentAt: Date.now(), payload });
}

function decodeChunk(value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > Math.ceil(MAX_CHUNK_BYTES * 4 / 3) + 8) return null;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length === 0 || decoded.length > MAX_CHUNK_BYTES || decoded.toString('base64') !== value) return null;
  return decoded;
}

/**
 * Presents one opaque relay stream as a Node Duplex byte stream. The bytes are
 * intended to be the inner TLS session between a player and the GM host; this
 * class and the relay never parse DRT application messages.
 */
export class RelayTunnelStream extends Duplex {
  private ended = false;
  private readPaused = false;
  private remoteEnded = false;
  private readonly inboundQueue: Buffer[] = [];
  private inboundQueueBytes = 0;
  private readonly peer: RelaySocketLike;
  readonly streamId: string;
  private readonly role: 'agent' | 'player';
  private readonly onMessage = (event: { data?: unknown }): void => {
    if (this.destroyed || typeof event.data !== 'string') return;
    let message: any;
    try { message = JSON.parse(event.data); } catch { return; }
    if (!message || message.protocol !== 1 || !message.payload || typeof message.payload !== 'object') return;
    const payload = message.payload as Record<string, unknown>;
    if (payload.streamId !== this.streamId) return;
    if (message.type === 'relay.stream.data') {
      const chunk = decodeChunk(payload.data);
      if (!chunk) { this.destroy(new Error('The relay sent an invalid or oversized tunnel chunk.')); return; }
      if (this.readPaused) {
        if (this.inboundQueueBytes + chunk.length > MAX_INBOUND_QUEUE_BYTES) {
          this.destroy(new Error('The relay tunnel exceeded the bounded inbound queue.'));
          return;
        }
        this.inboundQueue.push(chunk);
        this.inboundQueueBytes += chunk.length;
      } else if (!this.push(chunk)) {
        this.readPaused = true;
      }
    } else if (message.type === 'relay.stream.closed') {
      this.ended = true;
      this.remoteEnded = true;
      if (!this.readPaused && this.inboundQueue.length === 0) this.push(null);
      if (!this.writableEnded) this.end();
    }
  };
  private readonly onPeerClose = (): void => {
    this.ended = true;
    this.destroy(new Error('The relay connection closed.'));
  };
  private readonly onPeerError = (event: { error?: unknown; message?: string }): void => {
    const error = event.error instanceof Error ? event.error : new Error(event.message || 'Relay connection failed.');
    this.destroy(error);
  };

  constructor(peer: RelaySocketLike, streamId: string, role: 'agent' | 'player') {
    super({ allowHalfOpen: false, readableHighWaterMark: 64 * 1024, writableHighWaterMark: 64 * 1024 });
    if (!streamId || streamId.length > 100) throw new Error('Invalid relay stream identifier.');
    this.peer = peer;
    this.streamId = streamId;
    this.role = role;
    peer.addEventListener('message', this.onMessage);
    peer.addEventListener('close', this.onPeerClose, { once: true });
    peer.addEventListener('error', this.onPeerError);
  }

  override _read(): void {
    this.readPaused = false;
    while (this.inboundQueue.length > 0) {
      const chunk = this.inboundQueue.shift()!;
      this.inboundQueueBytes -= chunk.length;
      if (!this.push(chunk)) {
        this.readPaused = true;
        return;
      }
    }
    if (this.remoteEnded) this.push(null);
  }

  override _write(chunk: Buffer | string, encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    if (this.ended || this.peer.readyState !== 1) {
      callback(new Error('The relay tunnel is not open.'));
      return;
    }
    const source = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
    if (source.length === 0) { callback(); return; }
    if ((this.peer.bufferedAmount ?? 0) > MAX_BUFFERED_BYTES) {
      callback(new Error('The relay connection is backpressured.'));
      return;
    }
    try {
      for (let offset = 0; offset < source.length; offset += MAX_CHUNK_BYTES) {
        const data = source.subarray(offset, Math.min(source.length, offset + MAX_CHUNK_BYTES)).toString('base64');
        const payload: Record<string, unknown> = { streamId: this.streamId, data };
        this.peer.send(envelope('relay.stream.data', payload));
      }
      callback();
    } catch (error) {
      callback(error instanceof Error ? error : new Error('Could not forward tunnel bytes through the relay.'));
    }
  }

  override _final(callback: (error?: Error | null) => void): void {
    this.sendClose();
    callback();
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    this.sendClose();
    this.inboundQueue.length = 0;
    this.inboundQueueBytes = 0;
    this.peer.removeEventListener('message', this.onMessage);
    this.peer.removeEventListener('close', this.onPeerClose);
    this.peer.removeEventListener('error', this.onPeerError);
    callback(error);
  }

  private sendClose(): void {
    if (this.ended) return;
    this.ended = true;
    if (this.peer.readyState === 1) {
      try { this.peer.send(envelope('relay.stream.close', { streamId: this.streamId, role: this.role })); } catch { /* The peer is already unavailable. */ }
    }
  }
}
