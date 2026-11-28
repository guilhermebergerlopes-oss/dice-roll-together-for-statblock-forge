export interface GmDicePoolRefreshSignatureInput {
  sessionMode: 'host' | 'join';
  isMobile: boolean;
  language: string;
  hostRunning: boolean;
  sessionId: string | null;
  forgeAvailable: boolean;
  trustedTemplates: Array<{
    templateId: string;
    fingerprint: string;
    diceSetFingerprint: string;
    diceSetAvailable: boolean;
  }>;
}

/**
 * Only state that changes the GM dice-pool form belongs in this signature.
 * Host events such as player heartbeats, joins, roll-log entries, and relay
 * telemetry must not cause the form DOM to be rebuilt while the GM is editing.
 */
export function buildGmDicePoolRefreshSignature(input: GmDicePoolRefreshSignatureInput): string {
  const trustedTemplates = [...input.trustedTemplates]
    .map((item) => [item.templateId, item.fingerprint, item.diceSetFingerprint, item.diceSetAvailable] as const)
    .sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify({
    sessionMode: input.sessionMode,
    isMobile: input.isMobile,
    language: input.language,
    hostRunning: input.hostRunning,
    sessionId: input.sessionId,
    forgeAvailable: input.forgeAvailable,
    trustedTemplates,
  });
}
