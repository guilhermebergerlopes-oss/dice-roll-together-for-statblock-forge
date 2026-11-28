import type { RollVisibility, SharedRollLogEntry } from '../../roll-log/model.ts';
import type { SharedRestLogEntry } from '../../roll-log/restModel.ts';
import type { RemoteRestProfile } from '../../rest/remoteProfile.ts';
import type { RestChoicePick } from '../../rest/model.ts';
import type { RestCommitRequest } from '../../rest/transaction.ts';
import type { PreparedRemoteRest, CommittedRemoteRest, ForOthersParticipantDelivery } from '../rest/restSessionAuthority.ts';
import type { CharacterVerificationProposalInput, CharacterVerificationProposal, ApprovedCharacterProfile } from '../verification/verifiedCharacterProfiles.ts';
import type { CharacterVerificationChallenge } from '../../security/characterVerificationChallenge.ts';
import type { ManualDicePool, ManualDicePoolOptions } from '../../core/formula/dicePool.ts';

export const PROTOCOL_VERSION = 1;

export interface ProtocolEnvelope<TType extends string, TPayload> {
  protocol: 1;
  type: TType;
  messageId: string;
  sentAt: number;
  payload: TPayload;
}

export type ClientMessage =
  | ProtocolEnvelope<'session.join', { sessionCode: string; displayName: string; campaignReturnCode?: string }>
  | ProtocolEnvelope<'session.resume', { resumeToken: string; lastEventId?: string }>
  | ProtocolEnvelope<'dice.pool.request', { characterId: string; characterName?: string; label: string; dicePool: ManualDicePool; modifier?: number; options?: ManualDicePoolOptions; templateId?: string; templateFingerprint?: string; visibility: RollVisibility }>
  | ProtocolEnvelope<'template.dice-set.request', { templateId: string }>
  | ProtocolEnvelope<'template.package.request', { templateId: string }>
  | ProtocolEnvelope<'campaign.return.request', { code: string }>
  | ProtocolEnvelope<'dice.field.roll', { characterId: string; characterName: string; fieldKey: string; sourceRevision: string; templateId: string; templateFingerprint?: string; referenceValues: Record<string, number>; visibility: RollVisibility; linkFormula?: string; linkLabel?: string; prependTemplateDefaultDice?: boolean; requestedAdvantage?: 'advantage' | 'disadvantage' }>
  | ProtocolEnvelope<'character.profile.challenge.request', Record<string, never>>
  | ProtocolEnvelope<'character.profile.propose', { profile: CharacterVerificationProposalInput }>
  | ProtocolEnvelope<'rest.profile.sync', { profile: RemoteRestProfile }>
  | ProtocolEnvelope<'rest.for-others.targets.request', { sourceCharacterId: string }>
  | ProtocolEnvelope<'rest.request', {
    characterId: string;
    restButtonId: string;
    picks: RestChoicePick[];
    spends: Record<string, number>;
    expectedRevision: string;
    idempotencyKey: string;
  }>
  | ProtocolEnvelope<'rest.commit.ack', {
    idempotencyKey: string;
    characterId: string;
    success: boolean;
    updatedProfile?: RemoteRestProfile;
    reason?: string;
  }>
  | ProtocolEnvelope<'rest.for-others.commit.ack', {
    transactionId: string;
    parentIdempotencyKey: string;
    participantRole: 'source' | 'target';
    characterId: string;
    success: boolean;
    updatedProfile?: RemoteRestProfile;
    reason?: string;
  }>;

export type ServerMessage =
  | ProtocolEnvelope<'session.pending', { requestId: string }>
  | ProtocolEnvelope<'session.approved', { requestId?: string; playerId: string; resumeToken: string; role: 'gm' | 'player' | 'observer'; campaignRosterMember?: boolean; campaignRequiresCharacterApproval?: boolean; availableTemplates?: Array<{ templateId: string; templateName: string; fingerprint: string }> }>
  | ProtocolEnvelope<'session.rejected', { requestId?: string; reason: string }>
  | ProtocolEnvelope<'template.dice-set.response', { requestId: string; templateId: string; templateFingerprint: string; diceSet: import('../../integration/statblock-forge/templateContracts.ts').ForgeTemplateDiceSetContract }>
  | ProtocolEnvelope<'template.catalog.updated', { templates: Array<{ templateId: string; templateName: string; fingerprint: string }> }>
  | ProtocolEnvelope<'template.package.start', { requestId: string; templateId: string; templateName: string; fileName: string; templateFingerprint: string; sha256: string; sizeBytes: number; chunkCount: number }>
  | ProtocolEnvelope<'template.package.chunk', { requestId: string; index: number; data: string }>
  | ProtocolEnvelope<'campaign.return.accepted', { requestId: string; campaignId: string; campaignName: string; campaignPlayerId?: string; previousPlayerId?: string | null; playerName: string; campaignRosterMember?: boolean; campaignRequiresCharacterApproval?: boolean }>
  | ProtocolEnvelope<'player.connected', { playerId: string; displayName: string }>
  | ProtocolEnvelope<'player.disconnected', { playerId: string }>
  | ProtocolEnvelope<'rest.profile.synced', { requestId: string; characterId: string; revision: string }>
  | ProtocolEnvelope<'rest.approved.characters', { characterIds: string[] }>
  | ProtocolEnvelope<'rest.for-others.targets', { requestId: string; targets: Array<{ characterId: string; characterName: string; playerName: string }> }>
  | ProtocolEnvelope<'character.profile.challenge', { requestId: string; challenge: CharacterVerificationChallenge }>
  | ProtocolEnvelope<'character.profile.pending', { requestId: string; proposalId: string; characterId: string; characterName: string; fieldCount: number }>
  | ProtocolEnvelope<'character.profile.approved', { profile: Omit<ApprovedCharacterProfile, 'ownerPlayerId' | 'playerName'> }>
  | ProtocolEnvelope<'character.profile.rejected', { proposalId: string; characterId: string; reason?: string }>
  | ProtocolEnvelope<'rest.prepared', { prepared: PreparedRemoteRest }>
  | ProtocolEnvelope<'rest.committed', { requestId: string; committed: CommittedRemoteRest }>
  | ProtocolEnvelope<'rest.for-others.prepared', { delivery: ForOthersParticipantDelivery }>
  | ProtocolEnvelope<'rest.for-others.status', { transactionId: string; status: 'waiting' | 'blocked'; message: string }>
  | ProtocolEnvelope<'roll.accepted', { requestId: string; eventId: string; visibility: RollVisibility }>
  | ProtocolEnvelope<'roll.result', { entry: SharedRollLogEntry }>
  | ProtocolEnvelope<'request.rejected', { requestId: string; reason: string; code?: string }>;

export type RestCommitPayload = RestCommitRequest;
export type RestLogPayload = SharedRestLogEntry;
