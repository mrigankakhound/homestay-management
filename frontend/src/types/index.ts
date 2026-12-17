export type RoleCode = 'ADMIN' | 'RECEPTIONIST' | 'ACCOUNTANT';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  mobile?: string | null;
  roleCode: RoleCode;
  roleName: string;
  permissions: string[];
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface RoomType {
  id: string;
  name: string;
  code: string;
  description?: string | null;
  baseMaxGuests: number;
  maxExtraGuests: number;
  isActive: boolean;
  ratePlans?: RatePlan[];
  _count?: { rooms: number; ratePlans: number };
}

export interface RatePlan {
  id: string;
  roomTypeId: string;
  name: string;
  hourlyRate: string;
  nightlyRate: string;
  minHourlyDuration: number;
  hourlyGraceMinutes: number;
  additionalHourRate: string;
  hourlyRoundingPolicy: 'CEIL_HOUR' | 'EXACT_MINUTES' | 'HALF_HOUR';
  nightlyPolicy: 'STANDARD_CHECKOUT' | 'FULL_NIGHT_PER_24H';
  standardCheckInTime: string;
  standardCheckOutTime: string;
  maxGuests: number;
  extraGuestCharge: string;
  earlyCheckInGraceMinutes: number;
  earlyCheckInFeeType: 'NONE' | 'FLAT' | 'HOURLY' | 'HALF_DAY' | 'FULL_NIGHT';
  earlyCheckInFee: string;
  lateCheckOutGraceMinutes: number;
  lateCheckOutFeeType: 'NONE' | 'FLAT' | 'HOURLY' | 'HALF_DAY' | 'FULL_NIGHT';
  lateCheckOutFee: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  isActive: boolean;
  roomType?: { id: string; name: string; code: string };
}

export interface Room {
  id: string;
  roomTypeId: string;
  roomNumber: string;
  floor?: string | null;
  maxGuests: number;
  description?: string | null;
  operationalStatus: 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
  liveOccupancyStatus?: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'MAINTENANCE' | 'INACTIVE';
  roomType: RoomType;
  estimatedAmount?: string | null;
  activeStay?: {
    id: string;
    checkInAt: string;
    expectedCheckOutAt: string;
    guest: { id: string; fullName: string; mobile: string };
    booking: { id: string; bookingNumber: string; bookingType: string };
  } | null;
}

export interface Guest {
  id: string;
  fullName: string;
  mobile: string;
  email?: string | null;
  address?: string | null;
  idProofType?: string | null;
  idProofNumber?: string | null;
  adultsCount: number;
  childrenCount: number;
  notes?: string | null;
  defaultCountryCode?: string;
  whatsappOptIn?: boolean;
  whatsappOptOut?: boolean;
  promotionalOptIn?: boolean;
  consentSource?: string | null;
  createdAt: string;
  _count?: { bookings: number; stays: number };
}

export interface Booking {
  id: string;
  bookingNumber: string;
  guestId: string;
  bookingType: 'HOURLY' | 'NIGHTLY';
  source: 'WALK_IN' | 'PHONE' | 'ONLINE' | 'OTHER';
  status: 'PENDING' | 'CONFIRMED' | 'CHECKED_IN' | 'CHECKED_OUT' | 'CANCELLED' | 'NO_SHOW';
  expectedCheckIn: string;
  expectedCheckOut: string;
  adultsCount: number;
  childrenCount: number;
  estimatedAmount: string;
  overrideAmount?: string | null;
  overrideReason?: string | null;
  discountAmount: string;
  notes?: string | null;
  cancelReason?: string | null;
  guest: Guest;
  bookingRooms: Array<{
    id: string;
    roomId: string;
    checkInAt: string;
    checkOutAt: string;
    ratePerUnit: string;
    room: Room;
  }>;
  stays?: Array<{
    id: string;
    status: string;
    checkInAt: string;
    actualCheckOutAt?: string | null;
  }>;
  payments?: Array<{ amount: string }>;
  invoices?: Array<{ id: string; invoiceNumber: string; grandTotal: string }>;
}

export interface Stay {
  id: string;
  bookingId: string;
  guestId: string;
  roomId: string;
  status: 'ACTIVE' | 'CHECKED_OUT' | 'CANCELLED';
  checkInAt: string;
  expectedCheckOutAt: string;
  actualCheckOutAt?: string | null;
  adultsCount: number;
  childrenCount: number;
  notes?: string | null;
  guest: Guest;
  room: Room;
  booking: Booking;
  charges?: StayCharge[];
  roomTransfers?: Array<{
    id: string;
    reason: string;
    transferredAt: string;
    fromRoom: { roomNumber: string };
    toRoom: { roomNumber: string };
  }>;
}

export interface StayCharge {
  id: string;
  stayId: string;
  category: string;
  description: string;
  quantity: string;
  unitPrice: string;
  taxApplicable: boolean;
  totalAmount: string;
  chargeDate: string;
  addedByUser?: { id: string; fullName: string };
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  type: 'TAX_INVOICE' | 'CREDIT_NOTE';
  status: 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'CREDITED';
  bookingId: string;
  stayId?: string | null;
  issueDate: string;
  billableUnits: string;
  billableUnitLabel: string;
  roomCharges: string;
  extraCharges: string;
  discountAmount: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  taxAmount: string;
  grandTotal: string;
  isGstInvoice: boolean;
  gstinSnapshot?: string | null;
  paidAmount?: string;
  balanceDue?: string;
  booking?: Booking;
  stay?: { room?: { roomNumber: string } };
}

