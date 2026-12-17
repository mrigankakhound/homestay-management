import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { StatusBadge } from '../../components/StatusBadge';

interface CalendarData {
  rooms: Array<{
    id: string;
    roomNumber: string;
    roomType: { name: string };
  }>;
  reservations: Array<{
    id: string;
    roomId: string;
    checkInAt: string;
    checkOutAt: string;
    booking: {
      id: string;
      bookingNumber: string;
      bookingType: string;
      status: string;
      expectedCheckIn: string;
      expectedCheckOut: string;
      guest: { fullName: string; mobile: string };
    };
  }>;
  blocks: Array<{
    id: string;
    roomId: string;
    blockType: string;
    reason: string;
    startAt: string;
    endAt: string;
  }>;
}

export const CalendarPage: React.FC = () => {
  const [startDate, setStartDate] = useState(dayjs().startOf('day'));
  const [daysCount] = useState(14);
  const [data, setData] = useState<CalendarData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedReservation, setSelectedReservation] = useState<
    CalendarData['reservations'][0] | null
  >(null);

  const loadCalendar = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get('/availability/calendar', {
        params: {
          start: startDate.toISOString(),
          end: startDate.add(daysCount, 'day').endOf('day').toISOString(),
        },
      });
      setData(res.data.data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [startDate, daysCount]);

  useEffect(() => {
    loadCalendar();
  }, [loadCalendar]);

  const dates = Array.from({ length: daysCount }, (_, i) => startDate.add(i, 'day'));

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Booking Calendar</h5>
          <div className="text-muted small">Room timeline across dates (click a block for details)</div>
        </div>
        <div className="d-flex align-items-center gap-2">
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            onClick={() => setStartDate((d) => d.subtract(7, 'day'))}
          >
            <ChevronLeft size={15} /> Prev Week
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-primary"
            onClick={() => setStartDate(dayjs().startOf('day'))}
          >
            Today
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            onClick={() => setStartDate((d) => d.add(7, 'day'))}
          >
            Next Week <ChevronRight size={15} />
          </button>
        </div>
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}

      <div className="panel-card p-3">
        {loading || !data ? (
          <div className="text-center text-muted py-4">Loading calendar...</div>
        ) : (
          <div className="calendar-grid">
            <table className="table table-sm calendar-table mb-0">
              <thead>
                <tr>
                  <th>Room</th>
                  {dates.map((d) => (
                    <th key={d.format('YYYY-MM-DD')} className="text-center">
                      <div>{d.format('ddd')}</div>
                      <div className="fw-bold">{d.format('DD MMM')}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rooms.map((room) => (
                  <tr key={room.id}>
                    <td>
                      <div className="fw-bold">Room {room.roomNumber}</div>
                      <div className="text-muted" style={{ fontSize: '0.72rem' }}>
                        {room.roomType.name}
                      </div>
                    </td>
                    {dates.map((day) => {
                      const dayStart = day.startOf('day').toDate();
                      const dayEnd = day.endOf('day').toDate();

                      const dayReservations = data.reservations.filter(
                        (r) =>
                          r.roomId === room.id &&
                          new Date(r.checkInAt) < dayEnd &&
                          new Date(r.checkOutAt) > dayStart,
                      );
                      const dayBlocks = data.blocks.filter(
                        (b) =>
                          b.roomId === room.id &&
                          new Date(b.startAt) < dayEnd &&
                          new Date(b.endAt) > dayStart,
                      );

                      return (
                        <td key={day.format('YYYY-MM-DD')}>
                          <div className="d-flex flex-column gap-1">
                            {dayReservations.map((resv) => (
                              <button
                                key={resv.id}
                                type="button"
                                className={`calendar-block-btn ${
                                  resv.booking.status === 'CHECKED_IN' ? 'checked-in' : ''
                                }`}
                                onClick={() => setSelectedReservation(resv)}
                              >
                                <div className="fw-semibold text-truncate">
                                  {resv.booking.guest.fullName}
                                </div>
                                <div style={{ fontSize: '0.68rem', opacity: 0.9 }}>
                                  {resv.booking.bookingNumber}
                                </div>
                              </button>
                            ))}
                            {dayBlocks.map((blk) => (
                              <div key={blk.id} className="calendar-block-btn maintenance">
                                {blk.blockType}: {blk.reason}
                              </div>
                            ))}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedReservation && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header py-2">
                <h6 className="modal-title mb-0">
                  {selectedReservation.booking.bookingNumber}{' '}
                  <StatusBadge status={selectedReservation.booking.status} />
                </h6>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setSelectedReservation(null)}
                />
              </div>
              <div className="modal-body small">
                <div>
                  <strong>Guest:</strong> {selectedReservation.booking.guest.fullName} (
                  {selectedReservation.booking.guest.mobile})
                </div>
                <div>
                  <strong>Booking Type:</strong> {selectedReservation.booking.bookingType}
                </div>
                <div>
                  <strong>Check-In:</strong>{' '}
                  {dayjs(selectedReservation.checkInAt).format('DD MMM YYYY HH:mm')}
                </div>
                <div>
                  <strong>Check-Out:</strong>{' '}
                  {dayjs(selectedReservation.checkOutAt).format('DD MMM YYYY HH:mm')}
                </div>
              </div>
              <div className="modal-footer py-2">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  onClick={() => setSelectedReservation(null)}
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
