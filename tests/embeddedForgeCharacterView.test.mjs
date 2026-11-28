import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const viewPath = new URL('../src/views/DiceTogetherView.ts', import.meta.url);
const contractsPath = new URL('../src/integration/statblock-forge/contracts.ts', import.meta.url);

// This cross-project test is run from the DRT source tree. The Forge API path is
// checked by release validation separately; keep the DRT contract/UI checks local.
test('connected players get an embedded character tab that can also show the locally selected unapproved sheet', async () => {
  const source = await readFile(viewPath, 'utf8');
  assert.match(source, /id: 'character' as const, label: t\('My character'/);
  assert.match(source, /getVerifiedCharacterProfiles\(\)/);
  assert.match(source, /getCharacterAlias\(character\.id\)/);
  assert.match(source, /templateFingerprint === profile\.templateFingerprint/);
  assert.match(source, /const explicitlySelected = character\.id === preferredLocalId/);
  assert.match(source, /if \(!profile && !explicitlySelected\) continue/);
  assert.match(source, /mountCharacterStatblock\(selected\.id, surfaceHost\)/);
  const renderMethod = source.slice(source.indexOf('private async renderPlayerCharacter'), source.indexOf('private async renderSession'));
  assert.doesNotMatch(renderMethod, /if \(approvedProfiles\.length === 0\)[\s\S]{0,300}?return;/);
  assert.match(renderMethod, /approved session authority is not required for local rendering|Viewing a local statblock must not depend on a remote GM approval/);
  assert.match(source, /disposePlayerCharacterMount\(\)/);
});

test('DRT public Forge contract exposes an optional disposable render handle', async () => {
  const source = await readFile(contractsPath, 'utf8');
  assert.match(source, /interface ForgeMountedStatblockViewHandle/);
  assert.match(source, /mountCharacterStatblock\?\(characterId: string, container: HTMLElement\)/);
});


test('Forge API discovery uses the public plugin getter and exposes precise compatibility diagnostics', async () => {
  const main = await readFile(new URL('../main.ts', import.meta.url), 'utf8');
  const view = await readFile(viewPath, 'utf8');
  const contracts = await readFile(contractsPath, 'utf8');
  assert.match(main, /pluginManager\.getPlugin\?\.\(STATBLOCK_FORGE_PLUGIN_ID\)/);
  assert.match(main, /pluginManager\.plugins\?\.\[STATBLOCK_FORGE_PLUGIN_ID\]/);
  assert.match(main, /does not expose getDiceRollTogetherApi/);
  assert.match(main, /missing API methods|API is incompatible/);
  assert.match(view, /getForgeApiDiagnostic\(\)/);
  assert.match(contracts, /getForgeApiCompatibilityIssues/);
});


test('Mobile character discovery tolerates device-local aliases only for a unique exact name and Template pair', async () => {
  const source = await readFile(viewPath, 'utf8');
  assert.match(source, /item\.characterId === alias && item\.templateId === snapshot\.templateId/);
  assert.match(source, /nameMatches\.length === 1/);
  assert.match(source, /matchedByName/);
  assert.match(source, /unique exact name \+ Template pair/);
});


test('embedded Forge renderer receives its own sized child host inside the DRT viewport frame', async () => {
  const source = await readFile(viewPath, 'utf8');
  const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const renderMethod = source.slice(source.indexOf('private async renderPlayerCharacter'), source.indexOf('private async renderSession'));
  assert.match(renderMethod, /const host = node\('div', 'drt-forge-character-host'\)/);
  assert.match(renderMethod, /const surfaceHost = node\('div', 'drt-forge-character-mount'\)/);
  assert.match(renderMethod, /host\.append\(surfaceHost\)/);
  assert.match(renderMethod, /mountCharacterStatblock\(selected\.id, surfaceHost\)/);
  assert.match(styles, /\.drt-forge-character-host > \.statblock-forge__render-host\s*\{[\s\S]*?height: 100%/);
  assert.match(styles, /\.drt-forge-character-host > \.statblock-forge__render-host > \.statblock-forge__render-view/);
});
