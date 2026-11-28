import type { CharacterVerificationProposalInput } from '../../server/verification/verifiedCharacterProfiles.ts';
import type { ForgeDiceFieldReferenceCandidates, StatblockForgeRollApiV3 } from './contracts.ts';
import { isOpaqueCharacterId } from '../../security/opaqueCharacterId.ts';
import { createCharacterVerificationSourceProof, type CharacterVerificationChallenge } from '../../security/characterVerificationChallenge.ts';

/**
 * Sends only an opaque character ID, the linked Template ID/fingerprint and the
 * numeric reference values required by the matching GM Template. Formula text
 * is deliberately omitted: the host loads formulas from its own Forge API.
 */
export async function createCharacterVerificationProposal(
  api: StatblockForgeRollApiV3,
  localCharacterId: string,
  publicCharacterId: string,
  challenge: CharacterVerificationChallenge,
): Promise<CharacterVerificationProposalInput> {
  if (!isOpaqueCharacterId(publicCharacterId)) throw new Error('A valid opaque character alias is required; local Forge paths cannot be shared.');
  const characters = await api.listCharacters();
  const character = characters.find((item) => item.id === localCharacterId);
  if (!character) throw new Error('The selected Statblock Forge character is no longer available.');
  const snapshot = await api.readCharacter(localCharacterId);
  if (!snapshot) throw new Error('The selected Forge character could not be read.');
  if (!snapshot.templateId || !/^[a-f0-9]{64}$/.test(snapshot.templateFingerprint ?? '')) {
    throw new Error('The linked Forge Template does not expose a valid execution identity. Update Statblock Forge to a release providing public Dice Roll Together API v3.');
  }
  const contract = await api.getTemplateRollContract(snapshot.templateId, { requireDiceSet: false });
  if (!contract || contract.fingerprint !== snapshot.templateFingerprint) {
    throw new Error('The linked Template changed while preparing the profile. Reload the character and try again.');
  }
  // Templates may contain editable `dice` Fields whose character Values hold a formula,
  // but no GM-configured Template diceFormula. Such Fields remain in the Template schema
  // and can be used in trust-mode rolls; they are not included in verified formula profiles.
  if (contract.diceFields.length > 64) throw new Error('This Template has more than 64 Dice Fields. Reduce the Template before submitting it.');

  const referenceValues: Record<string, number> = {};
  for (const field of contract.diceFields) {
    let prepared: ForgeDiceFieldReferenceCandidates | (Awaited<ReturnType<StatblockForgeRollApiV3['prepareDiceFieldRoll']>> & {}) | null;
    if (typeof api.collectDiceFieldReferenceCandidates === 'function') {
      prepared = await api.collectDiceFieldReferenceCandidates(localCharacterId, field.fieldKey);
    } else {
      // Compatibility path for older Forge API v3 builds. It can only return a
      // candidate snapshot when the whole formula resolves on the player machine.
      prepared = await api.prepareDiceFieldRoll(localCharacterId, field.fieldKey);
    }
    if (!prepared) throw new Error(`Forge could not read Dice Field ${field.fieldKey}. Reload the character and try again.`);
    if (prepared.templateId !== contract.templateId || prepared.templateFingerprint !== contract.fingerprint) {
      throw new Error('The character Template changed while its Dice Field values were being prepared. Reload and try again.');
    }
    if (prepared.originalFormula.trim() !== field.formula.trim()) {
      throw new Error(`Dice Field ${field.fieldKey} no longer matches its Template definition. Reload the character.`);
    }
    for (const reference of field.references) {
      const value = prepared.referenceValues[reference];
      // Candidate values are advisory. A blank, optional or currently unresolved
      // reference is left for the GM to enter from a trusted character sheet.
      if (!Number.isSafeInteger(value) || Math.abs(Number(value)) > 1_000_000_000) continue;
      const previous = referenceValues[reference];
      if (previous !== undefined && previous !== value) throw new Error(`Reference ${reference} resolved inconsistently across Dice Fields.`);
      referenceValues[reference] = value;
    }
  }

  const proposalCore = {
    version: 3 as const,
    characterId: publicCharacterId,
    characterName: character.name,
    sourceRevision: snapshot.revision,
    templateId: contract.templateId,
    templateFingerprint: contract.fingerprint,
    referenceValues,
  };
  const proposal: CharacterVerificationProposalInput = {
    ...proposalCore,
    sourceProof: createCharacterVerificationSourceProof(proposalCore, challenge),
  };
  if (new TextEncoder().encode(JSON.stringify(proposal)).length > 8 * 1024) {
    throw new Error('The Template-match profile exceeds the 8 KB verification limit.');
  }
  return proposal;
}
