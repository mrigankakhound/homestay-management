import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Plus } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { RatePlan, RoomType } from '../../types';
import { StatusBadge } from '../../components/StatusBadge';

export const PricingPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('pricing:write');

  const [plans, setPlans] = useState<RatePlan[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<RatePlan | null>(null);
  const [form, setForm] = useState({
    roomTypeId: '',
    name: '',
    hourlyRate: 400,
    nightlyRate: 1800,
    minHourlyDuration: 2,
    hourlyGraceMinutes: 15,
    additionalHourRate: 350,
    hourlyRoundingPolicy: 'CEIL_HOUR' as RatePlan['hourlyRoundingPolicy'],
    nightlyPolicy: 'STANDARD_CHECKOUT' as RatePlan['nightlyPolicy'],
    standardCheckInTime: '13:00',
    standardCheckOutTime: '11:00',
    maxGuests: 2,
    extraGuestCharge: 400,
    earlyCheckInGraceMinutes: 60,
    earlyCheckInFeeType: 'NONE' as RatePlan['earlyCheckInFeeType'],
    earlyCheckInFee: 0,
    lateCheckOutGraceMinutes: 30,
    lateCheckOutFeeType: 'HOURLY' as RatePlan['lateCheckOutFeeType'],
    lateCheckOutFee: 350,
    effectiveFrom: dayjs().format('YYYY-MM-DDTHH:mm'),
    effectiveTo: '',
    isActive: true,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, rtRes] = await Promise.all([api.get('/rate-plans'), api.get('/room-types')]);
      setPlans(pRes.data.data);
      setRoomTypes(rtRes.data.data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openNew = () => {
    setEditing(null);
    setForm({
      roomTypeId: roomTypes[0]?.id || '',
      name: '',
      hourlyRate: 400,
      nightlyRate: 1800,
      minHourlyDuration: 2,
      hourlyGraceMinutes: 15,
      additionalHourRate: 350,
      hourlyRoundingPolicy: 'CEIL_HOUR',
      nightlyPolicy: 'STANDARD_CHECKOUT',
      standardCheckInTime: '13:00',
      standardCheckOutTime: '11:00',
      maxGuests: 2,
      extraGuestCharge: 400,
      earlyCheckInGraceMinutes: 60,
      earlyCheckInFeeType: 'NONE',
      earlyCheckInFee: 0,
      lateCheckOutGraceMinutes: 30,
      lateCheckOutFeeType: 'HOURLY',
      lateCheckOutFee: 350,
      effectiveFrom: dayjs().format('YYYY-MM-DDTHH:mm'),
      effectiveTo: '',
      isActive: true,
    });
    setShowModal(true);
  };

  const openEdit = (p: RatePlan) => {
    setEditing(p);
    setForm({
      roomTypeId: p.roomTypeId,
      name: p.name,
      hourlyRate: Number(p.hourlyRate),
      nightlyRate: Number(p.nightlyRate),
      minHourlyDuration: p.minHourlyDuration,
      hourlyGraceMinutes: p.hourlyGraceMinutes,
      additionalHourRate: Number(p.additionalHourRate),
      hourlyRoundingPolicy: p.hourlyRoundingPolicy,
      nightlyPolicy: p.nightlyPolicy,
      standardCheckInTime: p.standardCheckInTime,
      standardCheckOutTime: p.standardCheckOutTime,
      maxGuests: p.maxGuests,
      extraGuestCharge: Number(p.extraGuestCharge),
      earlyCheckInGraceMinutes: p.earlyCheckInGraceMinutes,
      earlyCheckInFeeType: p.earlyCheckInFeeType,
      earlyCheckInFee: Number(p.earlyCheckInFee),
      lateCheckOutGraceMinutes: p.lateCheckOutGraceMinutes,
      lateCheckOutFeeType: p.lateCheckOutFeeType,
      lateCheckOutFee: Number(p.lateCheckOutFee),
      effectiveFrom: dayjs(p.effectiveFrom).format('YYYY-MM-DDTHH:mm'),
      effectiveTo: p.effectiveTo ? dayjs(p.effectiveTo).format('YYYY-MM-DDTHH:mm') : '',
      isActive: p.isActive,
    });
    setShowModal(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      const payload = {
        ...form,
        effectiveFrom: new Date(form.effectiveFrom).toISOString(),
        effectiveTo: form.effectiveTo ? new Date(form.effectiveTo).toISOString() : null,
      };
      if (editing) {
        await api.put(`/rate-plans/${editing.id}`, payload);
        setSuccessMsg('Rate plan updated.');
      } else {
        await api.post('/rate-plans', payload);
        setSuccessMsg('New rate plan created. Existing bookings retain their pricing snapshot.');
      }
      setShowModal(false);
      await loadData();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Room Pricing &amp; Billing Policies</h5>
          <div className="text-muted small">
            Configure hourly &amp; nightly rates, grace periods, rounding, and effective dates
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            className="btn btn-sm btn-primary d-flex align-items-center gap-1"
            onClick={openNew}
          >
            <Plus size={14} />
            <span>New Rate Plan</span>
          </button>
        )}
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <div className="panel-card p-3">
        {loading ? (
          <div className="text-center text-muted py-4">Loading rate plans...</div>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Room Type</th>
                  <th>Plan Name</th>
                  <th>Hourly</th>
                  <th>Nightly</th>
                  <th>Min Hrs / Grace</th>
                  <th>Rounding / Policy</th>
                  <th>Effective From</th>
                  <th>Status</th>
                  {canEdit && <th className="text-end">Action</th>}
                </tr>
              </thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.id}>
                    <td className="fw-semibold">{p.roomType?.name}</td>
                    <td>{p.name}</td>
                    <td>
                      ₹{Number(p.hourlyRate).toFixed(2)}
                      <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                        +₹{Number(p.additionalHourRate).toFixed(0)}/addl hr
                      </div>
                    </td>
                    <td>
                      ₹{Number(p.nightlyRate).toFixed(2)}
                      <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                        Extra guest: ₹{Number(p.extraGuestCharge).toFixed(0)}
                      </div>
                    </td>
                    <td className="small">
                      {p.minHourlyDuration}h / {p.hourlyGraceMinutes}m
                    </td>
                    <td className="small">
                      {p.hourlyRoundingPolicy}
                      <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                        {p.nightlyPolicy}
                      </div>
                    </td>
                    <td className="small">{dayjs(p.effectiveFrom).format('DD MMM YYYY')}</td>
                    <td>
                      <StatusBadge status={p.isActive ? 'ACTIVE' : 'INACTIVE'} />
                    </td>
                    {canEdit && (
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary"
                          onClick={() => openEdit(p)}
                        >
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <form onSubmit={handleSubmit}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">
                    {editing ? `Edit Rate Plan: ${editing.name}` : 'Create Rate Plan'}
                  </h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowModal(false)}
                  />
                </div>
                <div className="modal-body">
                  <div className="row g-2">
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Room Type</label>
                      <select
                        className="form-select form-select-sm"
                        value={form.roomTypeId}
                        onChange={(e) => setForm({ ...form, roomTypeId: e.target.value })}
                      >
                        {roomTypes.map((rt) => (
                          <option key={rt.id} value={rt.id}>
                            {rt.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Plan Name</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        required
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                      />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Hourly Rate (₹)</label>
                      <input
                        type="number"
                        step="0.01"
                        className="form-control form-control-sm"
                        required
                        value={form.hourlyRate}
                        onChange={(e) => setForm({ ...form, hourlyRate: Number(e.target.value) })}
                      />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Additional Hr Rate</label>
                      <input
                        type="number"
                        step="0.01"
                        className="form-control form-control-sm"
                        required
                        value={form.additionalHourRate}
                        onChange={(e) =>
                          setForm({ ...form, additionalHourRate: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Nightly Rate (₹)</label>
                      <input
                        type="number"
                        step="0.01"
                        className="form-control form-control-sm"
                        required
                        value={form.nightlyRate}
                        onChange={(e) => setForm({ ...form, nightlyRate: Number(e.target.value) })}
                      />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Extra Guest (₹)</label>
                      <input
                        type="number"
                        step="0.01"
                        className="form-control form-control-sm"
                        value={form.extraGuestCharge}
                        onChange={(e) =>
                          setForm({ ...form, extraGuestCharge: Number(e.target.value) })
                        }
                      />
                    </div>

                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Min Hourly Hrs</label>
                      <input
                        type="number"
                        min={1}
                        className="form-control form-control-sm"
                        value={form.minHourlyDuration}
                        onChange={(e) =>
                          setForm({ ...form, minHourlyDuration: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Hourly Grace (min)</label>
                      <input
                        type="number"
                        min={0}
                        className="form-control form-control-sm"
                        value={form.hourlyGraceMinutes}
                        onChange={(e) =>
                          setForm({ ...form, hourlyGraceMinutes: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Hourly Rounding</label>
                      <select
                        className="form-select form-select-sm"
                        value={form.hourlyRoundingPolicy}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            hourlyRoundingPolicy: e.target.value as RatePlan['hourlyRoundingPolicy'],
                          })
                        }
                      >
                        <option value="CEIL_HOUR">Round Up Next Hour</option>
                        <option value="HALF_HOUR">Half-Hour Blocks</option>
                        <option value="EXACT_MINUTES">Exact Minutes</option>
                      </select>
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Nightly Policy</label>
                      <select
                        className="form-select form-select-sm"
                        value={form.nightlyPolicy}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            nightlyPolicy: e.target.value as RatePlan['nightlyPolicy'],
                          })
                        }
                      >
                        <option value="STANDARD_CHECKOUT">Standard Checkout</option>
                        <option value="FULL_NIGHT_PER_24H">Full Night / 24h</option>
                      </select>
                    </div>

                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Std Check-In</label>
                      <input
                        type="time"
                        className="form-control form-control-sm"
                        value={form.standardCheckInTime}
                        onChange={(e) =>
                          setForm({ ...form, standardCheckInTime: e.target.value })
                        }
                      />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Std Check-Out</label>
                      <input
                        type="time"
                        className="form-control form-control-sm"
                        value={form.standardCheckOutTime}
                        onChange={(e) =>
                          setForm({ ...form, standardCheckOutTime: e.target.value })
                        }
                      />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Late Checkout Rule</label>
                      <select
                        className="form-select form-select-sm"
                        value={form.lateCheckOutFeeType}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            lateCheckOutFeeType: e.target.value as RatePlan['lateCheckOutFeeType'],
                          })
                        }
                      >
                        <option value="NONE">None</option>
                        <option value="HOURLY">Hourly</option>
                        <option value="FLAT">Flat Fee</option>
                        <option value="HALF_DAY">Half Day</option>
                        <option value="FULL_NIGHT">Full Night</option>
                      </select>
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Late Fee / Grace(m)</label>
                      <div className="input-group input-group-sm">
                        <input
                          type="number"
                          className="form-control"
                          value={form.lateCheckOutFee}
                          onChange={(e) =>
                            setForm({ ...form, lateCheckOutFee: Number(e.target.value) })
                          }
                        />
                        <input
                          type="number"
                          className="form-control"
                          value={form.lateCheckOutGraceMinutes}
                          onChange={(e) =>
                            setForm({ ...form, lateCheckOutGraceMinutes: Number(e.target.value) })
                          }
                        />
                      </div>
                    </div>

                    <div className="col-md-5">
                      <label className="form-label small fw-semibold">Effective From</label>
                      <input
                        type="datetime-local"
                        className="form-control form-control-sm"
                        required
                        value={form.effectiveFrom}
                        onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })}
                      />
                    </div>
                    <div className="col-md-5">
                      <label className="form-label small fw-semibold">Effective To (Optional)</label>
                      <input
                        type="datetime-local"
                        className="form-control form-control-sm"
                        value={form.effectiveTo}
                        onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })}
                      />
                    </div>
                    <div className="col-md-2 d-flex align-items-end">
                      <div className="form-check">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          id="rpActive"
                          checked={form.isActive}
                          onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                        />
                        <label className="form-check-label small" htmlFor="rpActive">
                          Active
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowModal(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary">
                    Save Rate Plan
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
