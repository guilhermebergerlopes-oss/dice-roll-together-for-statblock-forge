export type VaultChangeKind = 'create' | 'modify' | 'delete' | 'rename';
export type RefreshTab = 'session' | 'rest' | 'log';

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '').toLocaleLowerCase();
}

/**
 * Decide whether a Vault change can affect the currently visible Forge UI.
 * Template files invalidate the GM selector; Markdown files refresh Rest only
 * when the file is a known Forge character, or when a character note is added,
 * removed or renamed and the character list may have changed.
 */
export function classifyVaultRefresh(
  paths: readonly (string | undefined)[],
  kind: VaultChangeKind,
  activeTab: RefreshTab,
  knownRestCharacterPaths: ReadonlySet<string>,
  restCharacterPathsComplete = true,
): { templateCatalogChanged: boolean; restDataChanged: boolean } {
  const normalized = paths.filter((path): path is string => typeof path === 'string' && path.length > 0)
    .map(normalizePath);
  const templateCatalogChanged = normalized.some((path) => path.endsWith('.forgetemplate'));
  const restDataChanged = activeTab === 'rest' && normalized.some((path) => {
    if (path.endsWith('.forgetemplate')) return true;
    if (!path.endsWith('.md')) return false;
    if (kind === 'create' || kind === 'delete' || kind === 'rename') return true;
    return !restCharacterPathsComplete || knownRestCharacterPaths.has(path);
  });
  return { templateCatalogChanged, restDataChanged };
}
