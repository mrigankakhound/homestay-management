import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Download, FileSpreadsheet } from 'lucide-react';
import { api, downloadAuthorizedFile, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';

type ReportType =
  | 'revenue'
  | 'occupancy'
  | 'bookings'
  | 'guests'
  | 'check-ins'
  | 'check-outs'
  | 'cancelled'
  | 'pending-payments'
  | 'expenses'
  | 'payment-methods';

const REPORT_OPTIONS: Array<{ key: ReportType; label: string }> = [
  { key: 'revenue', label: 'Revenue & Collections' },
  { key: 'occupancy', label: 'Room Occupancy' },
  { key: 'payment-methods', label: 'Payment Method Breakdown' },
  { key: 'pending-payments', label: 'Pending Payments' },
  { key: 'bookings', label: 'Booking History' },
  { key: 'check-ins', label: 'Check-In Report' },
  { key: 'check-outs', label: 'Check-Out Report' },
  { key: 'cancelled', label: 'Cancelled & No-Shows' },
  { key: 'expenses', label: 'Expense Report' },
  { key: 'guests', label: 'Guest History' },
];

export const ReportsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canExport = hasPermission('reports:export');

  const [reportType, setReportType] = useState<ReportType>('revenue');
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [fromDate, setFromDate] = useState(dayjs().startOf('month').format('YYYY-MM-DD'));
  const [toDate, setToDate] = useState(dayjs().endOf('day').format('YYYY-MM-DD'));
  const [reportData, setReportData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get(`/reports/${reportType}`, {
        params: { from: fromDate, to: toDate, granularity },
      });
      setReportData(res.data.data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [reportType, fromDate, toDate, granularity]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const rows = ((reportData?.rows as Array<Record<string, unknown>>) || []);
  const summary = reportData?.summary as Record<string, string> | undefined;
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  const handleExport = (format: 'pdf' | 'xlsx') => {
    const q = new URLSearchParams({
      from: fromDate,
      to: toDate,
      granularity,
      format,
    }).toString();
    downloadAuthorizedFile(`/reports/${reportType}?${q}`, `${reportType}-report.${format}`);
  };

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Reports &amp; Analytics</h5>
          <div className="text-muted small">
            Actual cash collections (payments minus refunds) tracked separately from invoiced totals
          </div>
        </div>
        {canExport && (
          <div className="d-flex gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1"
              onClick={() => handleExport('pdf')}
            >
              <Download size={14} />
              <span>Export PDF</span>
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1"
              onClick={() => handleExport('xlsx')}
            >
              <FileSpreadsheet size={14} />
              <span>Export Excel</span>
            </button>
          </div>
        )}
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}

      <div className="panel-card p-3 mb-3">
        <div className="row g-2 align-items-end">
          <div className="col-md-4">
            <label className="form-label small fw-semibold mb-1">Report</label>
            <select
              className="form-select form-select-sm"
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
            >
              {REPORT_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          {reportType === 'revenue' && (
            <div className="col-md-2">
              <label className="form-label small fw-semibold mb-1">Granularity</label>
              <select
                className="form-select form-select-sm"
                value={granularity}
                onChange={(e) => setGranularity(e.target.value as typeof granularity)}
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
          )}
          <div className="col-md-3">
            <label className="form-label small fw-semibold mb-1">From Date</label>
            <input
              type="date"
              className="form-control form-control-sm"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div className="col-md-3">
            <label className="form-label small fw-semibold mb-1">To Date</label>
            <input
              type="date"
              className="form-control form-control-sm"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
        </div>
      </div>

      {summary && (
        <div className="row g-2 mb-3">
          {Object.entries(summary).map(([k, v]) => (
            <div key={k} className="col-6 col-md-4 col-xl-2">
              <div className="panel-card p-2">
                <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                  {k.replace(/([A-Z])/g, ' $1').toUpperCase()}
                </div>
                <div className="fw-bold text-primary-navy">₹{Number(v).toFixed(2)}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="panel-card p-3">
        {loading ? (
          <div className="text-center text-muted py-4">Generating report...</div>
        ) : rows.length === 0 ? (
          <div className="text-center text-muted py-4 small">
            No records found for this report and date range.
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  {columns.map((col) => (
                    <th key={col}>{col.replace(/([A-Z])/g, ' $1')}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => (
                  <tr key={idx}>
                    {columns.map((col) => (
                      <td key={col} className="small">
                        {String(row[col] ?? '-')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
