import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Plus, Trash2 } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { PaginationMeta } from '../../types';
import { DataTablePagination } from '../../components/DataTablePagination';

interface ExpenseCategory {
  id: string;
  name: string;
}

interface Expense {
  id: string;
  description: string;
  amount: string;
  expenseDate: string;
  paymentMethod: string;
  referenceNo?: string | null;
  receiptPath?: string | null;
  category: ExpenseCategory;
  recordedByUser: { fullName: string };
}

export const ExpensesPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('expenses:write');

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [meta, setMeta] = useState<PaginationMeta & { totalAmount?: string }>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });

  const [categoryId, setCategoryId] = useState('');
  const [fromDate, setFromDate] = useState(dayjs().startOf('month').format('YYYY-MM-DD'));
  const [toDate, setToDate] = useState(dayjs().endOf('month').format('YYYY-MM-DD'));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({
    categoryId: '',
    description: '',
    amount: 0,
    expenseDate: dayjs().format('YYYY-MM-DD'),
    paymentMethod: 'CASH',
    referenceNo: '',
  });
  const [receiptFile, setReceiptFile] = useState<File | null>(null);

  const loadData = useCallback(
    async (page = 1) => {
      setLoading(true);
      try {
        const [cRes, eRes] = await Promise.all([
          api.get('/expenses/categories'),
          api.get('/expenses', {
            params: {
              page,
              limit: 20,
              categoryId: categoryId || undefined,
              from: fromDate,
              to: toDate,
            },
          }),
        ]);
        setCategories(cRes.data.data);
        setExpenses(eRes.data.data);
        setMeta(eRes.data.meta);
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [categoryId, fromDate, toDate],
  );

  useEffect(() => {
    loadData(1);
  }, [categoryId, fromDate, toDate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      const fd = new FormData();
      fd.append('categoryId', form.categoryId);
      fd.append('description', form.description);
      fd.append('amount', String(form.amount));
      fd.append('expenseDate', new Date(form.expenseDate).toISOString());
      fd.append('paymentMethod', form.paymentMethod);
      if (form.referenceNo) fd.append('referenceNo', form.referenceNo);
      if (receiptFile) fd.append('receipt', receiptFile);

      await api.post('/expenses', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setShowModal(false);
      setReceiptFile(null);
      setSuccessMsg('Expense recorded.');
      await loadData(1);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this expense record?')) return;
    setError(null);
    try {
      await api.delete(`/expenses/${id}`);
      setSuccessMsg('Expense deleted.');
      await loadData(meta.page);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Operating Expenses</h5>
          <div className="text-muted small">
            Track utilities, staff salaries, maintenance, housekeeping, and kitchen purchases
          </div>
        </div>
        {canWrite && (
          <button
            type="button"
            className="btn btn-sm btn-primary d-flex align-items-center gap-1"
            onClick={() => {
              setForm({
                categoryId: categories[0]?.id || '',
                description: '',
                amount: 0,
                expenseDate: dayjs().format('YYYY-MM-DD'),
                paymentMethod: 'CASH',
                referenceNo: '',
              });
              setShowModal(true);
            }}
          >
            <Plus size={14} />
            <span>Add Expense</span>
          </button>
        )}
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <div className="panel-card p-3 mb-3">
        <div className="row g-2 align-items-end">
          <div className="col-md-4">
            <label className="form-label small fw-semibold mb-1">Category</label>
            <select
              className="form-select form-select-sm"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label small fw-semibold mb-1">From</label>
            <input
              type="date"
              className="form-control form-control-sm"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div className="col-md-3">
            <label className="form-label small fw-semibold mb-1">To</label>
            <input
              type="date"
              className="form-control form-control-sm"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
          <div className="col-md-2 text-md-end">
            <div className="small text-muted">Period Total</div>
            <div className="fw-bold text-primary-navy">
              ₹{Number(meta.totalAmount || 0).toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      <div className="panel-card p-3">
        {loading ? (
          <div className="text-center text-muted py-4">Loading expenses...</div>
        ) : (
          <>
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Description</th>
                    <th>Method</th>
                    <th>Recorded By</th>
                    <th className="text-end">Amount</th>
                    {canWrite && <th className="text-end">Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((ex) => (
                    <tr key={ex.id}>
                      <td className="small">{dayjs(ex.expenseDate).format('DD MMM YYYY')}</td>
                      <td className="small fw-semibold">{ex.category.name}</td>
                      <td className="small">{ex.description}</td>
                      <td className="small">{ex.paymentMethod}</td>
                      <td className="small">{ex.recordedByUser.fullName}</td>
                      <td className="small text-end fw-semibold">
                        ₹{Number(ex.amount).toFixed(2)}
                      </td>
                      {canWrite && (
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger"
                            onClick={() => handleDelete(ex.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {expenses.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center text-muted py-4 small">
                        No expenses found in this period
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <DataTablePagination meta={meta} onPageChange={(p) => loadData(p)} />
          </>
        )}
      </div>

      {showModal && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleSubmit}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">Record Expense</h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowModal(false)}
                  />
                </div>
                <div className="modal-body">
                  <div className="row g-2">
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Category *</label>
                      <select
                        className="form-select form-select-sm"
                        required
                        value={form.categoryId}
                        onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Description *</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        required
                        value={form.description}
                        onChange={(e) => setForm({ ...form, description: e.target.value })}
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Amount (₹) *</label>
                      <input
                        type="number"
                        step="0.01"
                        min={0.01}
                        required
                        className="form-control form-control-sm"
                        value={form.amount}
                        onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Date *</label>
                      <input
                        type="date"
                        required
                        className="form-control form-control-sm"
                        value={form.expenseDate}
                        onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Payment Method</label>
                      <select
                        className="form-select form-select-sm"
                        value={form.paymentMethod}
                        onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
                      >
                        <option value="CASH">CASH</option>
                        <option value="UPI">UPI</option>
                        <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                        <option value="CARD">CARD</option>
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Receipt (Optional)</label>
                      <input
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp,.pdf"
                        className="form-control form-control-sm"
                        onChange={(e) => setReceiptFile(e.target.files?.[0] || null)}
                      />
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
                    Save Expense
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
