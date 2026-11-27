import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { TLSSocket } from 'node:tls';
import type { Duplex } from 'node:stream';
import { Buffer } from 'node:buffer';
import { normalizeCertificateFingerprint } from '../security/ephemeralTlsIdentity.ts';

const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE_BYTES = 128 * 1024;

type Listener = { callback: (event: any) => void; once: boolean };
type EventName = 'open' | 'message' | 'error' | 'close';

/** A small Node TLS + RFC 6455 client that verifies the server certificate by an
 * out-of-band SHA-256 pin before it sends the WebSocket upgrade or session secret. */
export class PinnedTlsWebSocketClient {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = PinnedTlsWebSocketClient.CONNECTING;
  private readonly listeners = new Map<EventName, Listener[]>();
  private readonly socket: TLSSocket;
  private readonly expectedFingerprint: Buffer | null;
  private buffer = Buffer.alloc(0);
  private handshakeComplete = false;
  private expectedAccept = '';
  private fragmented: Buffer[] = [];
  private fragmentedBytes = 0;
  private closeNotified = false;
  private connectSettled = false;

  constructor(urlValue: string, expectedFingerprint: string | null, connectTimeoutMs = 10_000, transport?: Duplex) {
    const url = new URL(urlValue);
    if (url.protocol !== 'wss:' || !url.hostname) throw new Error('Secure WebSocket requires a wss:// URL.');
    if (!url.port && !transport) url.port = '443';
    if (!Number.isInteger(connectTimeoutMs) || connectTimeoutMs < 50 || connectTimeoutMs > 60_000) {
      throw new Error('TLS connection timeout must be between 50 ms and 60 seconds.');
    }
    this.expectedFingerprint = expectedFingerprint === null
      ? null
      : Buffer.from(normalizeCertificateFingerprint(expectedFingerprint).slice('sha256:'.length), 'hex');
    const tlsOptions = {
      ...(transport ? { socket: transport } : { host: url.hostname, port: Number(url.port) }),
      ...(isIP(url.hostname) ? {} : { servername: url.hostname }),
      rejectUnauthorized: this.expectedFingerprint === null,
      minVersion: 'TLSv1.2' as const,
    };
    this.socket = tlsConnect(tlsOptions);
    this.socket.setTimeout(connectTimeoutMs);
    this.socket.on('secureConnect', () => {
      try {
        const certificate = this.socket.getPeerCertificate(true);
        if (!certificate.raw) throw new Error('The TLS peer did not present a certificate.');
        if (this.expectedFingerprint) {
          const actual = createHash('sha256').update(certificate.raw).digest();
          if (!timingSafeEqual(actual, this.expectedFingerprint)) throw new Error('The GM host certificate fingerprint does not match. Verify the fingerprint with the GM; the connection was rejected.');
        } else if (!this.socket.authorized) {
          throw new Error(`The relay TLS certificate is not trusted: ${this.socket.authorizationError ?? 'unknown certificate error'}.`);
        }
        this.beginWebSocketHandshake(url);
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error('Could not verify the GM host certificate.'));
      }
    });
    this.socket.on('data', (chunk: Buffer) => this.consume(chunk));
    this.socket.on('timeout', () => this.fail(new Error('The secure connection timed out.')));
    this.socket.on('error', (error) => this.fail(error));
    this.socket.on('close', () => this.finishClose());
  }

  addEventListener(type: EventName, callback: (event: any) => void, options?: { once?: boolean }): void {
    const entries = this.listeners.get(type) ?? [];
    entries.push({ callback, once: options?.once === true });
    this.listeners.set(type, entries);
  }

  removeEventListener(type: EventName, callback: (event: any) => void): void {
    const entries = this.listeners.get(type) ?? [];
    this.listeners.set(type, entries.filter((entry) => entry.callback !== callback));
  }

  get bufferedAmount(): number { return this.socket.writableLength; }

  send(data: string): void {
    if (this.readyState !== PinnedTlsWebSocketClient.OPEN) throw new Error('The secure WebSocket is not open.');
    const payload = Buffer.from(data, 'utf8');
    if (payload.length > MAX_MESSAGE_BYTES) throw new Error('WebSocket message exceeds the size limit.');
    this.writeClientFrame(0x1, payload);
  }

  close(code = 1000, reason = ''): void {
    if (this.readyState >= PinnedTlsWebSocketClient.CLOSING) return;
    this.readyState = PinnedTlsWebSocketClient.CLOSING;
    if (this.handshakeComplete && !this.socket.destroyed) {
      const reasonBytes = Buffer.from(reason, 'utf8').subarray(0, 100);
      const payload = Buffer.allocUnsafe(2 + reasonBytes.length);
      payload.writeUInt16BE(code, 0);
      reasonBytes.copy(payload, 2);
      this.writeClientFrame(0x8, payload);
      this.socket.end();
    } else this.socket.destroy();
    this.finishClose();
  }

  private beginWebSocketHandshake(url: URL): void {
    const key = randomBytes(16).toString('base64');
    this.expectedAccept = createHash('sha1').update(key + WEBSOCKET_GUID).digest('base64');
    const host = url.port ? `${url.hostname.includes(':') ? `[${url.hostname}]` : url.hostname}:${url.port}` : url.hostname;
    const path = `${url.pathname || '/'}${url.search}`;
    this.socket.write([
      `GET ${path} HTTP/1.1`,
      `Host: ${host}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${key}`,
      'Sec-WebSocket-Version: 13',
      '\r\n',
    ].join('\r\n'));
  }

  private consume(chunk: Buffer): void {
    if (this.readyState === PinnedTlsWebSocketClient.CLOSED) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    if (!this.handshakeComplete) {
      const boundary = this.buffer.indexOf('\r\n\r\n');
      if (boundary < 0) {
        if (this.buffer.length > 8192) this.fail(new Error('The GM host sent oversized TLS handshake headers.'));
        return;
      }
      const rawHeaders = this.buffer.subarray(0, boundary).toString('latin1');
      this.buffer = this.buffer.subarray(boundary + 4);
      const lines = rawHeaders.split('\r\n');
      const status = lines.shift() ?? '';
      const headers = new Map<string, string>();
      for (const line of lines) {
        const separator = line.indexOf(':');
        if (separator > 0) headers.set(line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim());
      }
      if (!/^HTTP\/1\.1 101\b/.test(status)
        || headers.get('upgrade')?.toLowerCase() !== 'websocket'
        || !headers.get('connection')?.toLowerCase().split(/\s*,\s*/).includes('upgrade')
        || headers.get('sec-websocket-accept') !== this.expectedAccept) {
        this.fail(new Error('The GM host rejected the secure WebSocket handshake.'));
        return;
      }
      this.handshakeComplete = true;
      // The timeout protects only TLS/WebSocket establishment. An idle tabletop
      // session must remain open indefinitely unless the peer or user closes it.
      this.socket.setTimeout(0);
      this.readyState = PinnedTlsWebSocketClient.OPEN;
      this.settleConnect();
      this.dispatch('open', {});
    }
    this.consumeFrames();
  }

  private consumeFrames(): void {
    while (this.buffer.length >= 2 && this.readyState === PinnedTlsWebSocketClient.OPEN) {
      const first = this.buffer[0]!;
      const second = this.buffer[1]!;
      const fin = (first & 0x80) !== 0;
      const reserved = first & 0x70;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;
      if (reserved !== 0 || masked) { this.fail(new Error('Invalid server WebSocket frame.')); return; }
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2); offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        const wide = this.buffer.readBigUInt64BE(2);
        if (wide > BigInt(MAX_MESSAGE_BYTES)) { this.fail(new Error('The GM host message exceeds the size limit.')); return; }
        length = Number(wide); offset = 10;
      }
      if (length > MAX_MESSAGE_BYTES || (opcode >= 0x8 && (!fin || length > 125))) {
        this.fail(new Error('Invalid or oversized server WebSocket frame.')); return;
      }
      const frameLength = offset + length;
      if (this.buffer.length < frameLength) return;
      const payload = Buffer.from(this.buffer.subarray(offset, frameLength));
      this.buffer = this.buffer.subarray(frameLength);
      if (opcode === 0x8) {
        this.readyState = PinnedTlsWebSocketClient.CLOSING;
        if (!this.socket.destroyed) { this.writeClientFrame(0x8, payload.subarray(0, 125)); this.socket.end(); }
        this.finishClose(); return;
      }
      if (opcode === 0x9) { this.writeClientFrame(0xA, payload); continue; }
      if (opcode === 0xA) continue;
      if (opcode === 0x2) { this.fail(new Error('Binary WebSocket messages are not supported.')); return; }
      if (opcode === 0x1) {
        if (this.fragmented.length > 0) { this.fail(new Error('Unexpected WebSocket data frame.')); return; }
        if (fin) this.deliver(payload);
        else { this.fragmented = [payload]; this.fragmentedBytes = payload.length; }
        continue;
      }
      if (opcode === 0x0) {
        if (this.fragmented.length === 0) { this.fail(new Error('Unexpected WebSocket continuation frame.')); return; }
        this.fragmentedBytes += payload.length;
        if (this.fragmentedBytes > MAX_MESSAGE_BYTES) { this.fail(new Error('Fragmented WebSocket message exceeds the size limit.')); return; }
        this.fragmented.push(payload);
        if (fin) {
          const complete = Buffer.concat(this.fragmented, this.fragmentedBytes);
          this.fragmented = []; this.fragmentedBytes = 0; this.deliver(complete);
        }
        continue;
      }
      this.fail(new Error('Unsupported server WebSocket opcode.')); return;
    }
  }

  private deliver(payload: Buffer): void {
    try { this.dispatch('message', { data: new TextDecoder('utf-8', { fatal: true }).decode(payload) }); }
    catch { this.fail(new Error('The GM host sent invalid UTF-8.')); }
  }

  private writeClientFrame(opcode: number, payload: Buffer): void {
    if (this.socket.destroyed || !this.socket.writable) return;
    const mask = randomBytes(4);
    let header: Buffer;
    if (payload.length < 126) {
      header = Buffer.from([0x80 | opcode, 0x80 | payload.length]);
    } else if (payload.length <= 0xffff) {
      header = Buffer.allocUnsafe(4); header[0] = 0x80 | opcode; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2);
    } else {
      header = Buffer.allocUnsafe(10); header[0] = 0x80 | opcode; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    const masked = Buffer.from(payload);
    for (let index = 0; index < masked.length; index += 1) masked[index] ^= mask[index % 4]!;
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  private fail(error: Error): void {
    if (this.readyState === PinnedTlsWebSocketClient.CLOSED) return;
    this.dispatch('error', { error, message: error.message });
    this.readyState = PinnedTlsWebSocketClient.CLOSING;
    this.socket.destroy();
    this.finishClose();
  }

  private settleConnect(): void { this.connectSettled = true; }

  private finishClose(): void {
    if (this.closeNotified) return;
    this.closeNotified = true;
    this.readyState = PinnedTlsWebSocketClient.CLOSED;
    if (!this.connectSettled) this.dispatch('error', { error: new Error('The TLS WebSocket connection closed before opening.') });
    this.dispatch('close', {});
  }

  private dispatch(type: EventName, event: unknown): void {
    const entries = this.listeners.get(type) ?? [];
    for (const entry of [...entries]) {
      try { entry.callback(event); } catch { /* Listener failures must not break socket parsing. */ }
      if (entry.once) {
        const current = this.listeners.get(type) ?? [];
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
        this.listeners.set(type, current);
      }
    }
  }
}
