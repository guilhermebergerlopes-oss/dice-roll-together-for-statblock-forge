import type { LocalSessionServer, LocalSessionSnapshot } from '../server/localSessionServer.ts';

const EMPTY_SNAPSHOT: LocalSessionSnapshot = {
  running: false,
  sessionId: null,
  sessionCode: null,
  port: null,
  bindAddress: null,
  addresses: [],
  pending: [],
  players: [],
  maxPlayers: 0,
  recoveredFromDisk: false,
  persistenceError: null,
  tlsFingerprint: null,
  tlsIdentityPersistent: false,
};

function unavailable(): never {
  throw new Error('Hosting and LAN administration are available only in Obsidian Desktop. Join an online session to use Dice Roll Together on mobile.');
}

/** Read-only host facade used by the shared view when this device is a mobile player. */
export function createMobileHostServerStub(): LocalSessionServer {
  const stub = {
    running: false,
    getSnapshot: () => ({ ...EMPTY_SNAPSHOT }),
    getRollLog: () => [],
    getRestLog: () => [],
    getTrustedTemplateContracts: () => [],
    getCharacterProfileProposals: () => [],
    getApprovedCharacterProfiles: () => [],
    getRestStateProposals: () => [],
    getRestCharacterDirectory: () => [],
    getForOthersGrants: () => [],
    getPendingRestOperations: () => [],
    retryPendingRestDeliveries: () => ({ sent: 0, waiting: 0, blocked: 0 }),
    rejectJoin: unavailable,
    approveJoin: unavailable,
    removePlayer: unavailable,
    syncTrustedTemplateContracts: unavailable,
    approveCharacterProfile: unavailable,
    rejectCharacterProfile: unavailable,
    revokeCharacterProfile: unavailable,
    approveRestStateProposal: unavailable,
    rejectRestStateProposal: unavailable,
    setForOthersPermission: unavailable,
    rollDiceFieldAsGM: unavailable,
    rollForgeLinkAsGM: unavailable,
    start: unavailable,
    stop: async () => undefined,
  };
  return stub as unknown as LocalSessionServer;
}
