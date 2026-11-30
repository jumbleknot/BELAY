// The pull request title marker (feature 020, moved to a library by 023): read by the close on merge and by the
// guard in forge-pr.mjs open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleMarker } from '../lib/title-marker.mjs';

test('023: the marker is the end of the title, ignoring case and surrounding spaces', () => {
  assert.equal(titleMarker('Feature 1 [Full Feature]'), 'full');
  assert.equal(titleMarker('x [partial FEATURE]  '), 'partial');
  assert.equal(titleMarker('[Partial Feature] then words'), 'none');
  assert.equal(titleMarker(''), 'none');
  assert.equal(titleMarker(undefined), 'none');
});
