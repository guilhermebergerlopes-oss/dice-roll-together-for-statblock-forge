import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

const [migration, transport] = await Promise.all([
  read('SUPABASE-MIGRATION-SCHEMA-7-TEMPLATE-DOWNLOAD.sql'),
  read('src/cloud/supabaseRoomTransport.ts'),
]);

test('schema 7 migration enables template.package.request in both the inbox constraint and existing RPC', () => {
  assert.match(migration, /drop constraint if exists drt_room_inbox_message_type_check/i);
  assert.match(migration, /add constraint drt_room_inbox_message_type_check check[\s\S]*?'template\.package\.request'/i);
  assert.match(migration, /pg_get_functiondef\([\s\S]*?drt_send_player_message/i);
  assert.match(migration, /regexp_replace\([\s\S]*?template\.dice-set\.request[\s\S]*?template\.package\.request[\s\S]*?campaign\.return\.request/i);
  assert.match(migration, /schema_version', 7/);
  assert.match(migration, /grant execute on function public\.drt_send_player_message\(uuid, text, text, jsonb\) to authenticated/i);
  assert.doesNotMatch(migration, /ALTER TABLE v_existing ENABLE ROW LEVEL SECURITY/i);
});

test('Supabase Template download 4xx rejects the pending request with an actionable schema migration message instead of retrying forever', () => {
  assert.match(transport, /args\.p_message_type === 'template\.package\.request'/);
  assert.match(transport, /SUPABASE-MIGRATION-SCHEMA-7-TEMPLATE-DOWNLOAD\.sql/);
  assert.match(transport, /permanentTemplatePackageRequestFailure/);
  assert.match(transport, /removeSupabasePlayerOutboxItem\(item\.roomId, item\.messageId\)/);
  assert.match(transport, /code: permanent\.code/);
});
