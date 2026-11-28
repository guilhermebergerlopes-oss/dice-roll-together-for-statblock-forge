import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Desktop-only server, TLS identity and relay are dynamically loaded after the mobile platform check', async () => {
  const main = await read('../main.ts');
  assert.match(main, /private readonly mobileRuntime = Platform\.isMobile/);
  assert.match(main, /this\.hostServer = createMobileHostServerStub\(\);\s*if \(!this\.mobileRuntime\) await this\.initializeDesktopHostServer\(\);/);
  assert.match(main, /await import\('\.\/src\/server\/localSessionServer\.ts'\)/);
  assert.match(main, /await import\('\.\/src\/security\/ephemeralTlsIdentity\.ts'\)/);
  assert.match(main, /await import\('\.\/src\/relay\/relayAgentClient\.ts'\)/);
  assert.match(main, /await import\('\.\/src\/relay\/playerRelayTunnel\.ts'\)/);
  assert.doesNotMatch(main, /^import\s+\{\s*(?:LocalSessionServer|RelayAgentClient|createEphemeralTlsIdentity|createPlayerRelaySocket)/m);
});

test('Mobile session storage does not unlock or persist legacy Node-based Supabase vault credentials', async () => {
  const main = await read('../main.ts');
  assert.match(main, /if \(!this\.mobileRuntime && this\.dataRepository\.hasSavedSupabaseAuthSession\(projectUrl\)\)/);
  assert.match(main, /if \(!this\.mobileRuntime && this\.supabaseVaultPassphrase\) await this\.dataRepository\.saveSupabaseAuthSession/);
});

test('Mobile player view defaults to Supabase and hides GM hosting controls', async () => {
  const view = await read('../src/views/DiceTogetherView.ts');
  assert.match(view, /if \(options\.isMobile\) \{ this\.sessionMode = 'join'; this\.joinViaSupabase = true; \}/);
  assert.match(view, /if \(this\.options\.isMobile\) \{ this\.sessionMode = 'join'; await this\.renderJoinSession\(root\); return; \}/);
  assert.match(view, /if \(this\.options\.isMobile\) \{[\s\S]*?this\.joinViaSupabase = true;[\s\S]*?this\.joinViaRelay = false;/);
});

test('Mobile host stub exposes inert read models and rejects no-op host actions', async () => {
  const stub = await read('../src/platform/mobileHostServerStub.ts');
  assert.match(stub, /running: false/);
  assert.match(stub, /getSnapshot: \(\) => \(\{ \.\.\.EMPTY_SNAPSHOT \}\)/);
  assert.match(stub, /function unavailable\(\): never/);
  assert.match(stub, /Hosting and LAN administration are available only in Obsidian Desktop/);
});


test('DRT manifest permits Mobile while its host server stays lazy Desktop-only', async () => {
  const manifest = JSON.parse(await read('../manifest.json'));
  const main = await read('../main.ts');
  assert.equal(manifest.isDesktopOnly, false);
  assert.match(main, /this\.hostServer = createMobileHostServerStub\(\);\s*if \(!this\.mobileRuntime\) await this\.initializeDesktopHostServer\(\);/);
  assert.match(main, /if \(this\.mobileRuntime\) throw new Error\('Hosting is available only in Obsidian Desktop/);
});
