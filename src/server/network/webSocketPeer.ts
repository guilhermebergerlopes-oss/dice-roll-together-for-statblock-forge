import type { Duplex } from 'node:stream';
import type { SessionPeer } from '../sessionPeer.ts';
import { Buffer } from 'node:buffer';

const MAX_MESSAGE_BYTES = 128 * 1024;
const textDecoder = new TextDecoder('utf-8', { fatal: true });

type MessageHandler = (message: string) => void;
type CloseHandler = () => void;

/** Minimal RFC 6455 server-side peer for small JSON control messages. */
export class WebSocketPeer implements SessionPeer {
  private buffer = Buffer.alloc(0);
  private fragmented: Buffer[] = [];
  private fragmentedBytes = 0;
  private isClosed = false;
  private closeNotified = false;
  private messageHandler: MessageHandler | null = null;
  private closeHandler: CloseHandler | null = null;
  private readonly socket: Duplex;

  constructor(socket: Duplex) {
    this.socket = socket;
    socket.on('data', (chunk: Buffer) => this.consume(chunk));
    socket.on('close', () => this.notifyClose());
    socket.on('end', () => this.notifyClose());
    socket.on('error', () => this.notifyClose());
  }

  onMessage(handler: MessageHandler): void {
    this.messageHandler = handler;
  }

  acceptInitialData(data: Buffer): void {
    if (data.length > 0) this.consume(data);
  }

  onClose(handler: CloseHandler): void {
    this.closeHandler = handler;
    if (this.isClosed) this.notifyClose();
  }

  get closed(): boolean {
    return this.isClosed || this.socket.destroyed;
  }

  sendJson(value: unknown): boolean {
    if (this.closed) return false;
    try {
      return this.sendFrame(0x1, Buffer.from(JSON.stringify(value), 'utf8'));
    } catch {
      return false;
    }
  }

  close(code = 1000, reason = ''): void {
    if (this.isClosed) return;
    const reasonBytes = Buffer.from(reason, 'utf8').subarray(0, 100);
    const payload = Buffer.allocUnsafe(2 + reasonBytes.length);
    payload.writeUInt16BE(code, 0);
    reasonBytes.copy(payload, 2);
    this.sendFrame(0x8, payload);
    this.isClosed = true;
    this.socket.end();
    this.notifyClose();
  }

  destroy(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.socket.destroy();
    this.notifyClose();
  }

  private consume(chunk: Buffer): void {
    if (this.isClosed) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2 && !this.isClosed) {
      const first = this.buffer[0]!;
      const second = this.buffer[1]!;
      const fin = (first & 0x80) !== 0;
      const reserved = first & 0x70;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;

      if (reserved !== 0 || !masked) {
        this.close(1002, 'Invalid WebSocket frame');
        return;
      }
      if (opcode >= 0x8 && !fin) {
        this.close(1002, 'Fragmented control frame');
        return;
      }

      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        const wideLength = this.buffer.readBigUInt64BE(2);
        if (wideLength > BigInt(MAX_MESSAGE_BYTES)) {
          this.close(1009, 'Message too large');
          return;
        }
        length = Number(wideLength);
        offset = 10;
      }

      if (length > MAX_MESSAGE_BYTES || (opcode >= 0x8 && length > 125)) {
        this.close(1009, 'Message too large');
        return;
      }
      const frameLength = offset + 4 + length;
      if (this.buffer.length < frameLength) {
        if (this.buffer.length > MAX_MESSAGE_BYTES + 14) this.close(1009, 'Message too large');
        return;
      }

      const mask = this.buffer.subarray(offset, offset + 4);
      const payload = Buffer.from(this.buffer.subarray(offset + 4, frameLength));
      this.buffer = this.buffer.subarray(frameLength);
      for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index % 4]!;

      this.processFrame(opcode, fin, payload);
    }
  }

  private processFrame(opcode: number, fin: boolean, payload: Buffer): void {
    if (opcode === 0x8) {
      if (!this.isClosed) {
        this.sendFrame(0x8, payload.subarray(0, 125));
        this.isClosed = true;
        this.socket.end();
      }
      this.notifyClose();
      return;
    }
    if (opcode === 0x9) {
      this.sendFrame(0xA, payload);
      return;
    }
    if (opcode === 0xA) return;

    if (opcode === 0x2) {
      this.close(1003, 'JSON text frames only');
      return;
    }
    if (opcode === 0x1) {
      if (this.fragmented.length > 0) {
        this.close(1002, 'Unexpected data frame');
        return;
      }
      if (fin) this.deliver(payload);
      else {
        this.fragmented = [payload];
        this.fragmentedBytes = payload.length;
      }
      return;
    }
    if (opcode === 0x0) {
      if (this.fragmented.length === 0) {
        this.close(1002, 'Unexpected continuation frame');
        return;
      }
      this.fragmentedBytes += payload.length;
      if (this.fragmentedBytes > MAX_MESSAGE_BYTES) {
        this.close(1009, 'Message too large');
        return;
      }
      this.fragmented.push(payload);
      if (fin) {
        const complete = Buffer.concat(this.fragmented, this.fragmentedBytes);
        this.fragmented = [];
        this.fragmentedBytes = 0;
        this.deliver(complete);
      }
      return;
    }
    this.close(1002, 'Unsupported WebSocket opcode');
  }

  private deliver(payload: Buffer): void {
    try {
      this.messageHandler?.(textDecoder.decode(payload));
    } catch {
      this.close(1007, 'Invalid UTF-8 or message handler error');
    }
  }

  private sendFrame(opcode: number, payload: Buffer): boolean {
    if (this.socket.destroyed || !this.socket.writable) return false;
    let header: Buffer;
    if (payload.length < 126) {
      header = Buffer.from([0x80 | opcode, payload.length]);
    } else if (payload.length <= 0xffff) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    return this.socket.write(Buffer.concat([header, payload]));
  }

  private notifyClose(): void {
    if (this.closeNotified) return;
    this.closeNotified = true;
    this.isClosed = true;
    this.closeHandler?.();
  }
}

export { MAX_MESSAGE_BYTES };
