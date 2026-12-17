import Decimal from 'decimal.js';

Decimal.set({
  precision: 20,
  rounding: Decimal.ROUND_HALF_UP,
});

export type DecimalInput = Decimal.Value | { toString(): string };

export function d(value: DecimalInput): Decimal {
  if (value instanceof Decimal) {
    return value;
  }
  if (typeof value === 'object' && value !== null && 'toString' in value) {
    return new Decimal(value.toString());
  }
  return new Decimal(value);
}

export function round2(value: DecimalInput): Decimal {
  return d(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function moneyStr(value: DecimalInput): string {
  return round2(value).toFixed(2);
}

export function moneyNum(value: DecimalInput): number {
  return round2(value).toNumber();
}

export function sumMoney(values: DecimalInput[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(d(v)), new Decimal(0));
}

export function percentOf(amount: DecimalInput, percent: DecimalInput): Decimal {
  return round2(d(amount).mul(d(percent)).div(100));
}

export function maxZero(value: DecimalInput): Decimal {
  const val = d(value);
  return val.isNegative() ? new Decimal(0) : val;
}

