import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Eye, Plus, Search, UserCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Booking, Guest, PaginationMeta, Room } from '../../types';
import { DataTablePagination } from '../../components/DataTablePagination';
import { StatusBadge } from '../../components/StatusBadge';

export const BookingsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const canWrite = hasPermission('bookings:write');
  const canOverride = hasPermission('bookings:override_price');
  const canCancel = hasPermission('bookings:cancel');
  const canCheckIn = hasPermission('checkin:execute');

  const [bookings, setBookings] = useState<Booking[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Create Booking Modal
  const [showCreate, setShowCreate] = useState(false);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [availableRooms, setAvailableRooms] = useState<Room[]>([]);
  const [checkingAvail, setCheckingAvail] = useState(false);

  const [form, setForm] = useState({
    guestId: '',
    bookingType: 'NIGHTLY' as 'HOURLY' | 'NIGHTLY',
    source: 'PHONE' as Booking['source'],
    status: 'CONFIRMED' as 'CONFIRMED' | 'PENDING',
    expectedCheckIn: dayjs().add(1, 'hour').startOf('hour').format('YYYY-MM-DDTHH:mm'),
    expectedCheckOut: dayjs().add(1, 'day').hour(11).minute(0).format('YYYY-MM-DDTHH:mm'),
    roomId: '',
    adultsCount: 1,
    childrenCount: 0,
    notes: '',
    collectAdvance: false,
    advanceAmount: 0,
    advanceMethod: 'UPI' as 'CASH' | 'UPI' | 'CARD' | 'BANK_TRANSFER' | 'OTHER',
    advanceRef: '',
  });

  // Detail Modal
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [overrideAmount, setOverrideAmount] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');

  const loadBookings = useCallback(
    async (page = 1) => {
      setLoading(true);
      try {
        const res = await api.get('/bookings', {
          params: { page, limit: 20, search, status: statusFilter || undefined },
        });
        setBookings(res.data.data);
        setMeta(res.data.meta);
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [search, statusFilter],
  );

  useEffect(() => {
    loadBookings(1);
  }, [statusFilter]);

  const checkAvailability = useCallback(async () => {
    if (!form.expectedCheckIn || !form.expectedCheckOut) return;
    setCheckingAvail(true);
    try {
      const res = await api.get('/availability', {
        params: {
          checkIn: new Date(form.expectedCheckIn).toISOString(),
          checkOut: new Date(form.expectedCheckOut).toISOString(),
          bookingType: form.bookingType,
          minGuests: form.adultsCount + form.childrenCount,
        },
      });
      const list: Room[] = res.data.data;
      setAvailableRooms(list);
      if (list.length > 0 && !list.some((r) => r.id === form.roomId)) {
        setForm((prev) => ({ ...prev, roomId: list[0].id }));
      } else if (list.length === 0) {
        setForm((prev) => ({ ...prev, roomId: '' }));
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setCheckingAvail(false);
    }
  }, [form.expectedCheckIn, form.expectedCheckOut, form.bookingType, form.adultsCount, form.childrenCount, form.roomId]);

  const openCreateModal = async () => {
    setError(null);
    try {
      const gRes = await api.get('/guests', { params: { limit: 100 } });
      const guestList: Guest[] = gRes.data.data;
      setGuests(guestList);
      setForm((prev) => ({ ...prev, guestId: guestList[0]?.id || '' }));
      setShowCreate(true);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  useEffect(() => {
    if (showCreate) {
      checkAvailability();
    }
  }, [showCreate, form.expectedCheckIn, form.expectedCheckOut, form.bookingType, form.adultsCount, form.childrenCount]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      await api.post('/bookings', {
        guestId: form.guestId,
        roomId: form.roomId,
        bookingType: form.bookingType,
        source: form.source,
        status: form.status,
        expectedCheckIn: new Date(form.expectedCheckIn).toISOString(),
        expectedCheckOut: new Date(form.expectedCheckOut).toISOString(),
        adultsCount: form.adultsCount,
        childrenCount: form.childrenCount,
        notes: form.notes || null,
        ...(form.collectAdvance && form.advanceAmount > 0
          ? {
              advancePayment: {
                amount: form.advanceAmount,
                paymentMethod: form.advanceMethod,
                referenceNumber: form.advanceRef || null,
              },
            }
          : {}),
      });
      setShowCreate(false);
      setSuccessMsg('Booking created successfully.');
      await loadBookings(1);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const openDetail = async (id: string) => {
    setError(null);
    try {
      const res = await api.get(`/bookings/${id}`);
      setSelectedBooking(res.data.data);
      setOverrideAmount(res.data.data.overrideAmount || res.data.data.estimatedAmount);
      setOverrideReason('');
      setCancelReason('');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleOverridePrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBooking) return;
    try {
      await api.post(`/bookings/${selectedBooking.id}/override-price`, {
        overrideAmount: Number(overrideAmount),
        overrideReason,
      });
      setSuccessMsg('Price override saved.');
      await openDetail(selectedBooking.id);
      await loadBookings(meta.page);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleCancelBooking = async (status: 'CANCELLED' | 'NO_SHOW') => {
    if (!selectedBooking || !cancelReason.trim()) {
      setError('Please enter a reason before cancelling');
      return;
    }
    try {
      await api.post(`/bookings/${selectedBooking.id}/cancel`, {
        status,
        reason: cancelReason,
      });
      setSuccessMsg(`Booking marked as ${status}.`);
      setSelectedBooking(null);
      await loadBookings(meta.page);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleCheckInFromBooking = async (booking: Booking) => {
    setError(null);
    try {
      await api.post('/check-in', {
        bookingId: booking.id,
        actualCheckInAt: new Date().toISOString(),
      });
      setSelectedBooking(null);
      navigate('/stays');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Bookings &amp; Reservations</h5>
          <div className="text-muted small">
            Hourly &amp; nightly reservations with backend availability verification
          </div>
        </div>
        {canWrite && (
          <button
            type="button"
            className="btn btn-sm btn-primary d-flex align-items-center gap-1"
            onClick={openCreateModal}
          >
            <Plus size={14} />
            <span>New Booking</span>
          </button>
        )}
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <div className="panel-card p-3 mb-3">
        <form
          className="row g-2 align-items-center"
          onSubmit={(e) => {
            e.preventDefault();
            loadBookings(1);
          }}
        >
          <div className="col-md-5">
            <div className="input-group input-group-sm">
              <span className="input-group-text bg-white">
                <Search size={14} />
              </span>
              <input
                type="text"
                className="form-control"
                placeholder="Search booking #, guest name, or mobile..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
          <div className="col-md-3">
            <select
              className="form-select form-select-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="CONFIRMED">Confirmed</option>
              <option value="PENDING">Pending</option>
              <option value="CHECKED_IN">Checked In</option>
              <option value="CHECKED_OUT">Checked Out</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="NO_SHOW">No Show</option>
            </select>
          </div>
          <div className="col-md-2">
            <button type="submit" className="btn btn-sm btn-outline-primary w-100">
              Filter
            </button>
          </div>
        </form>
      </div>

      <div className="panel-card p-3">
        {loading ? (
          <div className="text-center text-muted py-4">Loading bookings...</div>
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>Booking #</th>
                    <th>Guest</th>
                    <th>Room</th>
                    <th>Type / Source</th>
                    <th>Check-In</th>
                    <th>Check-Out</th>
                    <th>Status</th>
                    <th className="text-end">Estimate</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {bookings.map((b) => (
                    <tr key={b.id}>
                      <td className="fw-semibold small">{b.bookingNumber}</td>
                      <td className="small">
                        {b.guest.fullName}
                        <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                          {b.guest.mobile}
                        </div>
                      </td>
                      <td className="small fw-semibold">
                        {b.bookingRooms.map((r) => r.room.roomNumber).join(', ')}
                      </td>
                      <td className="small">
                        {b.bookingType}
                        <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                          {b.source}
                        </div>
                      </td>
                      <td className="small">{dayjs(b.expectedCheckIn).format('DD MMM YY HH:mm')}</td>
                      <td className="small">
                        {dayjs(b.expectedCheckOut).format('DD MMM YY HH:mm')}
                      </td>
                      <td>
                        <StatusBadge status={b.status} />
                      </td>
                      <td className="small text-end">
                        ₹{Number(b.overrideAmount ?? b.estimatedAmount).toFixed(2)}
                      </td>
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary me-1"
                          onClick={() => openDetail(b.id)}
                        >
                          <Eye size={13} />
                        </button>
                        {canCheckIn && ['PENDING', 'CONFIRMED'].includes(b.status) && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => handleCheckInFromBooking(b)}
                            title="Check In Now"
                          >
                            <UserCheck size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {bookings.length === 0 && (
                    <tr>
                      <td colSpan={9} className="text-center text-muted py-4 small">
                        No bookings match your filters
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <DataTablePagination meta={meta} onPageChange={(p) => loadBookings(p)} />
          </>
        )}
      </div>

      {/* Create Booking Modal */}
      {showCreate && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <form onSubmit={handleCreate}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">Create New Reservation</h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowCreate(false)}
                  />
                </div>
                <div className="modal-body">
                  <div className="row g-2">
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Guest *</label>
                      <select
                        className="form-select form-select-sm"
                        required
                        value={form.guestId}
                        onChange={(e) => setForm({ ...form, guestId: e.target.value })}
                      >
                        <option value="">Select guest...</option>
                        {guests.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.fullName} ({g.mobile})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Booking Type</label>
                      <select
                        className="form-select form-select-sm"
                        value={form.bookingType}
                        onChange={(e) =>
                          setForm({ ...form, bookingType: e.target.value as 'HOURLY' | 'NIGHTLY' })
                        }
                      >
                        <option value="NIGHTLY">NIGHTLY</option>
                        <option value="HOURLY">HOURLY</option>
                      </select>
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Source</label>
                      <select
                        className="form-select form-select-sm"
                        value={form.source}
                        onChange={(e) =>
                          setForm({ ...form, source: e.target.value as Booking['source'] })
                        }
                      >
                        <option value="PHONE">PHONE</option>
                        <option value="WALK_IN">WALK_IN</option>
                        <option value="ONLINE">ONLINE</option>
                        <option value="OTHER">OTHER</option>
                      </select>
                    </div>

                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Expected Check-In</label>
                      <input
                        type="datetime-local"
                        className="form-control form-control-sm"
                        required
                        value={form.expectedCheckIn}
                        onChange={(e) => setForm({ ...form, expectedCheckIn: e.target.value })}
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Expected Check-Out</label>
                      <input
                        type="datetime-local"
                        className="form-control form-control-sm"
                        required
                        value={form.expectedCheckOut}
                        onChange={(e) => setForm({ ...form, expectedCheckOut: e.target.value })}
                      />
                    </div>
                    <div className="col-md-2">
                      <label className="form-label small fw-semibold">Adults</label>
                      <input
                        type="number"
                        min={1}
                        className="form-control form-control-sm"
                        value={form.adultsCount}
                        onChange={(e) => setForm({ ...form, adultsCount: Number(e.target.value) })}
                      />
                    </div>
                    <div className="col-md-2">
                      <label className="form-label small fw-semibold">Children</label>
                      <input
                        type="number"
                        min={0}
                        className="form-control form-control-sm"
                        value={form.childrenCount}
                        onChange={(e) =>
                          setForm({ ...form, childrenCount: Number(e.target.value) })
                        }
                      />
                    </div>

                    <div className="col-12">
                      <label className="form-label small fw-semibold">
                        Available Room * {checkingAvail && '(checking availability...)'}
                      </label>
                      <select
                        className="form-select form-select-sm"
                        required
                        value={form.roomId}
                        onChange={(e) => setForm({ ...form, roomId: e.target.value })}
                      >
                        {availableRooms.length === 0 && (
                          <option value="">No rooms available for selected window</option>
                        )}
                        {availableRooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            Room {r.roomNumber} - {r.roomType.name} (Max {r.maxGuests}) — Est: ₹
                            {r.estimatedAmount || '0.00'}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="col-12 mt-2">
                      <div className="form-check">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          id="collectAdv"
                          checked={form.collectAdvance}
                          onChange={(e) => setForm({ ...form, collectAdvance: e.target.checked })}
                        />
                        <label className="form-check-label small fw-semibold" htmlFor="collectAdv">
                          Record Advance Payment Now
                        </label>
                      </div>
                    </div>

                    {form.collectAdvance && (
                      <>
                        <div className="col-md-4">
                          <label className="form-label small fw-semibold">Advance Amount (₹)</label>
                          <input
                            type="number"
                            step="0.01"
                            min={1}
                            className="form-control form-control-sm"
                            value={form.advanceAmount}
                            onChange={(e) =>
                              setForm({ ...form, advanceAmount: Number(e.target.value) })
                            }
                          />
                        </div>
                        <div className="col-md-4">
                          <label className="form-label small fw-semibold">Method</label>
                          <select
                            className="form-select form-select-sm"
                            value={form.advanceMethod}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                advanceMethod: e.target.value as typeof form.advanceMethod,
                              })
                            }
                          >
                            <option value="UPI">UPI</option>
                            <option value="CASH">CASH</option>
                            <option value="CARD">CARD</option>
                            <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                          </select>
                        </div>
                        <div className="col-md-4">
                          <label className="form-label small fw-semibold">Reference #</label>
                          <input
                            type="text"
                            className="form-control form-control-sm"
                            value={form.advanceRef}
                            onChange={(e) => setForm({ ...form, advanceRef: e.target.value })}
                          />
                        </div>
                      </>
                    )}

                    <div className="col-12">
                      <label className="form-label small fw-semibold">Notes</label>
                      <textarea
                        rows={2}
                        className="form-control form-control-sm"
                        value={form.notes}
                        onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowCreate(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-sm btn-primary"
                    disabled={!form.roomId || !form.guestId}
                  >
                    Create Booking
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Booking Detail Modal */}
      {selectedBooking && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header py-2">
                <h6 className="modal-title mb-0">
                  Booking {selectedBooking.bookingNumber} <StatusBadge status={selectedBooking.status} />
                </h6>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setSelectedBooking(null)}
                />
              </div>
              <div className="modal-body small">
                <div className="row g-2 mb-3">
                  <div className="col-md-6">
                    <div>
                      <strong>Guest:</strong> {selectedBooking.guest.fullName} ({selectedBooking.guest.mobile})
                    </div>
                    <div>
                      <strong>Room:</strong>{' '}
                      {selectedBooking.bookingRooms.map((r) => r.room.roomNumber).join(', ')}
                    </div>
                    <div>
                      <strong>Type / Source:</strong> {selectedBooking.bookingType} / {selectedBooking.source}
                    </div>
                  </div>
                  <div className="col-md-6">
                    <div>
                      <strong>Check-In:</strong>{' '}
                      {dayjs(selectedBooking.expectedCheckIn).format('DD MMM YYYY HH:mm')}
                    </div>
                    <div>
                      <strong>Check-Out:</strong>{' '}
                      {dayjs(selectedBooking.expectedCheckOut).format('DD MMM YYYY HH:mm')}
                    </div>
                    <div>
                      <strong>Estimated Room Total:</strong> ₹
                      {Number(selectedBooking.estimatedAmount).toFixed(2)}
                      {selectedBooking.overrideAmount && (
                        <span className="ms-2 text-primary-navy fw-semibold">
                          (Override: ₹{Number(selectedBooking.overrideAmount).toFixed(2)})
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {canOverride && !['CHECKED_OUT', 'CANCELLED'].includes(selectedBooking.status) && (
                  <form onSubmit={handleOverridePrice} className="border rounded p-2 bg-light mb-3">
                    <div className="fw-semibold mb-1">Authorized Price Override</div>
                    <div className="row g-2">
                      <div className="col-md-3">
                        <input
                          type="number"
                          step="0.01"
                          className="form-control form-control-sm"
                          placeholder="Amount"
                          required
                          value={overrideAmount}
                          onChange={(e) => setOverrideAmount(e.target.value)}
                        />
                      </div>
                      <div className="col-md-6">
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Reason for price override (required)"
                          required
                          value={overrideReason}
                          onChange={(e) => setOverrideReason(e.target.value)}
                        />
                      </div>
                      <div className="col-md-3">
                        <button type="submit" className="btn btn-sm btn-outline-primary w-100">
                          Apply Override
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {canCancel && ['PENDING', 'CONFIRMED'].includes(selectedBooking.status) && (
                  <div className="border rounded p-2 bg-light">
                    <div className="fw-semibold mb-1">Cancel / No-Show Booking</div>
                    <div className="row g-2">
                      <div className="col-md-6">
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Cancellation / no-show reason"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                        />
                      </div>
                      <div className="col-md-3">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-danger w-100"
                          onClick={() => handleCancelBooking('CANCELLED')}
                        >
                          Cancel Booking
                        </button>
                      </div>
                      <div className="col-md-3">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary w-100"
                          onClick={() => handleCancelBooking('NO_SHOW')}
                        >
                          Mark No-Show
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <div className="modal-footer py-2">
                {canCheckIn && ['PENDING', 'CONFIRMED'].includes(selectedBooking.status) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => handleCheckInFromBooking(selectedBooking)}
                  >
                    Check In Guest
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  onClick={() => setSelectedBooking(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
