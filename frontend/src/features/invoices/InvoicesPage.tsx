import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Download, Eye, FileText, Search } from 'lucide-react';
import { api, downloadAuthorizedFile, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Invoice, PaginationMeta } from '../../types';
import { DataTablePagination } from '../../components/DataTablePagination';
import { StatusBadge } from '../../components/StatusBadge';

export const InvoicesPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canCreditNote = hasPermission('invoices:credit_note');

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [creditTarget, setCreditTarget] = useState<Invoice | null>(null);
  const [cnAmount, setCnAmount] = useState(0);
  const [cnReason, setCnReason] = useState('');

  const loadInvoices = useCallback(
    async (page = 1) => {
      setLoading(true);
      try {
        const res = await api.get('/invoices', { params: { page, limit: 20, search } });
        setInvoices(res.data.data);
        setMeta(res.data.meta);
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [search],
  );

  useEffect(() => {
    loadInvoices(1);
  }, []);

  const handleIssueCreditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!creditTarget) return;
    setError(null);
    setSuccessMsg(null);
    try {
      await api.post(
        `/invoices/${creditTarget.id}/credit-note`,
        { amount: cnAmount, reason: cnReason },
        { headers: { 'Idempotency-Key': `cn-${creditTarget.id}-${Date.now()}` } },
      );
      setCreditTarget(null);
      setSuccessMsg('Credit note issued. Original invoice remains immutable.');
      await loadInvoices(meta.page);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Invoices &amp; Credit Notes</h5>
          <div className="text-muted small">
            Immutable tax &amp; non-GST invoices with backend PDF generation
          </div>
        </div>
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <div className="panel-card p-3 mb-3">
        <form
          className="d-flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            loadInvoices(1);
          }}
        >
          <div className="input-group input-group-sm" style={{ maxWidth: '360px' }}>
            <span className="input-group-text bg-white">
              <Search size={14} />
            </span>
            <input
              type="text"
              className="form-control"
              placeholder="Search invoice #, booking #, guest..."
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
          <div className="text-center text-muted py-4">Loading invoices...</div>
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>Invoice #</th>
                    <th>Type</th>
                    <th>Date</th>
                    <th>Booking / Guest</th>
                    <th>Room</th>
                    <th>Status</th>
                    <th className="text-end">Total</th>
                    <th className="text-end">Balance Due</th>
                    <th className="text-end">PDF / Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="fw-semibold small">{inv.invoiceNumber}</td>
                      <td className="small">{inv.type === 'CREDIT_NOTE' ? 'Credit Note' : 'Invoice'}</td>
                      <td className="small">{dayjs(inv.issueDate).format('DD MMM YY')}</td>
                      <td className="small">
                        {inv.booking?.bookingNumber} — {inv.booking?.guest?.fullName}
                      </td>
                      <td className="small">{inv.stay?.room?.roomNumber || '-'}</td>
                      <td>
                        <StatusBadge status={inv.status} />
                      </td>
                      <td className="small text-end fw-semibold">
                        ₹{Number(inv.grandTotal).toFixed(2)}
                      </td>
                      <td className="small text-end text-danger fw-semibold">
                        ₹{Number(inv.balanceDue || 0).toFixed(2)}
                      </td>
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary me-1"
                          title="View / Print PDF"
                          onClick={() =>
                            downloadAuthorizedFile(
                              `/invoices/${inv.id}/pdf`,
                              `${inv.invoiceNumber}.pdf`,
                              true,
                            )
                          }
                        >
                          <Eye size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary me-1"
                          title="Download PDF"
                          onClick={() =>
                            downloadAuthorizedFile(
                              `/invoices/${inv.id}/pdf?download=true`,
                              `${inv.invoiceNumber}.pdf`,
                            )
                          }
                        >
                          <Download size={13} />
                        </button>
                        {canCreditNote &&
                          inv.type === 'TAX_INVOICE' &&
                          inv.status !== 'CREDITED' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary"
                              onClick={() => {
                                setCreditTarget(inv);
                                setCnAmount(Number(inv.grandTotal));
                                setCnReason('');
                              }}
                              title="Issue Credit Note"
                            >
                              <FileText size={13} /> CN
                            </button>
                          )}
                      </td>
                    </tr>
                  ))}
                  {invoices.length === 0 && (
                    <tr>
                      <td colSpan={9} className="text-center text-muted py-4 small">
                        No invoices issued yet
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <DataTablePagination meta={meta} onPageChange={(p) => loadInvoices(p)} />
          </>
        )}
      </div>

      {creditTarget && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleIssueCreditNote}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">
                    Issue Credit Note for {creditTarget.invoiceNumber}
                  </h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setCreditTarget(null)}
                  />
                </div>
                <div className="modal-body">
                  <div className="mb-2">
                    <label className="form-label small fw-semibold">Adjustment Amount (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min={0.01}
                      max={Number(creditTarget.grandTotal)}
                      required
                      className="form-control form-control-sm"
                      value={cnAmount}
                      onChange={(e) => setCnAmount(Number(e.target.value))}
                    />
                  </div>
                  <div className="mb-2">
                    <label className="form-label small fw-semibold">Reason *</label>
                    <input
                      type="text"
                      required
                      className="form-control form-control-sm"
                      value={cnReason}
                      onChange={(e) => setCnReason(e.target.value)}
                    />
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setCreditTarget(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary">
                    Issue Credit Note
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
