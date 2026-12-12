import assert from 'node:assert/strict';
import { isUpdateSnoozed, makeUpdateSnooze, parseUpdateSnooze } from '../src/utils/updateSnooze';

const now = 1_000_000;
const snooze = makeUpdateSnooze('v1.0.6', now);
assert.equal(isUpdateSnoozed(snooze, 'v1.0.6', now + 1), true);
assert.equal(isUpdateSnoozed(snooze, 'v1.0.6', now + 31 * 60 * 1000), false);
assert.equal(isUpdateSnoozed(snooze, 'v1.0.7', now + 1), false);
assert.deepEqual(parseUpdateSnooze(JSON.stringify(snooze)), snooze);
assert.equal(parseUpdateSnooze('basura'), null);
console.log('update snooze ok');
