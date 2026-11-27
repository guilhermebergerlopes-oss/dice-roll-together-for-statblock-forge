/** Transport-neutral peer used by the authoritative GM session engine. */
export interface SessionPeer {
  readonly closed: boolean;
  onMessage(handler: (message: string) => void): void;
  onClose(handler: () => void): void;
  sendJson(value: unknown): boolean;
  close(code?: number, reason?: string): void;
}
