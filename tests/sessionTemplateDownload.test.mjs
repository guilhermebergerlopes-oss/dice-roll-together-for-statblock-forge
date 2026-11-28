import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const [protocol, server, client, view, translations, sql, transport] = await Promise.all([
  read('src/server/protocol/messages.ts'),
  read('src/server/localSessionServer.ts'),
  read('src/client/playerSessionClient.ts'),
  read('src/views/DiceTogetherView.ts'),
  read('src/i18n.ts'),
  read('src/cloud/supabaseSetupSql.ts'),
  read('src/cloud/supabaseRoomTransport.ts'),
]);

test('session Template packages use explicit request, header and chunk protocol messages', () => {
  assert.match(protocol, /ProtocolEnvelope<'template\.package\.request'/);
  assert.match(protocol, /ProtocolEnvelope<'template\.package\.start'/);
  assert.match(protocol, /ProtocolEnvelope<'template\.package\.chunk'/);
  assert.match(transport, /'template\.package\.request'/);
});

test('GM only exports Templates present in the trusted session catalog and rate-limits requests', () => {
  const handler = server.slice(server.indexOf('private async handleTemplatePackageRequest'), server.indexOf('private handleTemplateDiceSetRequest'));
  assert.ok(handler.indexOf('getTrustedTemplate(templateId)') >= 0);
  assert.ok(handler.indexOf('if (!trusted)') > handler.indexOf('getTrustedTemplate(templateId)'));
  assert.match(handler, /recent\.length >= 6/);
  assert.match(handler, /pkg\.templateFingerprint !== trusted\.fingerprint/);
  assert.match(handler, /MAX_SESSION_TEMPLATE_PACKAGE_BYTES/);
  assert.match(handler, /createHash\('sha256'\)/);
  assert.match(handler, /setTimeout\(resolve, 15\)/, 'chunk pacing should stay below the Supabase Realtime message-rate quota');
});

test('player verifies the GM session descriptor, chunk bounds, byte size and SHA-256 before resolving a package', () => {
  assert.match(client, /descriptor\.fingerprint/);
  assert.match(client, /payload\.chunkCount/);
  assert.match(client, /payload\.data\.length > 9_000/);
  assert.match(client, /bytes\.byteLength !== header\.sizeBytes/);
  assert.match(client, /crypto\.subtle\.digest\('SHA-256', bytes\)/);
  assert.match(client, /sha256 !== header\.sha256/);
});

test('player installation is permanent and replacement requires confirmation before writing', () => {
  assert.match(view, /inspectSessionTemplateInstall\(pkg\)/);
  assert.match(view, /if \(inspection\.status === 'conflict'\)/);
  assert.match(view, /confirmSessionTemplateOverwrite\(message\)/);
  assert.match(view, /if \(!accepted\)/);
  assert.match(view, /installSessionTemplatePackage\(pkg, overwrite\)/);
  assert.match(view, /Replace Template/);
  assert.match(view, /sessionTemplateDownloadStatus\.set\(templateId,/);
  assert.match(translations, /Template overwrite confirmation/);
  assert.match(translations, /Substituir Template/);
});

test('Supabase inbox schema allows authenticated player package requests and requires schema 7', () => {
  assert.match(sql, /'template\.package\.request'/);
  assert.match(sql, /schema_version integer not null default 7/);
  assert.match(sql, /jsonb_build_object\('schema_version', 7, 'status', 'ready'\)/);
});
