import type { StatblockForgeRollApiV3, ForgeTemplateRollDescriptor } from './contracts.ts';
import { diagnoseForgeTemplateRollContract, isForgeTemplateRollContract, type ForgeTemplateRollContract } from './templateContracts.ts';

export const TEMPLATE_DESCRIPTOR_PAGE_SIZE = 100;
export const MAX_TEMPLATE_DESCRIPTORS = 5_000;
export const MAX_SESSION_TEMPLATE_COUNT = 32;
export const MAX_SESSION_TEMPLATE_CONTRACT_BYTES = 2 * 1024 * 1024;

function isDescriptor(value: unknown): value is ForgeTemplateRollDescriptor {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.templateId === 'string' && item.templateId.length <= 128
    && typeof item.templateName === 'string' && item.templateName.trim().length > 0 && item.templateName.length <= 120
    && Number.isInteger(item.diceFieldCount) && Number(item.diceFieldCount) >= 0 && Number(item.diceFieldCount) <= 5_000
    && typeof item.duplicateId === 'boolean' && typeof item.valid === 'boolean'
    && (item.valid ? item.templateId.trim().length > 0 : item.templateId === '');
}

/** Loads only lightweight descriptors, using bounded pages rather than full execution contracts. */
export async function listAllTemplateRollContractDescriptors(
  api: StatblockForgeRollApiV3,
): Promise<ForgeTemplateRollDescriptor[]> {
  const listDescriptors = api.listTemplateRollContractDescriptors;
  if (typeof listDescriptors !== 'function') {
    throw new Error('Session Template selection requires Statblock Forge 0.6.0 or newer. The installed Forge exposes API v3 but not paginated Template descriptors.');
  }
  const result: ForgeTemplateRollDescriptor[] = [];
  let offset = 0;
  let expectedTotal: number | null = null;
  while (expectedTotal === null || offset < expectedTotal) {
    const page = await listDescriptors.call(api, { offset, limit: TEMPLATE_DESCRIPTOR_PAGE_SIZE });
    if (!page || page.offset !== offset || page.limit !== TEMPLATE_DESCRIPTOR_PAGE_SIZE
      || !Number.isInteger(page.total) || page.total < 0 || page.total > MAX_TEMPLATE_DESCRIPTORS
      || !Array.isArray(page.items) || page.items.length > TEMPLATE_DESCRIPTOR_PAGE_SIZE
      || !page.items.every(isDescriptor)) {
      throw new Error('Statblock Forge returned an invalid Template descriptor page. Update Forge to 0.6.0 or newer.');
    }
    if (expectedTotal !== null && expectedTotal !== page.total) throw new Error('The Forge Template catalog changed while it was being read. Refresh the list and try again.');
    expectedTotal = page.total;
    if (page.items.length === 0 && offset < expectedTotal) throw new Error('The Forge Template catalog returned an incomplete page. Refresh the list and try again.');
    result.push(...page.items);
    offset += page.items.length;
  }
  return result.sort((a, b) => a.templateName.localeCompare(b.templateName) || a.templateId.localeCompare(b.templateId));
}

/** Fetches full execution contracts only for the GM-selected Template IDs. */
export async function loadSelectedTemplateContracts(
  api: StatblockForgeRollApiV3,
  selectedTemplateIds: readonly string[],
): Promise<ForgeTemplateRollContract[]> {
  if (!Array.isArray(selectedTemplateIds) || selectedTemplateIds.length < 1 || selectedTemplateIds.length > MAX_SESSION_TEMPLATE_COUNT) {
    throw new Error(`Choose between 1 and ${MAX_SESSION_TEMPLATE_COUNT} Templates for this session.`);
  }
  const ids = [...selectedTemplateIds];
  if (ids.some((id) => typeof id !== 'string' || id.trim().length === 0 || id.length > 128)
    || new Set(ids).size !== ids.length) {
    throw new Error('The selected Template list is invalid or contains duplicate IDs.');
  }
  const descriptors = await listAllTemplateRollContractDescriptors(api);
  const byId = new Map<string, ForgeTemplateRollDescriptor[]>();
  for (const descriptor of descriptors.filter((item) => item.valid)) {
    const list = byId.get(descriptor.templateId) ?? [];
    list.push(descriptor);
    byId.set(descriptor.templateId, list);
  }
  const contracts: ForgeTemplateRollContract[] = [];
  let totalBytes = 0;
  for (const templateId of ids) {
    const matches = byId.get(templateId) ?? [];
    if (matches.length === 0) throw new Error(`Template ${templateId} is not present as a valid .forgetemplate in the GM Vault.`);
    if (matches.length !== 1 || matches[0].duplicateId) {
      throw new Error(`Template ${templateId} has a duplicate ID in the GM Vault and cannot be used in this session.`);
    }
    let rawContract: unknown;
    try {
      rawContract = await api.getTemplateRollContract(templateId);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Forge failed to build the execution contract for Template "${matches[0].templateName}" (${templateId}): ${detail}`);
    }
    if (!rawContract) {
      throw new Error(`Forge returned no execution contract for Template "${matches[0].templateName}" (${templateId}). Check that the installed Forge version exposes API v3 and that the Template is readable.`);
    }
    const contractIssues = diagnoseForgeTemplateRollContract(rawContract);
    if (contractIssues.length > 0 || !isForgeTemplateRollContract(rawContract)) {
      const detail = contractIssues.length > 0 ? contractIssues.join(' ') : 'The contract did not pass API v3 validation.';
      throw new Error(`Forge returned an invalid execution contract for Template "${matches[0].templateName}" (${templateId}): ${detail}`);
    }
    const contract = rawContract;
    if (contract.diceSetAvailable !== true) {
      throw new Error(`The GM must have the custom Set Dice JSON referenced by Template "${contract.templateName}" (${templateId}) installed and valid before enabling it for this session.`);
    }
    if (contract.templateId !== templateId) {
      throw new Error(`Forge returned Template ID "${contract.templateId}" when "${templateId}" was requested. Refresh the Template list and try again.`);
    }
    totalBytes += new TextEncoder().encode(JSON.stringify(contract)).length;
    if (totalBytes > MAX_SESSION_TEMPLATE_CONTRACT_BYTES) {
      throw new Error(`The selected Templates exceed the ${Math.round(MAX_SESSION_TEMPLATE_CONTRACT_BYTES / 1024)} KB session catalog limit. Select fewer or smaller Templates.`);
    }
    contracts.push(contract);
  }
  return contracts;
}
