import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('shared player and formula modules do not statically import Node-only builtins', async () => {
  const files = [
    'src/client/playerSessionClient.ts',
    'src/core/formula/roller.ts',
    'src/campaigns/model.ts',
    'src/campaigns/joinCode.ts',
    'src/rest/workspace.ts',
    'src/integration/statblock-forge/templateContracts.ts',
    'src/security/characterVerificationChallenge.ts',
    'src/server/verification/verifiedCharacterProfiles.ts',
    'src/views/DiceTogetherView.ts',
  ];
  for (const file of files) {
    const source = await read(file);
    assert.doesNotMatch(source, /\bfrom\s*['"](?:node:|electron|node:crypto|node:buffer|node:stream|node:tls|node:net)/, `${file} must not statically import Node-only modules`);
  }
});

test('pinned TLS transport is loaded only when Desktop uses a direct WSS host', async () => {
  const source = await read('src/client/playerSessionClient.ts');
  assert.match(source, /await import\('\.\/pinnedTlsWebSocket\.ts'\)/);
  assert.match(source, /Direct LAN\/TLS connections are available only on Obsidian Desktop/);
  assert.doesNotMatch(source, /from ['"]\.\/pinnedTlsWebSocket\.ts['"]/);
  assert.doesNotMatch(source, /from ['"]\.\.\/security\/ephemeralTlsIdentity\.ts['"]/);
});

test('Mobile is advertised only when the runtime import graph has no static Node or Electron builtins', async () => {
  const manifest = JSON.parse(await read('manifest.json'));
  assert.equal(manifest.isDesktopOnly, false);
  const visited = new Set();
  const visit = async (relativePath) => {
    if (visited.has(relativePath)) return;
    visited.add(relativePath);
    const source = await readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8');
    const imports = [...source.matchAll(/^\s*import\s+(?!type\b)[\s\S]*?\sfrom\s*['\"]([^'\"]+)['\"];?/gm)];
    for (const match of imports) {
      const specifier = match[1];
      assert.doesNotMatch(specifier, /^(?:node:|electron$)/, `${relativePath} must not statically import ${specifier}`);
      if (!specifier.startsWith('.')) continue;
      const base = new URL(specifier, new URL(`../${relativePath}`, import.meta.url));
      const candidates = [base.href, `${base.href}.ts`, `${base.href}.tsx`, `${base.href}/index.ts`];
      let resolved = null;
      for (const candidate of candidates) {
        try { await readFile(new URL(candidate)); resolved = candidate; break; } catch { /* try the next TypeScript extension */ }
      }
      if (resolved) {
        const root = new URL('../', import.meta.url);
        visitPathQueue.push(new URL(resolved).href.slice(root.href.length));
      }
    }
  };
  const visitPathQueue = ['main.ts'];
  while (visitPathQueue.length) {
    const next = visitPathQueue.shift();
    if (next && !visited.has(next)) await visit(next);
  }
});
