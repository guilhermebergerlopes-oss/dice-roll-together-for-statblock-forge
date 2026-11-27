import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { filterAndSortRollLog, getRollLogParticipants } from '../src/roll-log/filters.ts';

const entries = [
  { eventId: 'p-new', playerId: 'player-1', playerName: 'Alice', createdAt: 300 },
  { eventId: 'gm-old', playerId: 'gm', playerName: 'GM', createdAt: 100 },
  { eventId: 'p-old', playerId: 'player-2', playerName: 'Bob', createdAt: 200 },
  { eventId: 'gm-new', playerId: 'gm', playerName: 'GM', createdAt: 400 },
];

test('Roll Log offers the GM and distinct players as participant filters', () => {
  assert.deepEqual(getRollLogParticipants(entries), [
    { playerId: 'gm', playerName: 'GM' },
    { playerId: 'player-1', playerName: 'Alice' },
    { playerId: 'player-2', playerName: 'Bob' },
  ]);
});

test('Roll Log keeps the GM filter available even before the GM has rolled', () => {
  assert.deepEqual(getRollLogParticipants([{ playerId: 'player-1', playerName: 'Alice' }]), [
    { playerId: 'gm', playerName: 'GM' },
    { playerId: 'player-1', playerName: 'Alice' },
  ]);
});

test('Roll Log filters to one specific player without changing the source entries', () => {
  const result = filterAndSortRollLog(entries, 'player:player-2', 'newest');
  assert.deepEqual(result.map((entry) => entry.eventId), ['p-old']);
  assert.equal(entries.length, 4);
});

test('Roll Log can filter to GM rolls only', () => {
  assert.deepEqual(filterAndSortRollLog(entries, 'gm', 'newest').map((entry) => entry.eventId), ['gm-new', 'gm-old']);
});

test('Roll Log sorts newest first and oldest first', () => {
  assert.deepEqual(filterAndSortRollLog(entries, 'all', 'newest').map((entry) => entry.eventId), ['gm-new', 'p-new', 'p-old', 'gm-old']);
  assert.deepEqual(filterAndSortRollLog(entries, 'all', 'oldest').map((entry) => entry.eventId), ['gm-old', 'p-old', 'p-new', 'gm-new']);
});

test('Roll Log includes participant and time filters in the UI with both translations', async () => {
  const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  const i18n = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.match(view, /fieldLabel\(t\('Participant'/);
  assert.match(view, /fieldLabel\(t\('Sort by time'/);
  assert.match(view, /option\('newest'/);
  assert.match(view, /option\('oldest'/);
  for (const key of ['Participant', 'All participants', 'Sort by time', 'Newest first', 'Oldest first', 'No log entries match these filters.']) {
    assert.match(i18n, new RegExp(`'${key.replace(/[.*+?^${}()|[\\]\\]/g, '\\\\$&')}': \\{ en:`));
  }
});

test('Roll Log participant IDs distinguish players who share the same display name', () => {
  const participants = getRollLogParticipants([
    { playerId: 'player-a', playerName: 'Alex' },
    { playerId: 'player-b', playerName: 'Alex' },
  ]);
  assert.equal(participants.filter((participant) => participant.playerName === 'Alex').length, 2);
  assert.deepEqual(
    filterAndSortRollLog([
      { ...entries[0], playerId: 'player-a' },
      { ...entries[0], eventId: 'other', playerId: 'player-b' },
    ], 'player:player-a', 'newest').map((entry) => entry.playerId),
    ['player-a'],
  );
});
