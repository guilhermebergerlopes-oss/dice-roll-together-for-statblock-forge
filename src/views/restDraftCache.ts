export interface RestDraftCacheEntry {
  buttonId: string;
  definitionSignature: string;
}

/** Keep in-progress Rest choices while a view refreshes; reset only when its definition is stale. */
export function getOrCreateRestDraft<T extends RestDraftCacheEntry>(
  drafts: Map<string, T>,
  characterId: string,
  definitionSignature: string,
  validButtonIds: readonly string[],
  create: () => T,
): T {
  const current = drafts.get(characterId);
  if (current && current.definitionSignature === definitionSignature && validButtonIds.includes(current.buttonId)) {
    return current;
  }
  const replacement = create();
  drafts.set(characterId, replacement);
  return replacement;
}
