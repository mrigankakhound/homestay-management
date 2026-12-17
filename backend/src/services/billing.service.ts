import Decimal from 'decimal.js';
import dayjs from 'dayjs';
import {
  BookingType,
  ExtraFeeType,
  HourlyRoundingPolicy,
  NightlyPolicy,
  TaxCategory,
} from '@prisma/client';
import { d, maxZero, moneyNum, percentOf, round2, sumMoney } from '../utils/decimal';

export interface PricingSnapshotData {
  ratePlanId?: string;
  ratePlanName?: string;
  hourlyRate: string | number;
  nightlyRate: string | number;
  minHourlyDuration: number;
  hourlyGraceMinutes: number;
  additionalHourRate: string | number;
  hourlyRoundingPolicy: HourlyRoundingPolicy;
  nightlyPolicy: NightlyPolicy;
  standardCheckInTime: string;
  standardCheckOutTime: string;
  maxGuests: number;
  extraGuestCharge: string | number;
  earlyCheckInGraceMinutes: number;
  earlyCheckInFeeType: ExtraFeeType;
  earlyCheckInFee: string | number;
  lateCheckOutGraceMinutes: number;
  lateCheckOutFeeType: ExtraFeeType;
  lateCheckOutFee: string | number;
}

export interface ExtraStayChargeInput {
  id?: string;
  category: string;
  description: string;
  quantity: number | string;
  unitPrice: number | string;
  taxApplicable: boolean;
  totalAmount?: number | string;
}

export interface TaxRuleInput {
  taxCategory: TaxCategory;
  taxPercentage: number | string;
  cgstPercent?: number | string;
  sgstPercent?: number | string;
  sacCode?: string | null;
  minTariff?: number | string | null;
  maxTariff?: number | string | null;
}

export interface BillingComputationInput {
  bookingType: BookingType;
  checkInAt: Date;
  expectedCheckOutAt: Date;
  actualCheckOutAt: Date;
  adultsCount: number;
  childrenCount: number;
  pricing: PricingSnapshotData;
  overrideAmount?: number | string | null;
  discountAmount?: number | string | null;
  stayCharges?: ExtraStayChargeInput[];
  isGstRegistered: boolean;
  applyGstOnRoom: boolean;
  applyGstOnServices: boolean;
  taxRules: TaxRuleInput[];
}

export interface ComputedInvoiceLine {
  category: TaxCategory;
  description: string;
  sacCode: string | null;
  quantity: string;
  unitPrice: string;
  lineSubtotal: string;
  taxPercentage: string;
  cgstAmount: string;
  sgstAmount: string;
  taxAmount: string;
  totalAmount: string;
}

export interface BillingComputationResult {
  actualMinutes: number;
  billableUnits: string;
  billableUnitLabel: 'Hours' | 'Nights';
  baseRoomCharge: string;
  additionalHours: string;
  additionalHoursCharge: string;
  earlyCheckInCharge: string;
  lateCheckOutCharge: string;
  extraGuestCount: number;
  extraGuestChargeTotal: string;
  roomChargesGross: string;
  overrideApplied: boolean;
  roomChargesNetBeforeDiscount: string;
  extraChargesSubtotal: string;
  discountAmount: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  taxAmount: string;
  grandTotal: string;
  lines: ComputedInvoiceLine[];
}

function parseTimeOnDate(date: Date, timeHHmm: string): dayjs.Dayjs {
  const [hhStr, mmStr] = (timeHHmm || '11:00').split(':');
  const hh = Number.parseInt(hhStr, 10) || 0;
  const mm = Number.parseInt(mmStr, 10) || 0;
  return dayjs(date).hour(hh).minute(mm).second(0).millisecond(0);
}

function computeExtraFee(
  feeType: ExtraFeeType,
  configuredFee: Decimal,
  nightlyRate: Decimal,
  additionalHourRate: Decimal,
  minutesPastGrace: number,
): Decimal {
  if (minutesPastGrace <= 0 || feeType === 'NONE') {
    return new Decimal(0);
  }
  switch (feeType) {
    case 'FLAT':
      return round2(configuredFee);
    case 'HOURLY': {
      const hours = Math.ceil(minutesPastGrace / 60);
      const unitRate = configuredFee.gt(0) ? configuredFee : additionalHourRate;
      return round2(unitRate.mul(hours));
    }
    case 'HALF_DAY':
      return round2(nightlyRate.mul(0.5));
    case 'FULL_NIGHT':
      return round2(nightlyRate);
    default:
      return new Decimal(0);
  }
}

function splitGst(taxAmount: Decimal): { cgst: Decimal; sgst: Decimal } {
  const half = round2(taxAmount.div(2));
  const otherHalf = round2(taxAmount.minus(half));
  return { cgst: half, sgst: otherHalf };
}

function resolveTaxRule(
  category: TaxCategory,
  unitTariff: Decimal,
  taxRules: TaxRuleInput[],
): TaxRuleInput | undefined {
  const matching = taxRules.filter((r) => r.taxCategory === category);
  const slabMatch = matching.find((r) => {
    const minOk = r.minTariff === null || r.minTariff === undefined || unitTariff.gte(d(r.minTariff));
    const maxOk = r.maxTariff === null || r.maxTariff === undefined || unitTariff.lte(d(r.maxTariff));
    return minOk && maxOk;
  });
  if (slabMatch) return slabMatch;
  if (matching.length > 0) return matching[0];
  return taxRules.find((r) => r.taxCategory === 'GENERAL');
}

export function calculateStayBilling(input: BillingComputationInput): BillingComputationResult {
  const checkIn = dayjs(input.checkInAt);
  const checkOut = dayjs(input.actualCheckOutAt);
  const actualMinutes = Math.max(0, checkOut.diff(checkIn, 'minute'));

  const hourlyRate = d(input.pricing.hourlyRate);
  const nightlyRate = d(input.pricing.nightlyRate);
  const additionalHourRate = d(input.pricing.additionalHourRate);
  const extraGuestRate = d(input.pricing.extraGuestCharge || 0);

  const totalGuests = Math.max(1, (input.adultsCount || 1) + (input.childrenCount || 0));
  const extraGuestCount = Math.max(0, totalGuests - (input.pricing.maxGuests || totalGuests));

  let billableUnits = new Decimal(0);
  let billableUnitLabel: 'Hours' | 'Nights' = 'Nights';
  let baseRoomCharge = new Decimal(0);
  let additionalHours = new Decimal(0);
  let additionalHoursCharge = new Decimal(0);
  let earlyCheckInCharge = new Decimal(0);
  let lateCheckOutCharge = new Decimal(0);
  let extraGuestChargeTotal = new Decimal(0);

  if (input.bookingType === 'HOURLY') {
    billableUnitLabel = 'Hours';
    const minHours = Math.max(1, input.pricing.minHourlyDuration || 1);
    const minMinutes = minHours * 60;
    const grace = Math.max(0, input.pricing.hourlyGraceMinutes || 0);

    baseRoomCharge = round2(hourlyRate.mul(minHours));

    if (actualMinutes <= minMinutes + grace) {
      billableUnits = new Decimal(minHours);
    } else {
      const extraMinutesAfterGrace = actualMinutes - minMinutes - grace;
      if (input.pricing.hourlyRoundingPolicy === 'EXACT_MINUTES') {
        additionalHours = round2(new Decimal(actualMinutes - minMinutes).div(60));
      } else if (input.pricing.hourlyRoundingPolicy === 'HALF_HOUR') {
        additionalHours = new Decimal(Math.ceil(extraMinutesAfterGrace / 30) * 0.5);
      } else {
        // CEIL_HOUR
        additionalHours = new Decimal(Math.ceil(extraMinutesAfterGrace / 60));
      }
      billableUnits = new Decimal(minHours).plus(additionalHours);
      additionalHoursCharge = round2(additionalHours.mul(additionalHourRate));
    }

    // Optional flat late checkout fee beyond expectedCheckOut + grace if configured as FLAT
    const expectedOut = dayjs(input.expectedCheckOutAt);
    const minutesPastExpected = checkOut.diff(expectedOut, 'minute');
    const lateGrace = Math.max(0, input.pricing.lateCheckOutGraceMinutes || 0);
    if (
      minutesPastExpected > lateGrace &&
      input.pricing.lateCheckOutFeeType === 'FLAT' &&
      d(input.pricing.lateCheckOutFee).gt(0)
    ) {
      lateCheckOutCharge = round2(d(input.pricing.lateCheckOutFee));
    }

    extraGuestChargeTotal = round2(extraGuestRate.mul(extraGuestCount));
  } else {
    // NIGHTLY
    billableUnitLabel = 'Nights';
    if (input.pricing.nightlyPolicy === 'FULL_NIGHT_PER_24H') {
      const grace = Math.max(0, input.pricing.lateCheckOutGraceMinutes || 0);
      const effectiveMinutes = Math.max(1, actualMinutes - grace);
      const nights = Math.max(1, Math.ceil(effectiveMinutes / (24 * 60)));
      billableUnits = new Decimal(nights);
      baseRoomCharge = round2(nightlyRate.mul(nights));
    } else {
      // STANDARD_CHECKOUT
      const startDay = checkIn.startOf('day');
      const endDay = checkOut.startOf('day');
      const nights = Math.max(1, endDay.diff(startDay, 'day'));
      billableUnits = new Decimal(nights);
      baseRoomCharge = round2(nightlyRate.mul(nights));

      // Early check-in check against standardCheckInTime on check-in date
      const stdCheckIn = parseTimeOnDate(input.checkInAt, input.pricing.standardCheckInTime);
      const earlyMinutes = stdCheckIn.diff(checkIn, 'minute');
      const earlyGrace = Math.max(0, input.pricing.earlyCheckInGraceMinutes || 0);
      if (earlyMinutes > earlyGrace) {
        earlyCheckInCharge = computeExtraFee(
          input.pricing.earlyCheckInFeeType,
          d(input.pricing.earlyCheckInFee || 0),
          nightlyRate,
          additionalHourRate,
          earlyMinutes - earlyGrace,
        );
      }

      // Late checkout check against standardCheckOutTime on checkout date
      const stdCheckOut = parseTimeOnDate(input.actualCheckOutAt, input.pricing.standardCheckOutTime);
      const lateMinutes = checkOut.diff(stdCheckOut, 'minute');
      const lateGrace = Math.max(0, input.pricing.lateCheckOutGraceMinutes || 0);
      if (lateMinutes > lateGrace) {
        lateCheckOutCharge = computeExtraFee(
          input.pricing.lateCheckOutFeeType,
          d(input.pricing.lateCheckOutFee || 0),
          nightlyRate,
          additionalHourRate,
          lateMinutes - lateGrace,
        );
      }
    }

    extraGuestChargeTotal = round2(extraGuestRate.mul(extraGuestCount).mul(billableUnits));
  }

  const roomChargesGross = sumMoney([
    baseRoomCharge,
    additionalHoursCharge,
    earlyCheckInCharge,
    lateCheckOutCharge,
    extraGuestChargeTotal,
  ]);

  const overrideApplied =
    input.overrideAmount !== null &&
    input.overrideAmount !== undefined &&
    String(input.overrideAmount).trim() !== '';

  const roomChargesNetBeforeDiscount = overrideApplied
    ? round2(maxZero(d(input.overrideAmount!)))
    : roomChargesGross;

  const extraLinesInput = input.stayCharges ?? [];
  const extraChargesSubtotal = sumMoney(
    extraLinesInput.map((c) => round2(d(c.quantity).mul(d(c.unitPrice)))),
  );

  const rawDiscount = d(input.discountAmount || 0);
  const maxAllowedDiscount = roomChargesNetBeforeDiscount.plus(extraChargesSubtotal);
  const discountAmount = round2(Decimal.min(maxZero(rawDiscount), maxAllowedDiscount));

  // Allocate discount to room charges first, then proportionally to extra charges if discount exceeds room charges
  const roomDiscount = Decimal.min(discountAmount, roomChargesNetBeforeDiscount);
  const remainingDiscount = discountAmount.minus(roomDiscount);
  const discountedRoomCharge = maxZero(roomChargesNetBeforeDiscount.minus(roomDiscount));

  const lines: ComputedInvoiceLine[] = [];

  const effectiveUnitTariff = billableUnits.gt(0)
    ? round2(discountedRoomCharge.div(billableUnits))
    : discountedRoomCharge;

  const roomTaxRule =
    input.isGstRegistered && input.applyGstOnRoom
      ? resolveTaxRule('ACCOMMODATION', effectiveUnitTariff, input.taxRules)
      : undefined;

  const roomTaxPct = roomTaxRule ? d(roomTaxRule.taxPercentage) : new Decimal(0);
  const roomTax = percentOf(discountedRoomCharge, roomTaxPct);
  const roomGstSplit = splitGst(roomTax);

  lines.push({
    category: 'ACCOMMODATION',
    description:
      input.bookingType === 'HOURLY'
        ? `Room Stay (${billableUnits.toFixed(2)} hrs)${overrideApplied ? ' [Override]' : ''}`
        : `Room Stay (${billableUnits.toFixed(0)} night${billableUnits.gt(1) ? 's' : ''})${overrideApplied ? ' [Override]' : ''}`,
    sacCode: roomTaxRule?.sacCode ?? '996311',
    quantity: billableUnits.toFixed(2),
    unitPrice: effectiveUnitTariff.toFixed(2),
    lineSubtotal: discountedRoomCharge.toFixed(2),
    taxPercentage: roomTaxPct.toFixed(2),
    cgstAmount: roomGstSplit.cgst.toFixed(2),
    sgstAmount: roomGstSplit.sgst.toFixed(2),
    taxAmount: roomTax.toFixed(2),
    totalAmount: discountedRoomCharge.plus(roomTax).toFixed(2),
  });

  // Process extra stay charges
  let unallocatedDiscount = remainingDiscount;
  for (const charge of extraLinesInput) {
    const qty = round2(d(charge.quantity));
    const unitPrice = round2(d(charge.unitPrice));
    const grossLine = round2(qty.mul(unitPrice));
    const lineDisc = Decimal.min(unallocatedDiscount, grossLine);
    unallocatedDiscount = unallocatedDiscount.minus(lineDisc);
    const netLine = maxZero(grossLine.minus(lineDisc));

    const taxCat: TaxCategory =
      charge.category === 'FOOD' || charge.category === 'ROOM_SERVICE' ? 'FOOD' : 'SERVICE';

    const serviceRule =
      input.isGstRegistered && input.applyGstOnServices && charge.taxApplicable
        ? resolveTaxRule(taxCat, unitPrice, input.taxRules)
        : undefined;

    const lineTaxPct = serviceRule ? d(serviceRule.taxPercentage) : new Decimal(0);
    const lineTax = percentOf(netLine, lineTaxPct);
    const lineSplit = splitGst(lineTax);

    lines.push({
      category: taxCat,
      description: charge.description,
      sacCode: serviceRule?.sacCode ?? '996331',
      quantity: qty.toFixed(2),
      unitPrice: unitPrice.toFixed(2),
      lineSubtotal: netLine.toFixed(2),
      taxPercentage: lineTaxPct.toFixed(2),
      cgstAmount: lineSplit.cgst.toFixed(2),
      sgstAmount: lineSplit.sgst.toFixed(2),
      taxAmount: lineTax.toFixed(2),
      totalAmount: netLine.plus(lineTax).toFixed(2),
    });
  }

  const taxableAmount = sumMoney(lines.map((l) => l.lineSubtotal));
  const cgstAmount = sumMoney(lines.map((l) => l.cgstAmount));
  const sgstAmount = sumMoney(lines.map((l) => l.sgstAmount));
  const taxAmount = sumMoney(lines.map((l) => l.taxAmount));
  const grandTotal = round2(taxableAmount.plus(taxAmount));

  return {
    actualMinutes,
    billableUnits: billableUnits.toFixed(2),
    billableUnitLabel,
    baseRoomCharge: baseRoomCharge.toFixed(2),
    additionalHours: additionalHours.toFixed(2),
    additionalHoursCharge: additionalHoursCharge.toFixed(2),
    earlyCheckInCharge: earlyCheckInCharge.toFixed(2),
    lateCheckOutCharge: lateCheckOutCharge.toFixed(2),
    extraGuestCount,
    extraGuestChargeTotal: extraGuestChargeTotal.toFixed(2),
    roomChargesGross: roomChargesGross.toFixed(2),
    overrideApplied,
    roomChargesNetBeforeDiscount: roomChargesNetBeforeDiscount.toFixed(2),
    extraChargesSubtotal: extraChargesSubtotal.toFixed(2),
    discountAmount: discountAmount.toFixed(2),
    taxableAmount: taxableAmount.toFixed(2),
    cgstAmount: cgstAmount.toFixed(2),
    sgstAmount: sgstAmount.toFixed(2),
    taxAmount: taxAmount.toFixed(2),
    grandTotal: grandTotal.toFixed(2),
    lines,
  };
}

/**
 * Computes estimated room charge at booking creation time (without extra stay charges or tax).
 */
export function calculateEstimatedBookingAmount(params: {
  bookingType: BookingType;
  expectedCheckIn: Date;
  expectedCheckOut: Date;
  adultsCount: number;
  childrenCount: number;
  pricing: PricingSnapshotData;
}): { estimatedAmount: string; ratePerUnit: string; units: string } {
  const result = calculateStayBilling({
    bookingType: params.bookingType,
    checkInAt: params.expectedCheckIn,
    expectedCheckOutAt: params.expectedCheckOut,
    actualCheckOutAt: params.expectedCheckOut,
    adultsCount: params.adultsCount,
    childrenCount: params.childrenCount,
    pricing: params.pricing,
    isGstRegistered: false,
    applyGstOnRoom: false,
    applyGstOnServices: false,
    taxRules: [],
  });

  const ratePerUnit =
    params.bookingType === 'HOURLY'
      ? round2(d(params.pricing.hourlyRate)).toFixed(2)
      : round2(d(params.pricing.nightlyRate)).toFixed(2);

  return {
    estimatedAmount: result.roomChargesGross,
    ratePerUnit,
    units: result.billableUnits,
  };
}

