import { RoleCode } from '@prisma/client';

export const PERMISSIONS = {
  DASHBOARD_VIEW: 'dashboard:view',

  USERS_READ: 'users:read',
  USERS_WRITE: 'users:write',

  ROOMS_READ: 'rooms:read',
  ROOMS_WRITE: 'rooms:write',
  ROOM_BLOCKS_WRITE: 'room_blocks:write',

  PRICING_READ: 'pricing:read',
  PRICING_WRITE: 'pricing:write',
  BOOKING_OVERRIDE_PRICE: 'bookings:override_price',

  GUESTS_READ: 'guests:read',
  GUESTS_WRITE: 'guests:write',
  GUESTS_VIEW_ID: 'guests:view_id',

  BOOKINGS_READ: 'bookings:read',
  BOOKINGS_WRITE: 'bookings:write',
  BOOKINGS_CANCEL: 'bookings:cancel',

  STAYS_READ: 'stays:read',
  CHECKIN_EXECUTE: 'checkin:execute',
  CHECKOUT_EXECUTE: 'checkout:execute',
  STAYS_EXTEND: 'stays:extend',
  STAYS_TRANSFER: 'stays:transfer',
  CHARGES_WRITE: 'charges:write',

  PAYMENTS_READ: 'payments:read',
  PAYMENTS_WRITE: 'payments:write',
  REFUNDS_WRITE: 'refunds:write',

  INVOICES_READ: 'invoices:read',
  INVOICES_CREDIT_NOTE: 'invoices:credit_note',

  EXPENSES_READ: 'expenses:read',
  EXPENSES_WRITE: 'expenses:write',

  REPORTS_READ: 'reports:read',
  REPORTS_EXPORT: 'reports:export',

  SETTINGS_READ: 'settings:read',
  SETTINGS_WRITE: 'settings:write',
  GST_WRITE: 'gst:write',

  AUDIT_READ: 'audit:read',

  NOTIFICATIONS_READ: 'notifications:read',
  NOTIFICATIONS_WRITE: 'notifications:write',
  NOTIFICATIONS_RETRY: 'notifications:retry',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: Array<{ code: PermissionCode; module: string; description: string }> = [
  { code: PERMISSIONS.DASHBOARD_VIEW, module: 'dashboard', description: 'View property dashboard' },
  { code: PERMISSIONS.USERS_READ, module: 'users', description: 'View staff users' },
  { code: PERMISSIONS.USERS_WRITE, module: 'users', description: 'Create, update, deactivate staff users' },
  { code: PERMISSIONS.ROOMS_READ, module: 'rooms', description: 'View rooms and room types' },
  { code: PERMISSIONS.ROOMS_WRITE, module: 'rooms', description: 'Create, edit, deactivate, delete rooms and types' },
  { code: PERMISSIONS.ROOM_BLOCKS_WRITE, module: 'rooms', description: 'Create and release room maintenance blocks' },
  { code: PERMISSIONS.PRICING_READ, module: 'pricing', description: 'View rate plans' },
  { code: PERMISSIONS.PRICING_WRITE, module: 'pricing', description: 'Configure rate plans and effective dates' },
  { code: PERMISSIONS.BOOKING_OVERRIDE_PRICE, module: 'bookings', description: 'Override booking price with reason' },
  { code: PERMISSIONS.GUESTS_READ, module: 'guests', description: 'Search and view guests' },
  { code: PERMISSIONS.GUESTS_WRITE, module: 'guests', description: 'Create and edit guests' },
  { code: PERMISSIONS.GUESTS_VIEW_ID, module: 'guests', description: 'View unmasked guest ID proof numbers' },
  { code: PERMISSIONS.BOOKINGS_READ, module: 'bookings', description: 'View bookings and calendar' },
  { code: PERMISSIONS.BOOKINGS_WRITE, module: 'bookings', description: 'Create and edit bookings' },
  { code: PERMISSIONS.BOOKINGS_CANCEL, module: 'bookings', description: 'Cancel or mark no-show bookings' },
  { code: PERMISSIONS.STAYS_READ, module: 'stays', description: 'View active and historical stays' },
  { code: PERMISSIONS.CHECKIN_EXECUTE, module: 'stays', description: 'Perform guest check-in' },
  { code: PERMISSIONS.CHECKOUT_EXECUTE, module: 'stays', description: 'Perform guest checkout and generate invoice' },
  { code: PERMISSIONS.STAYS_EXTEND, module: 'stays', description: 'Extend active stays' },
  { code: PERMISSIONS.STAYS_TRANSFER, module: 'stays', description: 'Transfer guest to another room' },
  { code: PERMISSIONS.CHARGES_WRITE, module: 'charges', description: 'Add extra charges to active stays' },
  { code: PERMISSIONS.PAYMENTS_READ, module: 'payments', description: 'View payment records' },
  { code: PERMISSIONS.PAYMENTS_WRITE, module: 'payments', description: 'Record guest payments' },
  { code: PERMISSIONS.REFUNDS_WRITE, module: 'refunds', description: 'Process payment refunds' },
  { code: PERMISSIONS.INVOICES_READ, module: 'invoices', description: 'View and download invoices' },
  { code: PERMISSIONS.INVOICES_CREDIT_NOTE, module: 'invoices', description: 'Issue credit notes against invoices' },
  { code: PERMISSIONS.EXPENSES_READ, module: 'expenses', description: 'View property expenses' },
  { code: PERMISSIONS.EXPENSES_WRITE, module: 'expenses', description: 'Create and manage property expenses' },
  { code: PERMISSIONS.REPORTS_READ, module: 'reports', description: 'View financial and operational reports' },
  { code: PERMISSIONS.REPORTS_EXPORT, module: 'reports', description: 'Export reports to PDF and Excel' },
  { code: PERMISSIONS.SETTINGS_READ, module: 'settings', description: 'View property settings' },
  { code: PERMISSIONS.SETTINGS_WRITE, module: 'settings', description: 'Edit property settings' },
  { code: PERMISSIONS.GST_WRITE, module: 'settings', description: 'Configure GST and tax settings' },
  { code: PERMISSIONS.AUDIT_READ, module: 'audit', description: 'View audit logs' },
  { code: PERMISSIONS.NOTIFICATIONS_READ, module: 'notifications', description: 'View WhatsApp and Telegram notification history and status' },
  { code: PERMISSIONS.NOTIFICATIONS_WRITE, module: 'notifications', description: 'Configure notification templates, channels, and test Telegram' },
  { code: PERMISSIONS.NOTIFICATIONS_RETRY, module: 'notifications', description: 'Manually retry failed notifications' },
];

export const ROLE_PERMISSION_MAP: Record<RoleCode, PermissionCode[]> = {
  ADMIN: ALL_PERMISSIONS.map((p) => p.code),
  RECEPTIONIST: [
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.ROOMS_READ,
    PERMISSIONS.PRICING_READ,
    PERMISSIONS.GUESTS_READ,
    PERMISSIONS.GUESTS_WRITE,
    PERMISSIONS.GUESTS_VIEW_ID,
    PERMISSIONS.BOOKINGS_READ,
    PERMISSIONS.BOOKINGS_WRITE,
    PERMISSIONS.BOOKINGS_CANCEL,
    PERMISSIONS.STAYS_READ,
    PERMISSIONS.CHECKIN_EXECUTE,
    PERMISSIONS.CHECKOUT_EXECUTE,
    PERMISSIONS.STAYS_EXTEND,
    PERMISSIONS.STAYS_TRANSFER,
    PERMISSIONS.CHARGES_WRITE,
    PERMISSIONS.PAYMENTS_READ,
    PERMISSIONS.PAYMENTS_WRITE,
    PERMISSIONS.INVOICES_READ,
    PERMISSIONS.SETTINGS_READ,
    PERMISSIONS.NOTIFICATIONS_READ,
  ],
  ACCOUNTANT: [
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.ROOMS_READ,
    PERMISSIONS.PRICING_READ,
    PERMISSIONS.GUESTS_READ,
    PERMISSIONS.BOOKINGS_READ,
    PERMISSIONS.STAYS_READ,
    PERMISSIONS.PAYMENTS_READ,
    PERMISSIONS.INVOICES_READ,
    PERMISSIONS.EXPENSES_READ,
    PERMISSIONS.EXPENSES_WRITE,
    PERMISSIONS.REPORTS_READ,
    PERMISSIONS.REPORTS_EXPORT,
    PERMISSIONS.SETTINGS_READ,
  ],
};

