import { z } from 'zod';

export const uuidParam = z.object({
  id: z.string().uuid('Invalid UUID parameter'),
});

export const loginSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z
    .string()
    .min(8, 'New password must be at least 8 characters')
    .max(128, 'Password too long'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email('Valid email is required'),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10, 'Invalid reset token'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

export const createUserSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  mobile: z.string().min(7).max(20).optional().nullable(),
  password: z.string().min(8).max(128),
  roleCode: z.enum(['ADMIN', 'RECEPTIONIST', 'ACCOUNTANT']),
});

export const updateUserSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  mobile: z.string().min(7).max(20).optional().nullable(),
  roleCode: z.enum(['ADMIN', 'RECEPTIONIST', 'ACCOUNTANT']).optional(),
  isActive: z.boolean().optional(),
});

export const adminResetPasswordSchema = z.object({
  newPassword: z.string().min(8).max(128),
});

export const updatePropertySchema = z.object({
  name: z.string().min(2).max(150),
  legalName: z.string().max(150).optional().nullable(),
  address: z.string().min(3).max(300),
  city: z.string().min(2).max(100),
  state: z.string().min(2).max(100),
  stateCode: z.string().max(10).optional().nullable(),
  postalCode: z.string().min(3).max(20),
  country: z.string().min(2).max(100).default('India'),
  phone: z.string().min(5).max(30),
  email: z.string().email(),
  website: z.string().max(200).optional().nullable(),
});

export const updateSettingsSchema = z.object({
  currencyCode: z.string().min(3).max(6).default('INR'),
  currencySymbol: z.string().min(1).max(5).default('₹'),
  timezone: z.string().min(2).max(60).default('Asia/Kolkata'),
  defaultCheckInTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm format'),
  defaultCheckOutTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm format'),
  bookingPrefix: z.string().min(1).max(10).default('BK'),
  invoicePrefix: z.string().min(1).max(10).default('INV'),
  creditNotePrefix: z.string().min(1).max(10).default('CN'),
  receiptPrefix: z.string().min(1).max(10).default('RCP'),
  invoiceFooterNote: z.string().max(500).optional().nullable(),
  invoiceTerms: z.string().max(1000).optional().nullable(),
  authorizedSignatoryLabel: z.string().min(2).max(100).default('Authorized Signatory'),
  isGstRegistered: z.boolean(),
  gstin: z.string().max(20).optional().nullable(),
  applyGstOnRoom: z.boolean(),
  applyGstOnServices: z.boolean(),
});

export const taxConfigSchema = z.object({
  name: z.string().min(2).max(120),
  taxCategory: z.enum(['ACCOMMODATION', 'FOOD', 'SERVICE', 'GENERAL']),
  taxPercentage: z.coerce.number().min(0).max(100),
  sacCode: z.string().max(20).optional().nullable(),
  minTariff: z.coerce.number().min(0).optional().nullable(),
  maxTariff: z.coerce.number().min(0).optional().nullable(),
  effectiveFrom: z.coerce.date(),
  effectiveTo: z.coerce.date().optional().nullable(),
  isActive: z.boolean().default(true),
});

export const roomTypeSchema = z.object({
  name: z.string().min(2).max(80),
  code: z.string().min(2).max(16),
  description: z.string().max(500).optional().nullable(),
  baseMaxGuests: z.coerce.number().int().min(1).max(20),
  maxExtraGuests: z.coerce.number().int().min(0).max(10).default(1),
  isActive: z.boolean().default(true),
});

export const roomSchema = z.object({
  roomTypeId: z.string().uuid(),
  roomNumber: z.string().min(1).max(20),
  floor: z.string().max(40).optional().nullable(),
  maxGuests: z.coerce.number().int().min(1).max(20),
  description: z.string().max(500).optional().nullable(),
  operationalStatus: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']).default('ACTIVE'),
});

export const ratePlanSchema = z.object({
  roomTypeId: z.string().uuid(),
  name: z.string().min(2).max(100),
  hourlyRate: z.coerce.number().min(0),
  nightlyRate: z.coerce.number().min(0),
  minHourlyDuration: z.coerce.number().int().min(1).max(24).default(2),
  hourlyGraceMinutes: z.coerce.number().int().min(0).max(120).default(15),
  additionalHourRate: z.coerce.number().min(0),
  hourlyRoundingPolicy: z.enum(['CEIL_HOUR', 'EXACT_MINUTES', 'HALF_HOUR']).default('CEIL_HOUR'),
  nightlyPolicy: z.enum(['STANDARD_CHECKOUT', 'FULL_NIGHT_PER_24H']).default('STANDARD_CHECKOUT'),
  standardCheckInTime: z.string().regex(/^\d{2}:\d{2}$/).default('13:00'),
  standardCheckOutTime: z.string().regex(/^\d{2}:\d{2}$/).default('11:00'),
  maxGuests: z.coerce.number().int().min(1).max(20).default(2),
  extraGuestCharge: z.coerce.number().min(0).default(0),
  earlyCheckInGraceMinutes: z.coerce.number().int().min(0).max(360).default(60),
  earlyCheckInFeeType: z.enum(['NONE', 'FLAT', 'HOURLY', 'HALF_DAY', 'FULL_NIGHT']).default('NONE'),
  earlyCheckInFee: z.coerce.number().min(0).default(0),
  lateCheckOutGraceMinutes: z.coerce.number().int().min(0).max(360).default(30),
  lateCheckOutFeeType: z.enum(['NONE', 'FLAT', 'HOURLY', 'HALF_DAY', 'FULL_NIGHT']).default('HOURLY'),
  lateCheckOutFee: z.coerce.number().min(0).default(0),
  effectiveFrom: z.coerce.date(),
  effectiveTo: z.coerce.date().optional().nullable(),
  isActive: z.boolean().default(true),
});

export const roomBlockSchema = z.object({
  roomId: z.string().uuid(),
  blockType: z.enum(['MAINTENANCE', 'RENOVATION', 'OWNER_HOLD', 'OTHER']).default('MAINTENANCE'),
  reason: z.string().min(2).max(300),
  startAt: z.coerce.date(),
  endAt: z.coerce.date(),
});

export const guestSchema = z.object({
  fullName: z.string().min(2).max(150),
  mobile: z.string().min(7).max(20),
  email: z.string().email().optional().nullable().or(z.literal('')),
  address: z.string().max(400).optional().nullable(),
  idProofType: z.string().max(60).optional().nullable(),
  idProofNumber: z.string().max(80).optional().nullable(),
  adultsCount: z.coerce.number().int().min(1).max(20).default(1),
  childrenCount: z.coerce.number().int().min(0).max(20).default(0),
  notes: z.string().max(500).optional().nullable(),
  defaultCountryCode: z.string().min(2).max(4).default('IN'),
  whatsappOptIn: z.boolean().optional(),
  whatsappOptOut: z.boolean().optional(),
  promotionalOptIn: z.boolean().optional(),
  consentSource: z.string().max(80).optional().nullable(),
});

export const createBookingSchema = z.object({
  guestId: z.string().uuid(),
  roomId: z.string().uuid(),
  bookingType: z.enum(['HOURLY', 'NIGHTLY']),
  source: z.enum(['WALK_IN', 'PHONE', 'ONLINE', 'OTHER']).default('WALK_IN'),
  status: z.enum(['PENDING', 'CONFIRMED']).default('CONFIRMED'),
  expectedCheckIn: z.coerce.date(),
  expectedCheckOut: z.coerce.date(),
  adultsCount: z.coerce.number().int().min(1).max(20).default(1),
  childrenCount: z.coerce.number().int().min(0).max(20).default(0),
  notes: z.string().max(500).optional().nullable(),
  advancePayment: z
    .object({
      amount: z.coerce.number().positive(),
      paymentMethod: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
      referenceNumber: z.string().max(100).optional().nullable(),
      notes: z.string().max(300).optional().nullable(),
    })
    .optional(),
});

export const updateBookingSchema = z.object({
  roomId: z.string().uuid().optional(),
  bookingType: z.enum(['HOURLY', 'NIGHTLY']).optional(),
  source: z.enum(['WALK_IN', 'PHONE', 'ONLINE', 'OTHER']).optional(),
  status: z.enum(['PENDING', 'CONFIRMED']).optional(),
  expectedCheckIn: z.coerce.date().optional(),
  expectedCheckOut: z.coerce.date().optional(),
  adultsCount: z.coerce.number().int().min(1).max(20).optional(),
  childrenCount: z.coerce.number().int().min(0).max(20).optional(),
  notes: z.string().max(500).optional().nullable(),
});

export const overridePriceSchema = z.object({
  overrideAmount: z.coerce.number().min(0),
  overrideReason: z.string().min(3).max(300),
});

export const cancelBookingSchema = z.object({
  status: z.enum(['CANCELLED', 'NO_SHOW']).default('CANCELLED'),
  reason: z.string().min(2).max(300),
});

export const checkInExistingSchema = z.object({
  bookingId: z.string().uuid(),
  roomId: z.string().uuid().optional(),
  actualCheckInAt: z.coerce.date().optional(),
  expectedCheckOutAt: z.coerce.date().optional(),
  adultsCount: z.coerce.number().int().min(1).max(20).optional(),
  childrenCount: z.coerce.number().int().min(0).max(20).optional(),
  notes: z.string().max(500).optional().nullable(),
  advancePayment: z
    .object({
      amount: z.coerce.number().positive(),
      paymentMethod: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
      referenceNumber: z.string().max(100).optional().nullable(),
    })
    .optional(),
});

export const walkInCheckInSchema = z.object({
  guestId: z.string().uuid().optional(),
  guest: guestSchema.optional(),
  roomId: z.string().uuid(),
  bookingType: z.enum(['HOURLY', 'NIGHTLY']),
  actualCheckInAt: z.coerce.date().optional(),
  expectedCheckOutAt: z.coerce.date(),
  adultsCount: z.coerce.number().int().min(1).max(20).default(1),
  childrenCount: z.coerce.number().int().min(0).max(20).default(0),
  notes: z.string().max(500).optional().nullable(),
  advancePayment: z
    .object({
      amount: z.coerce.number().positive(),
      paymentMethod: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
      referenceNumber: z.string().max(100).optional().nullable(),
    })
    .optional(),
});

export const extendStaySchema = z.object({
  newExpectedCheckOutAt: z.coerce.date(),
  notes: z.string().max(300).optional().nullable(),
});

export const transferRoomSchema = z.object({
  toRoomId: z.string().uuid(),
  reason: z.string().min(3).max(300),
});

export const stayChargeSchema = z.object({
  stayId: z.string().uuid(),
  category: z.enum([
    'FOOD',
    'LAUNDRY',
    'EXTRA_BED',
    'EXTRA_GUEST',
    'ROOM_SERVICE',
    'EARLY_CHECKIN',
    'LATE_CHECKOUT',
    'OTHER',
  ]),
  description: z.string().min(2).max(200),
  quantity: z.coerce.number().positive().max(1000),
  unitPrice: z.coerce.number().min(0).max(1000000),
  taxApplicable: z.boolean().default(true),
  chargeDate: z.coerce.date().optional(),
});

export const checkoutSchema = z.object({
  actualCheckOutAt: z.coerce.date().optional(),
  discountAmount: z.coerce.number().min(0).default(0),
  discountReason: z.string().max(300).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
  finalPayment: z
    .object({
      amount: z.coerce.number().positive(),
      paymentMethod: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
      referenceNumber: z.string().max(100).optional().nullable(),
      notes: z.string().max(300).optional().nullable(),
    })
    .optional(),
});

export const createPaymentSchema = z.object({
  bookingId: z.string().uuid(),
  invoiceId: z.string().uuid().optional().nullable(),
  paymentType: z.enum(['ADVANCE', 'PARTIAL', 'FINAL']).default('PARTIAL'),
  paymentMethod: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
  status: z.enum(['SUCCESS', 'PENDING', 'FAILED']).default('SUCCESS'),
  amount: z.coerce.number().positive(),
  referenceNumber: z.string().max(100).optional().nullable(),
  paymentDate: z.coerce.date().optional(),
  notes: z.string().max(300).optional().nullable(),
});

export const createRefundSchema = z.object({
  bookingId: z.string().uuid(),
  invoiceId: z.string().uuid().optional().nullable(),
  paymentId: z.string().uuid().optional().nullable(),
  amount: z.coerce.number().positive(),
  refundMethod: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
  reason: z.string().min(3).max(300),
  referenceNumber: z.string().max(100).optional().nullable(),
});

export const creditNoteSchema = z.object({
  amount: z.coerce.number().positive(),
  reason: z.string().min(3).max(300),
});

export const createExpenseSchema = z.object({
  categoryId: z.string().uuid(),
  description: z.string().min(2).max(300),
  amount: z.coerce.number().positive(),
  expenseDate: z.coerce.date(),
  paymentMethod: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
  referenceNo: z.string().max(100).optional().nullable(),
});

