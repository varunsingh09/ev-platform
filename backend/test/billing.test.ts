import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeBill, financialYear, isInterState } from '../src/modules/billing.js';

const tariff = { ratePaisePerKwh: 1850, sessionFeePaise: 500, platformFeePaise: 100, gstBps: 1800 };
test('bill with fees and GST', () => {
  assert.deepEqual(computeBill(10_000, tariff), { energyPaise: 18_500, sessionFeePaise: 500, platformFeePaise: 100, taxablePaise: 19_100, cgstPaise: 1719, sgstPaise: 1719, igstPaise: 0, totalPaise: 22_538 });
  assert.equal(computeBill(10_000, tariff, true).igstPaise, 3438);
});
test('no energy, no charge', () => assert.equal(computeBill(0, tariff).totalPaise, 0));
test('inter-state only for customers registered elsewhere', () => {
  assert.equal(isInterState(null, '29'), false); assert.equal(isInterState('29ABCDE1234F1Z5', '29'), false); assert.equal(isInterState('27ABCDE1234F1Z5', '29'), true);
});
test('financial year turns on 1 April, Indian time', () => {
  assert.equal(financialYear(new Date('2027-03-31T18:29:59Z')), '2627'); assert.equal(financialYear(new Date('2027-03-31T18:30:00Z')), '2728');
});
