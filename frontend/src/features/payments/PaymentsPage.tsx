import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { FileText, Plus, RotateCcw } from 'lucide-react';
import { api, downloadAuthorizedFile, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Booking, PaginationMeta } from '../../types';
import { DataTablePagination } from '../../components/DataTablePagination';
import { StatusBadge } from '../../components/StatusBadge';

interface PaymentRecord {
  id: string;
  receiptNumber: string;
  bookingId: string;
  invoiceId?: string | null;
  paymentType: string;
  paymentMethod: string;
  status: string;
  amount: string;
  referenceNumber?: string | null;
  paymentDate: string;
  booking: {
    id: string;
    bookingNumber: string;
    guest: { fullName: string; mobile: string };
  };
  invoice?: { id: string; invoiceNumber: string } | null;
}

interface RefundRecord {
  id: string;
  refundNumber: string;
  amount: string;
  refundMethod: string;
  status: string;
  reason: string;
  refundDate: string;
  booking: { bookingNumber: string; guest: { fullName: string } };
}

export const PaymentsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('payments:write');
  const canRefund = hasPermission('refunds:write');

  const [tab, setTab] = useState<'payments' | 'refunds'>('payments');
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [showPayModal, setShowPayModal] = useState(false);
  const [payForm, setPayForm] = useState({
    bookingId: '',
    paymentType: 'PARTIAL',
    paymentMethod: 'UPI',
    status: 'SUCCESS',
    amount: 0,
    referenceNumber: '',
    notes: '',
  });

  const [showRefundModal, setShowRefundModal] = useState(false);
  const [refundForm, setRefundForm] = useState({
    bookingId: '',
    amount: 0,
    refundMethod: 'CASH',
    reason: '',
    referenceNumber: '',
  });

  const loadData = useCallback(async (page = 1) => {
    setLoading(true);
    try {
      const [pRes, rRes] = await Promise.all([
        api.get('/payments', { params: { page, limit: 20 } }),
        api.get('/refunds', { params: { page: 1, limit: 50 } }),
      ]);
      setPayments(pRes.data.data);
      setMeta(pRes.data.meta);
      setRefunds(rRes.data.data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(1);
  }, [loadData]);

  const loadBookingsForSelect = async () => {
    const res = await api.get('/bookings', { params: { limit: 100 } });
    setBookings(res.data.data);
    return res.data.data as Booking[];
  };

  const handleCreatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      await api.post('/payments', payForm, {
        headers: { 'Idempotency-Key': `pay-${payForm.bookingId}-${Date.now()}` },
      });
      setShowPayModal(false);
      setSuccessMsg('Payment recorded successfully.');
      await loadData(1);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleCreateRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      await api.post('/refunds', refundForm, {
        headers: { 'Idempotency-Key': `ref-${refundForm.bookingId}-${Date.now()}` },
      });
      setShowRefundModal(false);
      setSuccessMsg('Refund processed successfully.');
      await loadData(1);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Payments &amp; Refunds</h5>
          <div className="text-muted small">
            Immutable payment ledger (pending/failed payments are excluded from collections)
          </div>
        </div>
        <div className="d-flex gap-2">
          {canRefund && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
              onClick={async () => {
                const list = await loadBookingsForSelect();
                setRefundForm({
                  bookingId: list[0]?.id || '',
                  amount: 0,
                  refundMethod: 'CASH',
                  reason: '',
                  referenceNumber: '',
                });
                setShowRefundModal(true);
              }}
            >
              <RotateCcw size={14} />
              <span>Process Refund</span>
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              className="btn btn-sm btn-primary d-flex align-items-center gap-1"
              onClick={async () => {
                const list = await loadBookingsForSelect();
                setPayForm({
                  bookingId: list[0]?.id || '',
                  paymentType: 'PARTIAL',
                  paymentMethod: 'UPI',
                  status: 'SUCCESS',
                  amount: 0,
                  referenceNumber: '',
                  notes: '',
                });
                setShowPayModal(true);
              }}
            >
              <Plus size={14} />
              <span>Record Payment</span>
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'payments' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('payments')}
          >
            Payments ({meta.total})
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'refunds' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('refunds')}
          >
            Refunds ({refunds.length})
          </button>
        </li>
      </ul>

      <div className="panel-card p-3">
        {loading ? (
          <div className="text-center text-muted py-4">Loading records...</div>
        ) : tab === 'payments' ? (
          <>
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>Receipt #</th>
                    <th>Date</th>
                    <th>Booking / Guest</th>
                    <th>Type</th>
                    <th>Method</th>
                    <th>Ref #</th>
                    <th>Status</th>
                    <th className="text-end">Amount</th>
                    <th className="text-end">Receipt</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className="fw-semibold small">{p.receiptNumber}</td>
                      <td className="small">{dayjs(p.paymentDate).format('DD MMM YY HH:mm')}</td>
                      <td className="small">
                        {p.booking.bookingNumber} — {p.booking.guest.fullName}
                      </td>
                      <td className="small">{p.paymentType}</td>
                      <td className="small">{p.paymentMethod}</td>
                      <td className="small">{p.referenceNumber || '-'}</td>
                      <td>
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="small text-end fw-semibold">₹{Number(p.amount).toFixed(2)}</td>
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary"
                          onClick={() =>
                            downloadAuthorizedFile(
                              `/payments/${p.id}/receipt-pdf`,
                              `${p.receiptNumber}.pdf`,
                              true,
                            )
                          }
                          title="Download Receipt PDF"
                        >
                          <FileText size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {payments.length === 0 && (
                    <tr>
                      <td colSpan={9} className="text-center text-muted py-4 small">
                        No payment records found
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <DataTablePagination meta={meta} onPageChange={(p) => loadData(p)} />
          </>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Refund #</th>
                  <th>Date</th>
                  <th>Booking / Guest</th>
                  <th>Method</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th className="text-end">Amount</th>
                </tr>
              </thead>
              <tbody>
                {refunds.map((r) => (
                  <tr key={r.id}>
                    <td className="fw-semibold small">{r.refundNumber}</td>
                    <td className="small">{dayjs(r.refundDate).format('DD MMM YY HH:mm')}</td>
                    <td className="small">
                      {r.booking.bookingNumber} — {r.booking.guest.fullName}
                    </td>
                    <td className="small">{r.refundMethod}</td>
                    <td className="small">{r.reason}</td>
                    <td>
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="small text-end fw-semibold text-danger">
                      -₹{Number(r.amount).toFixed(2)}
                    </td>
                  </tr>
                ))}
                {refunds.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center text-muted py-4 small">
                      No refunds processed
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Record Payment Modal */}
      {showPayModal && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleCreatePayment}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">Record Guest Payment</h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowPayModal(false)}
                  />
                </div>
                <div className="modal-body">
                  <div className="row g-2">
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Booking *</label>
                      <select
                        className="form-select form-select-sm"
                        required
                        value={payForm.bookingId}
                        onChange={(e) => setPayForm({ ...payForm, bookingId: e.target.value })}
                      >
                        {bookings.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.bookingNumber} — {b.guest.fullName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Payment Type</label>
                      <select
                        className="form-select form-select-sm"
                        value={payForm.paymentType}
                        onChange={(e) => setPayForm({ ...payForm, paymentType: e.target.value })}
                      >
                        <option value="ADVANCE">ADVANCE</option>
                        <option value="PARTIAL">PARTIAL</option>
                        <option value="FINAL">FINAL</option>
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Method</label>
                      <select
                        className="form-select form-select-sm"
                        value={payForm.paymentMethod}
                        onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}
                      >
                        <option value="UPI">UPI</option>
                        <option value="CASH">CASH</option>
                        <option value="CARD">CARD</option>
                        <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                        <option value="OTHER">OTHER</option>
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Amount (₹) *</label>
                      <input
                        type="number"
                        step="0.01"
                        min={0.01}
                        required
                        className="form-control form-control-sm"
                        value={payForm.amount}
                        onChange={(e) =>
                          setPayForm({ ...payForm, amount: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Status</label>
                      <select
                        className="form-select form-select-sm"
                        value={payForm.status}
                        onChange={(e) => setPayForm({ ...payForm, status: e.target.value })}
                      >
                        <option value="SUCCESS">SUCCESS</option>
                        <option value="PENDING">PENDING</option>
                        <option value="FAILED">FAILED</option>
                      </select>
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Reference Number</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        value={payForm.referenceNumber}
                        onChange={(e) =>
                          setPayForm({ ...payForm, referenceNumber: e.target.value })
                        }
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowPayModal(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary">
                    Save Payment
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Refund Modal */}
      {showRefundModal && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleCreateRefund}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">Process Refund</h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowRefundModal(false)}
                  />
                </div>
                <div className="modal-body">
                  <div className="row g-2">
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Booking *</label>
                      <select
                        className="form-select form-select-sm"
                        required
                        value={refundForm.bookingId}
                        onChange={(e) =>
                          setRefundForm({ ...refundForm, bookingId: e.target.value })
                        }
                      >
                        {bookings.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.bookingNumber} — {b.guest.fullName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Refund Amount (₹) *</label>
                      <input
                        type="number"
                        step="0.01"
                        min={0.01}
                        required
                        className="form-control form-control-sm"
                        value={refundForm.amount}
                        onChange={(e) =>
                          setRefundForm({ ...refundForm, amount: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Refund Method</label>
                      <select
                        className="form-select form-select-sm"
                        value={refundForm.refundMethod}
                        onChange={(e) =>
                          setRefundForm({ ...refundForm, refundMethod: e.target.value })
                        }
                      >
                        <option value="CASH">CASH</option>
                        <option value="UPI">UPI</option>
                        <option value="CARD">CARD</option>
                        <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                      </select>
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Reason *</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        required
                        value={refundForm.reason}
                        onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowRefundModal(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary">
                    Process Refund
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
