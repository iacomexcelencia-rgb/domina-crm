import { describe, expect, it } from 'vitest';

import {
  calculateLineSubtotalCents,
  parseDiscountBps,
  parseMoneyToCents,
  parseQuantityToMilli,
} from './money';

describe('commercial money helpers', () => {
  it('parses money without floating point drift', () => {
    expect(parseMoneyToCents('1.234,56')).toBeNull();
    expect(parseMoneyToCents('1234,56')).toBe(123456);
    expect(parseMoneyToCents('79.9')).toBe(7990);
    expect(parseMoneyToCents('-1')).toBeNull();
  });

  it('stores quantities in thousandths', () => {
    expect(parseQuantityToMilli('1')).toBe(1000);
    expect(parseQuantityToMilli('2,75')).toBe(2750);
    expect(parseQuantityToMilli('0')).toBeNull();
    expect(parseQuantityToMilli('1.2345')).toBeNull();
  });

  it('calculates the same deterministic subtotal used by Postgres', () => {
    expect(
      calculateLineSubtotalCents({
        unitPriceCents: 10_000,
        quantityMilli: 2500,
        discountBps: 1000,
      })
    ).toBe(22_500);
    expect(parseDiscountBps('12,5')).toBe(1250);
    expect(parseDiscountBps('100.01')).toBeNull();
  });
});
