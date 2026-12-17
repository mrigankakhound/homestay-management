import React from 'react';

const STATUS_CLASS_MAP: Record<string, string> = {
  AVAILABLE: 'status-available',
  ACTIVE: 'status-active',
  PAID: 'status-paid',
  SUCCESS: 'status-success',
  OCCUPIED: 'status-occupied',
  CHECKED_IN: 'status-checked-in',
  RESERVED: 'status-reserved',
  CONFIRMED: 'status-confirmed',
  PARTIALLY_PAID: 'status-partially-paid',
  PENDING: 'status-pending',
  MAINTENANCE: 'status-maintenance',
  CANCELLED: 'status-cancelled',
  NO_SHOW: 'status-no-show',
  FAILED: 'status-danger',
  INACTIVE: 'status-inactive',
  CHECKED_OUT: 'status-maintenance',
  ISSUED: 'status-reserved',
  CREDITED: 'status-danger',
  SENT: 'status-occupied',
  DELIVERED: 'status-available',
  READ: 'status-available',
  PROCESSED: 'status-available',
  SCHEDULED: 'status-reserved',
  PROCESSING: 'status-reserved',
  SKIPPED: 'status-maintenance',
};

export const StatusBadge: React.FC<{ status: string; label?: string }> = ({ status, label }) => {
  const cls = STATUS_CLASS_MAP[status] || 'status-maintenance';
  return <span className={`status-badge ${cls}`}>{label || status.replace(/_/g, ' ')}</span>;
};
