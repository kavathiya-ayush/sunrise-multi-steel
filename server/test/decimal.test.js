import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, format, mul, div, money, fmtMoney, percentOf, QTY, MONEY, COST } from '../src/utils/decimal.js';
import { toBaseQty } from '../src/utils/units.js';

test('parse and format round-trip without float error', () => {
  assert.equal(fmtMoney(money('0.1') + money('0.2')), '0.30');
  assert.equal(format(parse('12.34567', 4), 4), '12.3457');
  assert.equal(format(parse('-2.005', 2), 2), '-2.01');
  assert.equal(format(parse('7', 2), 2), '7.00');
  assert.throws(() => parse('1e5', 2));
});

test('quantity x rate gives exact rupees', () => {
  // 12.345 MT x 41,250.50 = 509,237.42 (rounded)
  assert.equal(format(mul(parse('12.345', QTY), QTY, money('41250.50'), MONEY, MONEY), MONEY), '509237.42');
});

test('weighted average cost', () => {
  const value = money('150000'), q = parse('3', QTY);
  assert.equal(format(div(value, MONEY, q, QTY, COST), COST), '50000.0000');
});

test('percent of amount', () => {
  assert.equal(fmtMoney(percentOf(money('1000'), '18')), '180.00');
  assert.equal(fmtMoney(percentOf(money('333.33'), '2.5')), '8.33');
});

test('unit conversion', () => {
  assert.equal(format(toBaseQty('2.5', 'MT', 'KG'), QTY), '2500.0000');
  assert.equal(format(toBaseQty('750', 'KG', 'MT'), QTY), '0.7500');
  assert.throws(() => toBaseQty('5', 'Litre', 'KG'), /cannot be converted/);
});
