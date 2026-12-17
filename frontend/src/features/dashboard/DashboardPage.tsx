import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import {
  BedDouble,
  CalendarCheck,
  CreditCard,
  IndianRupee,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { StatusBadge } from '../../components/StatusBadge';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

interface DashboardData {
  metrics: {
    totalRooms: number;
    availableRooms: number;
    occupiedRooms: number;
    reservedRooms: number;
    maintenanceRooms: number;
    occupancyRate: number;
    todaysArrivals: number;
    todaysDepartures: number;
    activeStays: number;
    todaysCollection: string;
    monthlyRevenue: string;
    monthlyInvoiced: string;
    outstandingPayments: string;
  };
  recentBookings: Array<{
    id: string;
    bookingNumber: string;
    bookingType: string;
    status: string;
    expectedCheckIn: string;
    estimatedAmount: string;
    guest: { fullName: string; mobile: string };
    bookingRooms: Array<{ room: { roomNumber: string } }>;
  }>;
  upcomingCheckIns: Array<{
    id: string;
    bookingNumber: string;
    expectedCheckIn: string;
    guest: { fullName: string; mobile: string };
    bookingRooms: Array<{ room: { roomNumber: string } }>;
  }>;
  upcomingCheckOuts: Array<{
    id: string;
    expectedCheckOutAt: string;
    guest: { fullName: string; mobile: string };
    room: { roomNumber: string };
    booking: { bookingNumber: string };
  }>;
  pendingPayments: Array<{
    invoiceId: string;
    invoiceNumber: string;
    bookingNumber: string;
    guestName: string;
    balanceDue: string;
  }>;
  dailyTrend: Array<{ date: string; netCollection: number }>;
}

export const DashboardPage: React.FC = () => {
  const [fromDate, setFromDate] = useState(dayjs().startOf('month').format('YYYY-MM-DD'));
  const [toDate, setToDate] = useState(dayjs().endOf('month').format('YYYY-MM-DD'));
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get('/dashboard', {
        params: { from: fromDate, to: toDate },
      });
      setData(res.data.data);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load dashboard'));
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const chartData = {
    labels: data?.dailyTrend.map((d) => d.date) || [],
    datasets: [
      {
        label: 'Net Collection (INR)',
        data: data?.dailyTrend.map((d) => d.netCollection) || [],
        backgroundColor: '#1e3a5f',
        borderRadius: 3,
      },
    ],
  };

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Property Dashboard</h5>
          <div className="text-muted small">Live room status, operations, and cash collections</div>
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2">
          <input
            type="date"
            className="form-control form-control-sm"
            style={{ width: '145px' }}
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <span className="small text-muted">to</span>
          <input
            type="date"
            className="form-control form-control-sm"
            style={{ width: '145px' }}
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
            onClick={loadDashboard}
            disabled={loading}
          >
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
          <Link to="/stays" className="btn btn-sm btn-primary">
            Walk-In Check-In
          </Link>
        </div>
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}

      {loading && !data ? (
        <div className="panel-card p-5 text-center text-muted">Loading dashboard metrics...</div>
      ) : (
        data && (
          <>
            {/* Compact KPI Strip */}
            <div className="row g-3 mb-3">
              <div className="col-6 col-md-4 col-xl-2">
                <div className="panel-card p-3 h-100">
                  <div className="d-flex justify-content-between text-muted small mb-1">
                    <span>Total Rooms</span>
                    <BedDouble size={16} />
                  </div>
                  <div className="fs-4 fw-bold">{data.metrics.totalRooms}</div>
                  <div className="text-muted small">
                    Avail: {data.metrics.availableRooms} | Maint: {data.metrics.maintenanceRooms}
                  </div>
                </div>
              </div>

              <div className="col-6 col-md-4 col-xl-2">
                <div className="panel-card p-3 h-100">
                  <div className="d-flex justify-content-between text-muted small mb-1">
                    <span>Occupancy</span>
                    <UserCheck size={16} />
                  </div>
                  <div className="fs-4 fw-bold">{data.metrics.occupancyRate}%</div>
                  <div className="text-muted small">
                    Occ: {data.metrics.occupiedRooms} | Res: {data.metrics.reservedRooms}
                  </div>
                </div>
              </div>

              <div className="col-6 col-md-4 col-xl-2">
                <div className="panel-card p-3 h-100">
                  <div className="d-flex justify-content-between text-muted small mb-1">
                    <span>Today Activity</span>
                    <CalendarCheck size={16} />
                  </div>
                  <div className="fs-4 fw-bold">{data.metrics.activeStays} Active</div>
                  <div className="text-muted small">
                    In: {data.metrics.todaysArrivals} | Out: {data.metrics.todaysDepartures}
                  </div>
                </div>
              </div>

              <div className="col-6 col-md-4 col-xl-2">
                <div className="panel-card p-3 h-100">
                  <div className="d-flex justify-content-between text-muted small mb-1">
                    <span>Today Collection</span>
                    <IndianRupee size={16} />
                  </div>
                  <div className="fs-5 fw-bold text-primary-navy">
                    ₹{Number(data.metrics.todaysCollection).toLocaleString('en-IN')}
                  </div>
                  <div className="text-muted small">Net successful receipts</div>
                </div>
              </div>

              <div className="col-6 col-md-4 col-xl-2">
                <div className="panel-card p-3 h-100">
                  <div className="d-flex justify-content-between text-muted small mb-1">
                    <span>Period Revenue</span>
                    <IndianRupee size={16} />
                  </div>
                  <div className="fs-5 fw-bold">
                    ₹{Number(data.metrics.monthlyRevenue).toLocaleString('en-IN')}
                  </div>
                  <div className="text-muted small">
                    Invoiced: ₹{Number(data.metrics.monthlyInvoiced).toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              <div className="col-6 col-md-4 col-xl-2">
                <div className="panel-card p-3 h-100">
                  <div className="d-flex justify-content-between text-muted small mb-1">
                    <span>Outstanding</span>
                    <CreditCard size={16} />
                  </div>
                  <div className="fs-5 fw-bold text-danger">
                    ₹{Number(data.metrics.outstandingPayments).toLocaleString('en-IN')}
                  </div>
                  <div className="text-muted small">Unpaid invoice balances</div>
                </div>
              </div>
            </div>

            {/* Chart + Upcoming */}
            <div className="row g-3 mb-3">
              <div className="col-lg-6">
                <div className="panel-card p-3 h-100">
                  <h6 className="fw-bold mb-3">Last 7 Days Net Collection</h6>
                  <div style={{ height: '220px' }}>
                    <Bar
                      data={chartData}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: { y: { beginAtZero: true } },
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="col-lg-6">
                <div className="panel-card p-3 h-100">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <h6 className="fw-bold mb-0">Upcoming Check-Ins &amp; Departures</h6>
                    <Link to="/bookings" className="small text-decoration-none">
                      View Bookings
                    </Link>
                  </div>
                  <div className="table-responsive">
                    <table className="table table-sm mb-0">
                      <thead>
                        <tr>
                          <th>Type</th>
                          <th>Booking / Room</th>
                          <th>Guest</th>
                          <th>Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.upcomingCheckIns.slice(0, 4).map((b) => (
                          <tr key={`in-${b.id}`}>
                            <td>
                              <StatusBadge status="CONFIRMED" label="Arrival" />
                            </td>
                            <td className="small">
                              {b.bookingNumber} (Rm{' '}
                              {b.bookingRooms.map((r) => r.room.roomNumber).join(', ')})
                            </td>
                            <td className="small">{b.guest.fullName}</td>
                            <td className="small">
                              {dayjs(b.expectedCheckIn).format('DD MMM HH:mm')}
                            </td>
                          </tr>
                        ))}
                        {data.upcomingCheckOuts.slice(0, 4).map((s) => (
                          <tr key={`out-${s.id}`}>
                            <td>
                              <StatusBadge status="OCCUPIED" label="Departure" />
                            </td>
                            <td className="small">
                              {s.booking.bookingNumber} (Rm {s.room.roomNumber})
                            </td>
                            <td className="small">{s.guest.fullName}</td>
                            <td className="small">
                              {dayjs(s.expectedCheckOutAt).format('DD MMM HH:mm')}
                            </td>
                          </tr>
                        ))}
                        {data.upcomingCheckIns.length === 0 &&
                          data.upcomingCheckOuts.length === 0 && (
                            <tr>
                              <td colSpan={4} className="text-center text-muted py-3 small">
                                No upcoming arrivals or active departures
                              </td>
                            </tr>
                          )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>

            {/* Recent Bookings & Pending Payments */}
            <div className="row g-3">
              <div className="col-lg-7">
                <div className="panel-card p-3">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <h6 className="fw-bold mb-0">Recent Bookings</h6>
                    <Link to="/bookings" className="small text-decoration-none">
                      All Bookings
                    </Link>
                  </div>
                  <div className="table-responsive">
                    <table className="table table-sm mb-0">
                      <thead>
                        <tr>
                          <th>Booking #</th>
                          <th>Guest</th>
                          <th>Room</th>
                          <th>Type</th>
                          <th>Status</th>
                          <th className="text-end">Estimate</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recentBookings.map((b) => (
                          <tr key={b.id}>
                            <td className="small fw-semibold">{b.bookingNumber}</td>
                            <td className="small">{b.guest.fullName}</td>
                            <td className="small">
                              {b.bookingRooms.map((r) => r.room.roomNumber).join(', ')}
                            </td>
                            <td className="small">{b.bookingType}</td>
                            <td>
                              <StatusBadge status={b.status} />
                            </td>
                            <td className="small text-end">
                              ₹{Number(b.estimatedAmount).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                        {data.recentBookings.length === 0 && (
                          <tr>
                            <td colSpan={6} className="text-center text-muted py-3 small">
                              No bookings recorded yet
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className="col-lg-5">
                <div className="panel-card p-3">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <h6 className="fw-bold mb-0">Pending Payments</h6>
                    <Link to="/invoices" className="small text-decoration-none">
                      All Invoices
                    </Link>
                  </div>
                  <div className="table-responsive">
                    <table className="table table-sm mb-0">
                      <thead>
                        <tr>
                          <th>Invoice #</th>
                          <th>Guest</th>
                          <th className="text-end">Balance Due</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.pendingPayments.map((p) => (
                          <tr key={p.invoiceId}>
                            <td className="small fw-semibold">{p.invoiceNumber}</td>
                            <td className="small">{p.guestName}</td>
                            <td className="small text-end text-danger fw-semibold">
                              ₹{Number(p.balanceDue).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                        {data.pendingPayments.length === 0 && (
                          <tr>
                            <td colSpan={3} className="text-center text-muted py-3 small">
                              No pending invoice balances
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
};
