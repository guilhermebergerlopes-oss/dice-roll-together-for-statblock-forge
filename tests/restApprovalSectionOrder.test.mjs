import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');

test('pending character approval section is rendered after the available Rest options', () => {
  const start = source.indexOf('private async renderRest(');
  assert.notEqual(start, -1, 'Rest tab renderer should exist');
  const end = source.indexOf('private renderCharacterRest', start);
  assert.ok(end > start, 'Rest tab renderer should have a clear end');
  const renderRest = source.slice(start, end);

  const noApprovedState = renderRest.indexOf('if (eligibleCharacters.length === 0)');
  const restMount = renderRest.indexOf("const restMount = node('div', 'drt-rest-mount')");
  const loadedOptions = renderRest.indexOf('await loadSelected();', restMount);
  const approvalPanel = renderRest.indexOf('appendApprovalRequests();', loadedOptions);

  assert.ok(noApprovedState >= 0, 'empty approved roster state should remain handled');
  assert.ok(restMount > noApprovedState, 'Rest options mount should be created for approved characters');
  assert.ok(loadedOptions > restMount, 'available Rest options should load before approval section');
  assert.ok(approvalPanel > loadedOptions, 'approval requests should be appended after Rest options load');
  assert.equal(renderRest.indexOf('appendApprovalRequests();', restMount), approvalPanel,
    'there should be no earlier approval section rendered above the Rest options');
});

test('no-approved-character state still displays the approval workflow below its explanation', () => {
  const start = source.indexOf('private async renderRest(');
  const end = source.indexOf('private renderCharacterRest', start);
  const renderRest = source.slice(start, end);
  const noApprovedState = renderRest.indexOf('if (eligibleCharacters.length === 0)');
  const emptyMessage = renderRest.indexOf("root.append(makePanel(t('No GM-approved characters are available for Rest yet.'", noApprovedState);
  const approval = renderRest.indexOf('appendApprovalRequests();', emptyMessage);
  const returnIndex = renderRest.indexOf('return;', emptyMessage);
  assert.ok(emptyMessage > noApprovedState && approval > emptyMessage && returnIndex > approval,
    'pending character approvals should remain reachable when no approved Rest character exists');
});
