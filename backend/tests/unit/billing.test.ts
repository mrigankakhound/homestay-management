import { describe, expect, it } from 'vitest';
import { calculateStayBilling, PricingSnapshotData } from '../../src/services/billing.service';

const basePricing: PricingSnapshotData = {
  hourlyRate: '400.00',
  nightlyRate: '2000.00',
  minHourlyDuration: 2,
  hourlyGraceMinutes: 15,
  additionalHourRate: '300.00',
  hourlyRoundingPolicy: 'CEIL_HOUR',
  nightlyPolicy: 'STANDARD_CHECKOUT',
  standardCheckInTime: '13:00',
  standardCheckOutTime: '11:00',
  maxGuests: 2,
  extraGuestCharge: '500.00',
  earlyCheckInGraceMinutes: 60,
  earlyCheckInFeeType: 'NONE',
  earlyCheckInFee: '0.00',
  lateCheckOutGraceMinutes: 30,
  lateCheckOutFeeType: 'HOURLY',
  lateCheckOutFee: '300.00',
};

describe('Billing Engine - Hourly Calculations', () => {
  it('bills minimum hourly duration within grace period', () => {
    const checkIn = new Date('2026-12-15T10:00:00Z');
    const expectedOut = new Date('2026-12-15T12:00:00Z');
    const actualOut = new Date('2026-12-15T12:15:00Z'); // +15 min grace

    const res = calculateStayBilling({
      bookingType: 'HOURLY',
      checkInAt: checkIn,
      expectedCheckOutAt: expectedOut,
      actualCheckOutAt: actualOut,
      adultsCount: 2,
      childrenCount: 0,
      pricing: basePricing,
      isGstRegistered: false,
      applyGstOnRoom: false,
      applyGstOnServices: false,
      taxRules: [],
    });

    expect(res.billableUnits).toBe('2.00');
    expect(res.baseRoomCharge).toBe('800.00');
    expect(res.additionalHoursCharge).toBe('0.00');
    expect(res.grandTotal).toBe('800.00');
  });

  it('rounds up additional hours past grace period under CEIL_HOUR policy', () => {
    const checkIn = new Date('2026-12-15T10:00:00Z');
    const expectedOut = new Date('2026-12-15T12:00:00Z');
    const actualOut = new Date('2026-12-15T12:25:00Z'); // 10 min past 15m grace -> 1 extra hour

    const res = calculateStayBilling({
      bookingType: 'HOURLY',
      checkInAt: checkIn,
      expectedCheckOutAt: expectedOut,
      actualCheckOutAt: actualOut,
      adultsCount: 1,
      childrenCount: 0,
      pricing: basePricing,
      isGstRegistered: false,
      applyGstOnRoom: false,
      applyGstOnServices: false,
      taxRules: [],
    });

    expect(res.billableUnits).toBe('3.00');
    expect(res.additionalHours).toBe('1.00');
    expect(res.additionalHoursCharge).toBe('300.00');
    expect(res.grandTotal).toBe('1100.00');
  });

  it('supports HALF_HOUR and EXACT_MINUTES hourly rounding policies', () => {
    const checkIn = new Date('2026-12-15T10:00:00Z');
    const expectedOut = new Date('2026-12-15T12:00:00Z');
    const actualOut = new Date('2026-12-15T12:30:00Z');

    const halfHour = calculateStayBilling({
      bookingType: 'HOURLY',
      checkInAt: checkIn,
      expectedCheckOutAt: expectedOut,
      actualCheckOutAt: actualOut,
      adultsCount: 1,
      childrenCount: 0,
      pricing: { ...basePricing, hourlyRoundingPolicy: 'HALF_HOUR' },
      isGstRegistered: false,
      applyGstOnRoom: false,
      applyGstOnServices: false,
      taxRules: [],
    });
    expect(halfHour.additionalHours).toBe('0.50');
    expect(halfHour.additionalHoursCharge).toBe('150.00');

    const exact = calculateStayBilling({
      bookingType: 'HOURLY',
      checkInAt: checkIn,
      expectedCheckOutAt: expectedOut,
      actualCheckOutAt: actualOut,
      adultsCount: 1,
      childrenCount: 0,
      pricing: { ...basePricing, hourlyRoundingPolicy: 'EXACT_MINUTES' },
      isGstRegistered: false,
      applyGstOnRoom: false,
      applyGstOnServices: false,
      taxRules: [],
    });
    expect(exact.additionalHours).toBe('0.50');
    expect(exact.grandTotal).toBe('950.00');
  });
});

describe('Billing Engine - Nightly, Late Checkout, Extras, Discounts & GST', () => {
  it('calculates nightly stay with extra guest, late checkout fee, stay charges, discount & GST', () => {
    // Use local-time ISO strings without Z so dayjs local hour checks match 13:00 and 11:00 deterministically
    const checkIn = new Date(2026, 11, 15, 13, 30, 0);
    const expectedOut = new Date(2026, 11, 17, 11, 0, 0);
    const actualOut = new Date(2026, 11, 17, 12, 45, 0); // 1h45m after 11:00 -> 1h15m past 30m grace -> 2 late hours = 600

    const res = calculateStayBilling({
      bookingType: 'NIGHTLY',
      checkInAt: checkIn,
      expectedCheckOutAt: expectedOut,
      actualCheckOutAt: actualOut,
      adultsCount: 3, // 1 extra guest -> 1 * 500 * 2 nights = 1000
      childrenCount: 0,
      pricing: basePricing,
      discountAmount: '200.00',
      stayCharges: [
        {
          category: 'FOOD',
          description: 'Dinner Thali',
          quantity: 2,
          unitPrice: '250.00',
          taxApplicable: true,
        },
      ],
      isGstRegistered: true,
      applyGstOnRoom: true,
      applyGstOnServices: true,
      taxRules: [
        {
          taxCategory: 'ACCOMMODATION',
          taxPercentage: '12.00',
          sacCode: '996311',
          minTariff: '1000.01',
          maxTariff: '7500.00',
        },
        {
          taxCategory: 'FOOD',
          taxPercentage: '5.00',
          sacCode: '996331',
        },
      ],
    });

    expect(res.billableUnits).toBe('2.00');
    expect(res.baseRoomCharge).toBe('4000.00');
    expect(res.lateCheckOutCharge).toBe('600.00');
    expect(res.extraGuestChargeTotal).toBe('1000.00');
    expect(res.roomChargesGross).toBe('5600.00');
    expect(res.discountAmount).toBe('200.00');
    // Discounted room = 5400.00 @ 12% = 648.00 (CGST 324 + SGST 324)
    // Food = 500.00 @ 5% = 25.00 (CGST 12.50 + SGST 12.50)
    expect(res.taxableAmount).toBe('5900.00');
    expect(res.taxAmount).toBe('673.00');
    expect(res.cgstAmount).toBe('336.50');
    expect(res.sgstAmount).toBe('336.50');
    expect(res.grandTotal).toBe('6573.00');
  });

  it('applies zero tax when property is not GST registered', () => {
    const checkIn = new Date(2026, 11, 15, 14, 0, 0);
    const actualOut = new Date(2026, 11, 16, 10, 0, 0);

    const res = calculateStayBilling({
      bookingType: 'NIGHTLY',
      checkInAt: checkIn,
      expectedCheckOutAt: actualOut,
      actualCheckOutAt: actualOut,
      adultsCount: 2,
      childrenCount: 0,
      pricing: basePricing,
      isGstRegistered: false,
      applyGstOnRoom: true,
      applyGstOnServices: true,
      taxRules: [{ taxCategory: 'ACCOMMODATION', taxPercentage: '12.00' }],
    });

    expect(res.taxAmount).toBe('0.00');
    expect(res.grandTotal).toBe('2000.00');
  });

  it('supports price override with decimal precision', () => {
    const checkIn = new Date(2026, 11, 15, 14, 0, 0);
    const actualOut = new Date(2026, 11, 16, 10, 0, 0);

    const res = calculateStayBilling({
      bookingType: 'NIGHTLY',
      checkInAt: checkIn,
      expectedCheckOutAt: actualOut,
      actualCheckOutAt: actualOut,
      adultsCount: 2,
      childrenCount: 0,
      pricing: basePricing,
      overrideAmount: '1550.55',
      isGstRegistered: false,
      applyGstOnRoom: false,
      applyGstOnServices: false,
      taxRules: [],
    });

    expect(res.overrideApplied).toBe(true);
    expect(res.roomChargesNetBeforeDiscount).toBe('1550.55');
    expect(res.grandTotal).toBe('1550.55');
  });
});

