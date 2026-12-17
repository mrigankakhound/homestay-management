import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import {
  ArrowRightLeft,
  Clock,
  FileText,
  LogOut,
  PlusCircle,
  Search,
  UserPlus,
} from 'lucide-react';
import { api, downloadAuthorizedFile, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Booking, Guest, PaginationMeta, Room, Stay } from '../../types';
import { DataTablePagination } from '../../components/DataTablePagination';
import { StatusBadge } from '../../components/StatusBadge';

interface BillingPreview {
  actualMinutes: number;
  billableUnits: string;
  billableUnitLabel: string;
  baseRoomCharge: string;
  additionalHours: string;
  additionalHoursCharge: string;
  earlyCheckInCharge: string;
  lateCheckOutCharge: string;
  extraGuestChargeTotal: string;
  roomChargesNetBeforeDiscount: string;
  extraChargesSubtotal: string;
  discountAmount: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  taxAmount: string;
  grandTotal: string;
  lines: Array<{
    description: string;
    quantity: string;
    unitPrice: string;
    taxPercentage: string;
    taxAmount: string;
    totalAmount: string;
  }>;
}

export const StaysPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canCheckIn = hasPermission('checkin:execute');
  const canCheckOut = hasPermission('checkout:execute');
  const canExtend = hasPermission('stays:extend');
  const canTransfer = hasPermission('stays:transfer');
  const canAddCharge = hasPermission('charges:write');

  const [stays, setStays] = useState<Stay[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState('ACTIVE');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Walk-In Modal
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [availRooms, setAvailRooms] = useState<Room[]>([]);
  const [existingGuests, setExistingGuests] = useState<Guest[]>([]);
  const [useExistingGuest, setUseExistingGuest] = useState(false);
  const [walkInForm, setWalkInForm] = useState({
    guestId: '',
    fullName: '',
    mobile: '',
    email: '',
    address: '',
    idProofType: 'Aadhaar',
    idProofNumber: '',
    bookingType: 'NIGHTLY' as 'HOURLY' | 'NIGHTLY',
    actualCheckInAt: dayjs().format('YYYY-MM-DDTHH:mm'),
    expectedCheckOutAt: dayjs().add(1, 'day').hour(11).minute(0).format('YYYY-MM-DDTHH:mm'),
    roomId: '',
    adultsCount: 1,
    childrenCount: 0,
    notes: '',
    collectAdvance: false,
    advanceAmount: 0,
    advanceMethod: 'CASH' as 'CASH' | 'UPI' | 'CARD' | 'BANK_TRANSFER',
  });

  // Check-In Existing Booking Modal
  const [showReservationCheckIn, setShowReservationCheckIn] = useState(false);
  const [pendingBookings, setPendingBookings] = useState<Booking[]>([]);
  const [selectedBookingId, setSelectedBookingId] = useState('');

  // Active Stay Manage Modal (Charges / Extend / Transfer)
  const [activeDetail, setActiveDetail] = useState<{
    stay: Stay;
    billingPreview: BillingPreview;
    totalPaid: string;
    remainingBalance: string;
  } | null>(null);
  const [chargeForm, setChargeForm] = useState({
    category: 'FOOD',
    description: '',
    quantity: 1,
    unitPrice: 0,
    taxApplicable: true,
  });
  const [extendCheckOut, setExtendCheckOut] = useState('');
  const [transferRoomId, setTransferRoomId] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [allActiveRooms, setAllActiveRooms] = useState<Room[]>([]);

  // Checkout Modal
  const [checkoutCtx, setCheckoutCtx] = useState<{
    stay: Stay;
    billing: BillingPreview;
    totalPaid: string;
    totalRefunded: string;
    remainingBalance: string;
  } | null>(null);
  const [checkoutTime, setCheckoutTime] = useState(dayjs().format('YYYY-MM-DDTHH:mm'));
  const [discountAmount, setDiscountAmount] = useState(0);
  const [discountReason, setDiscountReason] = useState('');
  const [collectFinal, setCollectFinal] = useState(true);
  const [finalPayAmount, setFinalPayAmount] = useState(0);
  const [finalPayMethod, setFinalPayMethod] = useState<'CASH' | 'UPI' | 'CARD' | 'BANK_TRANSFER'>('UPI');
  const [finalPayRef, setFinalPayRef] = useState('');
  const [generatedInvoice, setGeneratedInvoice] = useState<{ id: string; invoiceNumber: string } | null>(null);

  const loadStays = useCallback(
    async (page = 1) => {
      setLoading(true);
      try {
        const res = await api.get('/stays', {
          params: { page, limit: 20, status: statusFilter || undefined, search },
        });
        setStays(res.data.data);
        setMeta(res.data.meta);
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [statusFilter, search],
  );

  useEffect(() => {
    loadStays(1);
  }, [statusFilter]);

  const loadWalkInAvail = useCallback(async () => {
    try {
      const res = await api.get('/availability', {
        params: {
          checkIn: new Date(walkInForm.actualCheckInAt).toISOString(),
          checkOut: new Date(walkInForm.expectedCheckOutAt).toISOString(),
          bookingType: walkInForm.bookingType,
          minGuests: walkInForm.adultsCount + walkInForm.childrenCount,
        },
      });
      const list: Room[] = res.data.data;
      setAvailRooms(list);
      if (list.length > 0 && !list.some((r) => r.id === walkInForm.roomId)) {
        setWalkInForm((p) => ({ ...p, roomId: list[0].id }));
      }
    } catch {
      // handled on submit if invalid dates
    }
  }, [
    walkInForm.actualCheckInAt,
    walkInForm.expectedCheckOutAt,
    walkInForm.bookingType,
    walkInForm.adultsCount,
    walkInForm.childrenCount,
    walkInForm.roomId,
  ]);

  useEffect(() => {
    if (showWalkIn) loadWalkInAvail();
  }, [showWalkIn, walkInForm.actualCheckInAt, walkInForm.expectedCheckOutAt, walkInForm.bookingType, walkInForm.adultsCount, walkInForm.childrenCount]);

  const openWalkIn = async () => {
    setError(null);
    try {
      const gRes = await api.get('/guests', { params: { limit: 100 } });
      setExistingGuests(gRes.data.data);
      setWalkInForm((p) => ({
        ...p,
        guestId: gRes.data.data[0]?.id || '',
        actualCheckInAt: dayjs().format('YYYY-MM-DDTHH:mm'),
        expectedCheckOutAt: dayjs().add(1, 'day').hour(11).minute(0).format('YYYY-MM-DDTHH:mm'),
      }));
      setShowWalkIn(true);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleWalkInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/check-in/walk-in', {
        ...(useExistingGuest
          ? { guestId: walkInForm.guestId }
          : {
              guest: {
                fullName: walkInForm.fullName,
                mobile: walkInForm.mobile,
                email: walkInForm.email || null,
                address: walkInForm.address || null,
                idProofType: walkInForm.idProofType || null,
                idProofNumber: walkInForm.idProofNumber || null,
                adultsCount: walkInForm.adultsCount,
                childrenCount: walkInForm.childrenCount,
              },
            }),
        roomId: walkInForm.roomId,
        bookingType: walkInForm.bookingType,
        actualCheckInAt: new Date(walkInForm.actualCheckInAt).toISOString(),
        expectedCheckOutAt: new Date(walkInForm.expectedCheckOutAt).toISOString(),
        adultsCount: walkInForm.adultsCount,
        childrenCount: walkInForm.childrenCount,
        notes: walkInForm.notes || null,
        ...(walkInForm.collectAdvance && walkInForm.advanceAmount > 0
          ? {
              advancePayment: {
                amount: walkInForm.advanceAmount,
                paymentMethod: walkInForm.advanceMethod,
              },
            }
          : {}),
      });
      setShowWalkIn(false);
      setSuccessMsg('Walk-in guest checked in.');
      await loadStays(1);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const openReservationCheckIn = async () => {
    setError(null);
    try {
      const res = await api.get('/bookings', { params: { status: 'CONFIRMED', limit: 50 } });
      setPendingBookings(res.data.data);
      setSelectedBookingId(res.data.data[0]?.id || '');
      setShowReservationCheckIn(true);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleConfirmReservationCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/check-in', {
        bookingId: selectedBookingId,
        actualCheckInAt: new Date().toISOString(),
      });
      setShowReservationCheckIn(false);
      setSuccessMsg('Guest checked in from reservation.');
      await loadStays(1);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const openStayDetail = async (stayId: string) => {
    setError(null);
    try {
      const [sRes, rRes] = await Promise.all([api.get(`/stays/${stayId}`), api.get('/rooms')]);
      setActiveDetail(sRes.data.data);
      setExtendCheckOut(dayjs(sRes.data.data.stay.expectedCheckOutAt).format('YYYY-MM-DDTHH:mm'));
      const roomsList: Room[] = rRes.data.data;
      setAllActiveRooms(
        roomsList.filter(
          (r) => r.operationalStatus === 'ACTIVE' && r.id !== sRes.data.data.stay.roomId,
        ),
      );
      setTransferRoomId('');
      setTransferReason('');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleAddCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDetail) return;
    setError(null);
    try {
      await api.post('/charges', {
        stayId: activeDetail.stay.id,
        ...chargeForm,
      });
      setChargeForm({
        category: 'FOOD',
        description: '',
        quantity: 1,
        unitPrice: 0,
        taxApplicable: true,
      });
      setSuccessMsg('Charge added to stay.');
      await openStayDetail(activeDetail.stay.id);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleExtendStay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDetail) return;
    setError(null);
    try {
      await api.post(`/stays/${activeDetail.stay.id}/extend`, {
        newExpectedCheckOutAt: new Date(extendCheckOut).toISOString(),
      });
      setSuccessMsg('Stay extended successfully.');
      await openStayDetail(activeDetail.stay.id);
      await loadStays(meta.page);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleTransferRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDetail || !transferRoomId) return;
    setError(null);
    try {
      await api.post(`/stays/${activeDetail.stay.id}/transfer`, {
        toRoomId: transferRoomId,
        reason: transferReason,
      });
      setSuccessMsg('Room transferred successfully.');
      await openStayDetail(activeDetail.stay.id);
      await loadStays(meta.page);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const openCheckout = async (stayId: string, timeStr?: string, disc?: number) => {
    setError(null);
    setGeneratedInvoice(null);
    const outTime = timeStr || dayjs().format('YYYY-MM-DDTHH:mm');
    const discVal = disc ?? 0;
    try {
      const res = await api.get(`/checkout/${stayId}/preview`, {
        params: {
          actualCheckOutAt: new Date(outTime).toISOString(),
          discountAmount: discVal,
        },
      });
      setCheckoutCtx(res.data.data);
      setCheckoutTime(outTime);
      setDiscountAmount(discVal);
      const bal = Number(res.data.data.remainingBalance);
      setFinalPayAmount(bal);
      setCollectFinal(bal > 0);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleCompleteCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutCtx) return;
    setError(null);
    try {
      const res = await api.post(
        `/checkout/${checkoutCtx.stay.id}`,
        {
          actualCheckOutAt: new Date(checkoutTime).toISOString(),
          discountAmount,
          discountReason: discountReason || null,
          ...(collectFinal && finalPayAmount > 0
            ? {
                finalPayment: {
                  amount: finalPayAmount,
                  paymentMethod: finalPayMethod,
                  referenceNumber: finalPayRef || null,
                },
              }
            : {}),
        },
        {
          headers: {
            'Idempotency-Key': `checkout-${checkoutCtx.stay.id}-${Date.now()}`,
          },
        },
      );
      setGeneratedInvoice({
        id: res.data.data.invoice.id,
        invoiceNumber: res.data.data.invoice.invoiceNumber,
      });
      setSuccessMsg(`Checkout completed! Invoice ${res.data.data.invoice.invoiceNumber} generated.`);
      await loadStays(meta.page);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Check-In &amp; Active Stays</h5>
          <div className="text-muted small">
            Walk-in check-ins, room transfers, extra charges, extensions, and checkout billing
          </div>
        </div>
        {canCheckIn && (
          <div className="d-flex gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              onClick={openReservationCheckIn}
            >
              Check In Reservation
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary d-flex align-items-center gap-1"
              onClick={openWalkIn}
            >
              <UserPlus size={14} />
              <span>Walk-In Check-In</span>
            </button>
          </div>
        )}
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <div className="panel-card p-3 mb-3">
        <form
          className="row g-2 align-items-center"
          onSubmit={(e) => {
            e.preventDefault();
            loadStays(1);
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
                placeholder="Search guest, room #, or booking #..."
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
              <option value="ACTIVE">Active Stays</option>
              <option value="CHECKED_OUT">Checked Out</option>
              <option value="">All Stays</option>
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
          <div className="text-center text-muted py-4">Loading stays...</div>
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Booking #</th>
                    <th>Guest</th>
                    <th>Type</th>
                    <th>Checked In</th>
                    <th>Expected Checkout</th>
                    <th>Status</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {stays.map((s) => (
                    <tr key={s.id}>
                      <td className="fw-bold">Room {s.room.roomNumber}</td>
                      <td className="small">{s.booking.bookingNumber}</td>
                      <td className="small">
                        {s.guest.fullName}
                        <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                          {s.guest.mobile}
                        </div>
                      </td>
                      <td className="small">{s.booking.bookingType}</td>
                      <td className="small">{dayjs(s.checkInAt).format('DD MMM YY HH:mm')}</td>
                      <td className="small">
                        {dayjs(s.expectedCheckOutAt).format('DD MMM YY HH:mm')}
                      </td>
                      <td>
                        <StatusBadge status={s.status} />
                      </td>
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary me-1"
                          onClick={() => openStayDetail(s.id)}
                        >
                          Manage
                        </button>
                        {s.status === 'ACTIVE' && canCheckOut && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => openCheckout(s.id)}
                          >
                            <LogOut size={13} className="me-1" />
                            Checkout
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {stays.length === 0 && (
                    <tr>
                      <td colSpan={8} className="text-center text-muted py-4 small">
                        No stays found
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <DataTablePagination meta={meta} onPageChange={(p) => loadStays(p)} />
          </>
        )}
      </div>

      {/* Walk-In Check-In Modal */}
      {showWalkIn && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <form onSubmit={handleWalkInSubmit}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">Walk-In Check-In</h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowWalkIn(false)}
                  />
                </div>
                <div className="modal-body">
                  <div className="form-check mb-2">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="useExistGuest"
                      checked={useExistingGuest}
                      onChange={(e) => setUseExistingGuest(e.target.checked)}
                    />
                    <label className="form-check-label small fw-semibold" htmlFor="useExistGuest">
                      Select Returning Guest
                    </label>
                  </div>

                  {useExistingGuest ? (
                    <div className="mb-3">
                      <select
                        className="form-select form-select-sm"
                        value={walkInForm.guestId}
                        onChange={(e) => setWalkInForm({ ...walkInForm, guestId: e.target.value })}
                      >
                        {existingGuests.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.fullName} ({g.mobile})
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="row g-2 mb-3 border rounded p-2 bg-light">
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Guest Full Name *</label>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          required
                          value={walkInForm.fullName}
                          onChange={(e) =>
                            setWalkInForm({ ...walkInForm, fullName: e.target.value })
                          }
                        />
                      </div>
                      <div className="col-md-6">
                        <label className="form-label small fw-semibold">Mobile *</label>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          required
                          value={walkInForm.mobile}
                          onChange={(e) => setWalkInForm({ ...walkInForm, mobile: e.target.value })}
                        />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label small fw-semibold">ID Proof Type</label>
                        <select
                          className="form-select form-select-sm"
                          value={walkInForm.idProofType}
                          onChange={(e) =>
                            setWalkInForm({ ...walkInForm, idProofType: e.target.value })
                          }
                        >
                          <option value="Aadhaar">Aadhaar</option>
                          <option value="Passport">Passport</option>
                          <option value="Driving License">Driving License</option>
                        </select>
                      </div>
                      <div className="col-md-4">
                        <label className="form-label small fw-semibold">ID Proof Number</label>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          value={walkInForm.idProofNumber}
                          onChange={(e) =>
                            setWalkInForm({ ...walkInForm, idProofNumber: e.target.value })
                          }
                        />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label small fw-semibold">Address</label>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          value={walkInForm.address}
                          onChange={(e) =>
                            setWalkInForm({ ...walkInForm, address: e.target.value })
                          }
                        />
                      </div>
                    </div>
                  )}

                  <div className="row g-2">
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Booking Type</label>
                      <select
                        className="form-select form-select-sm"
                        value={walkInForm.bookingType}
                        onChange={(e) =>
                          setWalkInForm({
                            ...walkInForm,
                            bookingType: e.target.value as 'HOURLY' | 'NIGHTLY',
                          })
                        }
                      >
                        <option value="NIGHTLY">NIGHTLY</option>
                        <option value="HOURLY">HOURLY</option>
                      </select>
                    </div>
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Check-In Time</label>
                      <input
                        type="datetime-local"
                        className="form-control form-control-sm"
                        required
                        value={walkInForm.actualCheckInAt}
                        onChange={(e) =>
                          setWalkInForm({ ...walkInForm, actualCheckInAt: e.target.value })
                        }
                      />
                    </div>
                    <div className="col-md-5">
                      <label className="form-label small fw-semibold">Expected Check-Out</label>
                      <input
                        type="datetime-local"
                        className="form-control form-control-sm"
                        required
                        value={walkInForm.expectedCheckOutAt}
                        onChange={(e) =>
                          setWalkInForm({ ...walkInForm, expectedCheckOutAt: e.target.value })
                        }
                      />
                    </div>
                    <div className="col-md-8">
                      <label className="form-label small fw-semibold">Available Room *</label>
                      <select
                        className="form-select form-select-sm"
                        required
                        value={walkInForm.roomId}
                        onChange={(e) => setWalkInForm({ ...walkInForm, roomId: e.target.value })}
                      >
                        {availRooms.length === 0 && <option value="">No rooms available</option>}
                        {availRooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            Room {r.roomNumber} ({r.roomType.name}) — Est: ₹
                            {r.estimatedAmount || '0.00'}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-2">
                      <label className="form-label small fw-semibold">Adults</label>
                      <input
                        type="number"
                        min={1}
                        className="form-control form-control-sm"
                        value={walkInForm.adultsCount}
                        onChange={(e) =>
                          setWalkInForm({ ...walkInForm, adultsCount: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="col-md-2">
                      <label className="form-label small fw-semibold">Children</label>
                      <input
                        type="number"
                        min={0}
                        className="form-control form-control-sm"
                        value={walkInForm.childrenCount}
                        onChange={(e) =>
                          setWalkInForm({ ...walkInForm, childrenCount: Number(e.target.value) })
                        }
                      />
                    </div>

                    <div className="col-12 mt-2">
                      <div className="form-check">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          id="walkInAdv"
                          checked={walkInForm.collectAdvance}
                          onChange={(e) =>
                            setWalkInForm({ ...walkInForm, collectAdvance: e.target.checked })
                          }
                        />
                        <label className="form-check-label small fw-semibold" htmlFor="walkInAdv">
                          Collect Advance Payment
                        </label>
                      </div>
                    </div>
                    {walkInForm.collectAdvance && (
                      <>
                        <div className="col-md-4">
                          <input
                            type="number"
                            step="0.01"
                            className="form-control form-control-sm"
                            placeholder="Amount (₹)"
                            value={walkInForm.advanceAmount}
                            onChange={(e) =>
                              setWalkInForm({
                                ...walkInForm,
                                advanceAmount: Number(e.target.value),
                              })
                            }
                          />
                        </div>
                        <div className="col-md-4">
                          <select
                            className="form-select form-select-sm"
                            value={walkInForm.advanceMethod}
                            onChange={(e) =>
                              setWalkInForm({
                                ...walkInForm,
                                advanceMethod: e.target.value as typeof walkInForm.advanceMethod,
                              })
                            }
                          >
                            <option value="CASH">CASH</option>
                            <option value="UPI">UPI</option>
                            <option value="CARD">CARD</option>
                            <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                          </select>
                        </div>
                      </>
                    )}
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowWalkIn(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-sm btn-primary"
                    disabled={!walkInForm.roomId}
                  >
                    Confirm Check-In
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Check-In Confirmed Reservation Modal */}
      {showReservationCheckIn && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleConfirmReservationCheckIn}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">Check In Reservation</h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowReservationCheckIn(false)}
                  />
                </div>
                <div className="modal-body">
                  <label className="form-label small fw-semibold">Confirmed Booking</label>
                  <select
                    className="form-select form-select-sm"
                    required
                    value={selectedBookingId}
                    onChange={(e) => setSelectedBookingId(e.target.value)}
                  >
                    {pendingBookings.length === 0 && (
                      <option value="">No confirmed bookings waiting</option>
                    )}
                    {pendingBookings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bookingNumber} — {b.guest.fullName} (Rm{' '}
                        {b.bookingRooms.map((r) => r.room.roomNumber).join(', ')})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowReservationCheckIn(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-sm btn-primary"
                    disabled={!selectedBookingId}
                  >
                    Confirm Check-In
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Manage Active Stay Modal (Charges, Extend, Transfer) */}
      {activeDetail && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header py-2">
                <h6 className="modal-title mb-0">
                  Stay: Room {activeDetail.stay.room.roomNumber} — {activeDetail.stay.guest.fullName}
                </h6>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setActiveDetail(null)}
                />
              </div>
              <div className="modal-body small">
                <div className="row g-2 mb-3 p-2 bg-light border rounded">
                  <div className="col-md-4">
                    <strong>Booking:</strong> {activeDetail.stay.booking.bookingNumber}
                  </div>
                  <div className="col-md-4">
                    <strong>Check-In:</strong>{' '}
                    {dayjs(activeDetail.stay.checkInAt).format('DD MMM YY HH:mm')}
                  </div>
                  <div className="col-md-4">
                    <strong>Current Bill Est:</strong> ₹{activeDetail.billingPreview.grandTotal} (Paid: ₹
                    {activeDetail.totalPaid})
                  </div>
                </div>

                {/* Additional Charges List */}
                <h6 className="fw-bold small mb-2">Additional Charges</h6>
                <div className="table-responsive mb-2">
                  <table className="table table-sm mb-0">
                    <thead>
                      <tr>
                        <th>Category</th>
                        <th>Description</th>
                        <th>Qty</th>
                        <th>Unit Price</th>
                        <th>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(activeDetail.stay.charges || []).map((c) => (
                        <tr key={c.id}>
                          <td>{c.category}</td>
                          <td>{c.description}</td>
                          <td>{Number(c.quantity)}</td>
                          <td>₹{Number(c.unitPrice).toFixed(2)}</td>
                          <td>₹{Number(c.totalAmount).toFixed(2)}</td>
                        </tr>
                      ))}
                      {(activeDetail.stay.charges || []).length === 0 && (
                        <tr>
                          <td colSpan={5} className="text-center text-muted py-2">
                            No additional charges
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {activeDetail.stay.status === 'ACTIVE' && canAddCharge && (
                  <form onSubmit={handleAddCharge} className="border rounded p-2 mb-3">
                    <div className="fw-semibold mb-1">
                      <PlusCircle size={13} className="me-1" /> Add Charge
                    </div>
                    <div className="row g-2">
                      <div className="col-md-3">
                        <select
                          className="form-select form-select-sm"
                          value={chargeForm.category}
                          onChange={(e) =>
                            setChargeForm({ ...chargeForm, category: e.target.value })
                          }
                        >
                          <option value="FOOD">FOOD</option>
                          <option value="LAUNDRY">LAUNDRY</option>
                          <option value="EXTRA_BED">EXTRA_BED</option>
                          <option value="EXTRA_GUEST">EXTRA_GUEST</option>
                          <option value="ROOM_SERVICE">ROOM_SERVICE</option>
                          <option value="OTHER">OTHER</option>
                        </select>
                      </div>
                      <div className="col-md-4">
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Description"
                          required
                          value={chargeForm.description}
                          onChange={(e) =>
                            setChargeForm({ ...chargeForm, description: e.target.value })
                          }
                        />
                      </div>
                      <div className="col-md-2">
                        <input
                          type="number"
                          min={1}
                          step="1"
                          className="form-control form-control-sm"
                          placeholder="Qty"
                          required
                          value={chargeForm.quantity}
                          onChange={(e) =>
                            setChargeForm({ ...chargeForm, quantity: Number(e.target.value) })
                          }
                        />
                      </div>
                      <div className="col-md-2">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          className="form-control form-control-sm"
                          placeholder="Price"
                          required
                          value={chargeForm.unitPrice}
                          onChange={(e) =>
                            setChargeForm({ ...chargeForm, unitPrice: Number(e.target.value) })
                          }
                        />
                      </div>
                      <div className="col-md-1">
                        <button type="submit" className="btn btn-sm btn-primary w-100">
                          Add
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {activeDetail.stay.status === 'ACTIVE' && (
                  <div className="row g-2">
                    {canExtend && (
                      <div className="col-md-6">
                        <form onSubmit={handleExtendStay} className="border rounded p-2">
                          <div className="fw-semibold mb-1">
                            <Clock size={13} className="me-1" /> Extend Stay
                          </div>
                          <div className="input-group input-group-sm">
                            <input
                              type="datetime-local"
                              className="form-control"
                              required
                              value={extendCheckOut}
                              onChange={(e) => setExtendCheckOut(e.target.value)}
                            />
                            <button type="submit" className="btn btn-outline-primary">
                              Extend
                            </button>
                          </div>
                        </form>
                      </div>
                    )}

                    {canTransfer && (
                      <div className="col-md-6">
                        <form onSubmit={handleTransferRoom} className="border rounded p-2">
                          <div className="fw-semibold mb-1">
                            <ArrowRightLeft size={13} className="me-1" /> Transfer Room
                          </div>
                          <div className="d-flex gap-1 mb-1">
                            <select
                              className="form-select form-select-sm"
                              required
                              value={transferRoomId}
                              onChange={(e) => setTransferRoomId(e.target.value)}
                            >
                              <option value="">Select new room...</option>
                              {allActiveRooms.map((r) => (
                                <option key={r.id} value={r.id}>
                                  Room {r.roomNumber} ({r.roomType.name})
                                </option>
                              ))}
                            </select>
                            <button type="submit" className="btn btn-sm btn-outline-primary">
                              Move
                            </button>
                          </div>
                          <input
                            type="text"
                            className="form-control form-control-sm"
                            placeholder="Reason for transfer"
                            required
                            value={transferReason}
                            onChange={(e) => setTransferReason(e.target.value)}
                          />
                        </form>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="modal-footer py-2">
                {activeDetail.stay.status === 'ACTIVE' && canCheckOut && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      const sid = activeDetail.stay.id;
                      setActiveDetail(null);
                      openCheckout(sid);
                    }}
                  >
                    Proceed to Checkout
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  onClick={() => setActiveDetail(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Checkout & Billing Modal */}
      {checkoutCtx && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header py-2">
                <h6 className="modal-title mb-0">
                  Checkout Billing — Room {checkoutCtx.stay.room.roomNumber} ({checkoutCtx.stay.guest.fullName})
                </h6>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setCheckoutCtx(null)}
                />
              </div>

              {generatedInvoice ? (
                <div className="modal-body text-center py-4">
                  <div className="alert alert-success">
                    Checkout complete! Invoice <strong>{generatedInvoice.invoiceNumber}</strong> has been issued.
                  </div>
                  <div className="d-flex justify-content-center gap-2">
                    <button
                      type="button"
                      className="btn btn-primary d-flex align-items-center gap-1"
                      onClick={() =>
                        downloadAuthorizedFile(
                          `/invoices/${generatedInvoice.id}/pdf`,
                          `${generatedInvoice.invoiceNumber}.pdf`,
                          true,
                        )
                      }
                    >
                      <FileText size={16} />
                      <span>View / Print PDF Invoice</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline-primary"
                      onClick={() =>
                        downloadAuthorizedFile(
                          `/invoices/${generatedInvoice.id}/pdf?download=true`,
                          `${generatedInvoice.invoiceNumber}.pdf`,
                        )
                      }
                    >
                      Download PDF
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleCompleteCheckout}>
                  <div className="modal-body small">
                    <div className="row g-2 mb-3 align-items-end">
                      <div className="col-md-4">
                        <label className="form-label fw-semibold">Actual Checkout Time</label>
                        <input
                          type="datetime-local"
                          className="form-control form-control-sm"
                          value={checkoutTime}
                          onChange={(e) => {
                            setCheckoutTime(e.target.value);
                            openCheckout(checkoutCtx.stay.id, e.target.value, discountAmount);
                          }}
                        />
                      </div>
                      <div className="col-md-3">
                        <label className="form-label fw-semibold">Discount (₹)</label>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          className="form-control form-control-sm"
                          value={discountAmount}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 0;
                            setDiscountAmount(val);
                            openCheckout(checkoutCtx.stay.id, checkoutTime, val);
                          }}
                        />
                      </div>
                      <div className="col-md-5">
                        <label className="form-label fw-semibold">Discount Reason</label>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          value={discountReason}
                          onChange={(e) => setDiscountReason(e.target.value)}
                          placeholder="Optional reason"
                        />
                      </div>
                    </div>

                    <div className="table-responsive mb-3">
                      <table className="table table-sm mb-0">
                        <thead>
                          <tr>
                            <th>Description</th>
                            <th className="text-end">Qty</th>
                            <th className="text-end">Rate</th>
                            <th className="text-end">Tax</th>
                            <th className="text-end">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {checkoutCtx.billing.lines.map((line, i) => (
                            <tr key={i}>
                              <td>{line.description}</td>
                              <td className="text-end">{line.quantity}</td>
                              <td className="text-end">₹{line.unitPrice}</td>
                              <td className="text-end">
                                ₹{line.taxAmount} ({line.taxPercentage}%)
                              </td>
                              <td className="text-end fw-semibold">₹{line.totalAmount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="row g-2 p-2 bg-light border rounded mb-3">
                      <div className="col-6">
                        <div>
                          Duration: <strong>{checkoutCtx.billing.billableUnits} {checkoutCtx.billing.billableUnitLabel}</strong>
                        </div>
                        <div>Taxable Subtotal: ₹{checkoutCtx.billing.taxableAmount}</div>
                        <div>Total GST: ₹{checkoutCtx.billing.taxAmount}</div>
                      </div>
                      <div className="col-6 text-end">
                        <div className="fs-6 fw-bold text-primary-navy">
                          Grand Total: ₹{checkoutCtx.billing.grandTotal}
                        </div>
                        <div>Payments Already Received: ₹{checkoutCtx.totalPaid}</div>
                        <div className="fw-bold text-danger">
                          Remaining Balance: ₹{checkoutCtx.remainingBalance}
                        </div>
                      </div>
                    </div>

                    <div className="border rounded p-2">
                      <div className="form-check mb-2">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          id="collectFinalPay"
                          checked={collectFinal}
                          onChange={(e) => setCollectFinal(e.target.checked)}
                        />
                        <label className="form-check-label fw-semibold" htmlFor="collectFinalPay">
                          Record Final Payment at Checkout
                        </label>
                      </div>
                      {collectFinal && (
                        <div className="row g-2">
                          <div className="col-md-4">
                            <input
                              type="number"
                              step="0.01"
                              min={0}
                              className="form-control form-control-sm"
                              value={finalPayAmount}
                              onChange={(e) => setFinalPayAmount(Number(e.target.value))}
                            />
                          </div>
                          <div className="col-md-4">
                            <select
                              className="form-select form-select-sm"
                              value={finalPayMethod}
                              onChange={(e) =>
                                setFinalPayMethod(e.target.value as typeof finalPayMethod)
                              }
                            >
                              <option value="UPI">UPI</option>
                              <option value="CASH">CASH</option>
                              <option value="CARD">CARD</option>
                              <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                            </select>
                          </div>
                          <div className="col-md-4">
                            <input
                              type="text"
                              className="form-control form-control-sm"
                              placeholder="Reference # (optional)"
                              value={finalPayRef}
                              onChange={(e) => setFinalPayRef(e.target.value)}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="modal-footer py-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary"
                      onClick={() => setCheckoutCtx(null)}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-sm btn-primary">
                      Complete Checkout &amp; Generate Invoice
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
