import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Eye, Plus, Search } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Guest, PaginationMeta } from '../../types';
import { DataTablePagination } from '../../components/DataTablePagination';
import { StatusBadge } from '../../components/StatusBadge';

interface GuestDetail extends Guest {
  bookings: Array<{
    id: string;
    bookingNumber: string;
    bookingType: string;
    status: string;
    expectedCheckIn: string;
    expectedCheckOut: string;
    estimatedAmount: string;
    bookingRooms: Array<{ room: { roomNumber: string } }>;
  }>;
  financialSummary: {
    totalInvoiced: string;
    totalPaid: string;
    totalRefunded: string;
    outstandingBalance: string;
  };
}

export const GuestsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('guests:write');

  const [guests, setGuests] = useState<Guest[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Guest | null>(null);
  const [form, setForm] = useState({
    fullName: '',
    mobile: '',
    email: '',
    address: '',
    idProofType: 'Aadhaar',
    idProofNumber: '',
    adultsCount: 1,
    childrenCount: 0,
    notes: '',
    defaultCountryCode: 'IN',
    whatsappOptIn: true,
    whatsappOptOut: false,
    promotionalOptIn: false,
  });

  const [detail, setDetail] = useState<GuestDetail | null>(null);

  const loadGuests = useCallback(async (page = 1, q = search) => {
    setLoading(true);
    try {
      const res = await api.get('/guests', { params: { page, limit: 20, search: q } });
      setGuests(res.data.data);
      setMeta(res.data.meta);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    loadGuests(1, '');
  }, []);

  const openNew = () => {
    setEditing(null);
    setForm({
      fullName: '',
      mobile: '',
      email: '',
      address: '',
      idProofType: 'Aadhaar',
      idProofNumber: '',
      adultsCount: 1,
      childrenCount: 0,
      notes: '',
      defaultCountryCode: 'IN',
      whatsappOptIn: true,
      whatsappOptOut: false,
      promotionalOptIn: false,
    });
    setShowModal(true);
  };

  const openEdit = (g: Guest) => {
    setEditing(g);
    setForm({
      fullName: g.fullName,
      mobile: g.mobile,
      email: g.email || '',
      address: g.address || '',
      idProofType: g.idProofType || 'Aadhaar',
      idProofNumber: g.idProofNumber || '',
      adultsCount: g.adultsCount,
      childrenCount: g.childrenCount,
      notes: g.notes || '',
      defaultCountryCode: g.defaultCountryCode || 'IN',
      whatsappOptIn: g.whatsappOptIn ?? true,
      whatsappOptOut: g.whatsappOptOut ?? false,
      promotionalOptIn: g.promotionalOptIn ?? false,
    });
    setShowModal(true);
  };

  const openDetail = async (id: string) => {
    setError(null);
    try {
      const res = await api.get(`/guests/${id}`);
      setDetail(res.data.data);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      if (editing) {
        await api.put(`/guests/${editing.id}`, form);
        setSuccessMsg('Guest updated.');
      } else {
        await api.post('/guests', form);
        setSuccessMsg('Guest registered.');
      }
      setShowModal(false);
      await loadGuests(meta.page, search);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Guest Directory</h5>
          <div className="text-muted small">Search guests, history, and outstanding balances</div>
        </div>
        {canEdit && (
          <button
            type="button"
            className="btn btn-sm btn-primary d-flex align-items-center gap-1"
            onClick={openNew}
          >
            <Plus size={14} />
            <span>Register Guest</span>
          </button>
        )}
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <div className="panel-card p-3 mb-3">
        <form
          className="d-flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            loadGuests(1, search);
          }}
        >
          <div className="input-group input-group-sm" style={{ maxWidth: '360px' }}>
            <span className="input-group-text bg-white">
              <Search size={14} />
            </span>
            <input
              type="text"
              className="form-control"
              placeholder="Search by name, mobile, or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-sm btn-outline-primary">
            Search
          </button>
        </form>
      </div>

      <div className="panel-card p-3">
        {loading ? (
          <div className="text-center text-muted py-4">Loading guests...</div>
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>Full Name</th>
                    <th>Mobile</th>
                    <th>Email</th>
                    <th>ID Proof</th>
                    <th>Party</th>
                    <th>Bookings / Stays</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {guests.map((g) => (
                    <tr key={g.id}>
                      <td className="fw-semibold">{g.fullName}</td>
                      <td>{g.mobile}</td>
                      <td className="small">{g.email || '-'}</td>
                      <td className="small">
                        {g.idProofType ? `${g.idProofType}: ${g.idProofNumber || '-'}` : '-'}
                      </td>
                      <td className="small">
                        {g.adultsCount}A / {g.childrenCount}C
                      </td>
                      <td className="small">
                        {g._count?.bookings ?? 0} bookings / {g._count?.stays ?? 0} stays
                      </td>
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary me-1"
                          onClick={() => openDetail(g.id)}
                        >
                          <Eye size={13} className="me-1" />
                          History
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary"
                            onClick={() => openEdit(g)}
                          >
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {guests.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center text-muted py-4 small">
                        No guests found
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <DataTablePagination meta={meta} onPageChange={(p) => loadGuests(p, search)} />
          </>
        )}
      </div>

      {/* Add/Edit Guest Modal */}
      {showModal && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleSave}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">
                    {editing ? `Edit Guest: ${editing.fullName}` : 'Register New Guest'}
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
                      <label className="form-label small fw-semibold">Full Name *</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        required
                        value={form.fullName}
                        onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Mobile Number *</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        required
                        value={form.mobile}
                        onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                      />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Email</label>
                      <input
                        type="email"
                        className="form-control form-control-sm"
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                      />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Adults</label>
                      <input
                        type="number"
                        min={1}
                        className="form-control form-control-sm"
                        value={form.adultsCount}
                        onChange={(e) => setForm({ ...form, adultsCount: Number(e.target.value) })}
                      />
                    </div>
                    <div className="col-md-3">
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
                    <div className="col-md-5">
                      <label className="form-label small fw-semibold">ID Proof Type</label>
                      <select
                        className="form-select form-select-sm"
                        value={form.idProofType}
                        onChange={(e) => setForm({ ...form, idProofType: e.target.value })}
                      >
                        <option value="Aadhaar">Aadhaar</option>
                        <option value="Passport">Passport</option>
                        <option value="Driving License">Driving License</option>
                        <option value="Voter ID">Voter ID</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div className="col-md-7">
                      <label className="form-label small fw-semibold">ID Proof Number</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        value={form.idProofNumber}
                        onChange={(e) => setForm({ ...form, idProofNumber: e.target.value })}
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Address</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        value={form.address}
                        onChange={(e) => setForm({ ...form, address: e.target.value })}
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Notes</label>
                      <textarea
                        rows={2}
                        className="form-control form-control-sm"
                        value={form.notes}
                        onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Phone Country</label>
                      <input
                        type="text"
                        maxLength={4}
                        className="form-control form-control-sm"
                        value={form.defaultCountryCode}
                        onChange={(e) =>
                          setForm({ ...form, defaultCountryCode: e.target.value.toUpperCase() })
                        }
                      />
                    </div>
                    <div className="col-md-8 d-flex flex-wrap align-items-end gap-3">
                      <div className="form-check">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          id="gWaIn"
                          checked={form.whatsappOptIn}
                          onChange={(e) => setForm({ ...form, whatsappOptIn: e.target.checked })}
                        />
                        <label className="form-check-label small" htmlFor="gWaIn">
                          WhatsApp Updates
                        </label>
                      </div>
                      <div className="form-check">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          id="gWaOut"
                          checked={form.whatsappOptOut}
                          onChange={(e) => setForm({ ...form, whatsappOptOut: e.target.checked })}
                        />
                        <label className="form-check-label small" htmlFor="gWaOut">
                          Opt-Out
                        </label>
                      </div>
                      <div className="form-check">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          id="gPromo"
                          checked={form.promotionalOptIn}
                          onChange={(e) =>
                            setForm({ ...form, promotionalOptIn: e.target.checked })
                          }
                        />
                        <label className="form-check-label small" htmlFor="gPromo">
                          Promotional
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
                    Save Guest
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Guest History Modal */}
      {detail && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header py-2">
                <h6 className="modal-title mb-0">Guest History: {detail.fullName}</h6>
                <button type="button" className="btn-close" onClick={() => setDetail(null)} />
              </div>
              <div className="modal-body">
                <div className="row g-2 mb-3 small">
                  <div className="col-md-6">
                    <div>
                      <strong>Mobile:</strong> {detail.mobile}
                    </div>
                    <div>
                      <strong>Email:</strong> {detail.email || '-'}
                    </div>
                    <div>
                      <strong>ID Proof:</strong>{' '}
                      {detail.idProofType ? `${detail.idProofType} (${detail.idProofNumber})` : '-'}
                    </div>
                  </div>
                  <div className="col-md-6">
                    <div>
                      <strong>Total Invoiced:</strong> ₹{detail.financialSummary.totalInvoiced}
                    </div>
                    <div>
                      <strong>Total Paid:</strong> ₹{detail.financialSummary.totalPaid}
                    </div>
                    <div className="text-danger">
                      <strong>Outstanding Balance:</strong> ₹
                      {detail.financialSummary.outstandingBalance}
                    </div>
                  </div>
                </div>

                <h6 className="fw-bold small">Booking History</h6>
                <div className="table-responsive">
                  <table className="table table-sm mb-0">
                    <thead>
                      <tr>
                        <th>Booking #</th>
                        <th>Room</th>
                        <th>Type</th>
                        <th>Check-In</th>
                        <th>Check-Out</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.bookings.map((b) => (
                        <tr key={b.id}>
                          <td className="small fw-semibold">{b.bookingNumber}</td>
                          <td className="small">
                            {b.bookingRooms.map((r) => r.room.roomNumber).join(', ')}
                          </td>
                          <td className="small">{b.bookingType}</td>
                          <td className="small">
                            {dayjs(b.expectedCheckIn).format('DD MMM YY HH:mm')}
                          </td>
                          <td className="small">
                            {dayjs(b.expectedCheckOut).format('DD MMM YY HH:mm')}
                          </td>
                          <td>
                            <StatusBadge status={b.status} />
                          </td>
                        </tr>
                      ))}
                      {detail.bookings.length === 0 && (
                        <tr>
                          <td colSpan={6} className="text-center text-muted py-3 small">
                            No bookings for this guest
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="modal-footer py-2">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  onClick={() => setDetail(null)}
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
