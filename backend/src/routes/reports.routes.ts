import { Router } from 'express';
import dayjs from 'dayjs';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { PERMISSIONS } from '../utils/permissions';
import { sendSuccess } from '../utils/response';
import { AppError } from '../utils/errors';
import { d, maxZero, sumMoney } from '../utils/decimal';
import { generateReportPdfBuffer } from '../services/pdf.service';
import { generateReportExcelBuffer } from '../services/excel.service';

// ==========================================
// 1. DASHBOARD ROUTER (/api/v1/dashboard)
// ==========================================
export const dashboardRouter = Router();
dashboardRouter.use(authenticate);

dashboardRouter.get('/', requirePermission(PERMISSIONS.DASHBOARD_VIEW), async (req, res, next) => {
  try {
    const now = new Date();
    const filterFrom = req.query.from ? dayjs(String(req.query.from)).startOf('day').toDate() : dayjs(now).startOf('month').toDate();
    const filterTo = req.query.to ? dayjs(String(req.query.to)).endOf('day').toDate() : dayjs(now).endOf('month').toDate();

    const todayStart = dayjs(now).startOf('day').toDate();
    const todayEnd = dayjs(now).endOf('day').toDate();

    const [
      rooms,
      activeStays,
      activeBlocks,
      todaysArrivalsList,
      todaysDeparturesList,
      todaysPayments,
      todaysRefunds,
      rangePayments,
      rangeRefunds,
      rangeInvoices,
      allTaxInvoices,
      recentBookings,
      upcomingCheckIns,
      upcomingCheckOuts,
    ] = await Promise.all([
      prisma.room.findMany({
        include: { roomType: { select: { name: true } } },
        orderBy: [{ floor: 'asc' }, { roomNumber: 'asc' }],
      }),
      prisma.stay.findMany({
        where: { status: 'ACTIVE' },
        include: {
          guest: { select: { id: true, fullName: true, mobile: true } },
          room: { select: { id: true, roomNumber: true } },
          booking: { select: { id: true, bookingNumber: true, bookingType: true } },
        },
        orderBy: { expectedCheckOutAt: 'asc' },
      }),
      prisma.roomBlock.findMany({
        where: { isActive: true, startAt: { lte: now }, endAt: { gt: now } },
      }),
      prisma.booking.findMany({
        where: {
          status: { in: ['PENDING', 'CONFIRMED'] },
          expectedCheckIn: { gte: todayStart, lte: todayEnd },
        },
        include: {
          guest: { select: { id: true, fullName: true, mobile: true } },
          bookingRooms: { include: { room: { select: { roomNumber: true } } } },
        },
        orderBy: { expectedCheckIn: 'asc' },
      }),
      prisma.stay.findMany({
        where: {
          status: 'ACTIVE',
          expectedCheckOutAt: { gte: todayStart, lte: todayEnd },
        },
        include: {
          guest: { select: { id: true, fullName: true, mobile: true } },
          room: { select: { roomNumber: true } },
          booking: { select: { id: true, bookingNumber: true } },
        },
        orderBy: { expectedCheckOutAt: 'asc' },
      }),
      prisma.payment.findMany({
        where: { status: 'SUCCESS', paymentDate: { gte: todayStart, lte: todayEnd } },
        select: { amount: true },
      }),
      prisma.refund.findMany({
        where: { status: 'SUCCESS', refundDate: { gte: todayStart, lte: todayEnd } },
        select: { amount: true },
      }),
      prisma.payment.findMany({
        where: { status: 'SUCCESS', paymentDate: { gte: filterFrom, lte: filterTo } },
        select: { amount: true, paymentDate: true, paymentMethod: true },
      }),
      prisma.refund.findMany({
        where: { status: 'SUCCESS', refundDate: { gte: filterFrom, lte: filterTo } },
        select: { amount: true, refundDate: true },
      }),
      prisma.invoice.findMany({
        where: { type: 'TAX_INVOICE', issueDate: { gte: filterFrom, lte: filterTo } },
        select: { grandTotal: true },
      }),
      prisma.invoice.findMany({
        where: { type: 'TAX_INVOICE', status: { in: ['ISSUED', 'PARTIALLY_PAID'] } },
        include: {
          booking: {
            select: {
              id: true,
              bookingNumber: true,
              guest: { select: { id: true, fullName: true, mobile: true } },
              payments: { where: { status: 'SUCCESS' }, select: { amount: true } },
              refunds: { where: { status: 'SUCCESS' }, select: { amount: true } },
            },
          },
          creditNotes: { select: { grandTotal: true } },
        },
        orderBy: { issueDate: 'desc' },
        take: 25,
      }),
      prisma.booking.findMany({
        take: 8,
        orderBy: { createdAt: 'desc' },
        include: {
          guest: { select: { id: true, fullName: true, mobile: true } },
          bookingRooms: { include: { room: { select: { roomNumber: true } } } },
        },
      }),
      prisma.booking.findMany({
        where: {
          status: { in: ['PENDING', 'CONFIRMED'] },
          expectedCheckIn: { gte: now, lte: dayjs(now).add(3, 'day').endOf('day').toDate() },
        },
        take: 8,
        orderBy: { expectedCheckIn: 'asc' },
        include: {
          guest: { select: { id: true, fullName: true, mobile: true } },
          bookingRooms: { include: { room: { select: { roomNumber: true } } } },
        },
      }),
      prisma.stay.findMany({
        where: { status: 'ACTIVE' },
        take: 8,
        orderBy: { expectedCheckOutAt: 'asc' },
        include: {
          guest: { select: { id: true, fullName: true, mobile: true } },
          room: { select: { roomNumber: true } },
          booking: { select: { id: true, bookingNumber: true } },
        },
      }),
    ]);

    const occupiedRoomIds = new Set(activeStays.map((s) => s.roomId));
    const blockedRoomIds = new Set(activeBlocks.map((b) => b.roomId));

    // Reserved right now (confirmed booking starting within next 24h on non-occupied room)
    const reservedTodayBookings = await prisma.bookingRoom.findMany({
      where: {
        isActive: true,
        checkInAt: { lte: todayEnd },
        checkOutAt: { gt: now },
        booking: { status: { in: ['PENDING', 'CONFIRMED'] } },
      },
      select: { roomId: true },
    });
    const reservedRoomIds = new Set(
      reservedTodayBookings.map((br) => br.roomId).filter((id) => !occupiedRoomIds.has(id)),
    );

    let totalRooms = 0;
    let availableRooms = 0;
    let occupiedRooms = 0;
    let reservedRooms = 0;
    let maintenanceRooms = 0;

    for (const r of rooms) {
      if (r.operationalStatus === 'INACTIVE') continue;
      totalRooms += 1;
      if (r.operationalStatus === 'MAINTENANCE' || blockedRoomIds.has(r.id)) {
        maintenanceRooms += 1;
      } else if (occupiedRoomIds.has(r.id)) {
        occupiedRooms += 1;
      } else if (reservedRoomIds.has(r.id)) {
        reservedRooms += 1;
      } else {
        availableRooms += 1;
      }
    }

    const todaysCollection = sumMoney(todaysPayments.map((p) => p.amount)).minus(
      sumMoney(todaysRefunds.map((r) => r.amount)),
    );
    const periodRevenue = sumMoney(rangePayments.map((p) => p.amount)).minus(
      sumMoney(rangeRefunds.map((r) => r.amount)),
    );
    const periodInvoiced = sumMoney(rangeInvoices.map((i) => i.grandTotal));

    const pendingPayments = allTaxInvoices
      .map((inv) => {
        const credited = sumMoney(inv.creditNotes.map((c) => c.grandTotal));
        const netInvoice = maxZero(d(inv.grandTotal).minus(credited));
        const paid = sumMoney(inv.booking.payments.map((p) => p.amount));
        const refunded = sumMoney(inv.booking.refunds.map((r) => r.amount));
        const balance = maxZero(netInvoice.minus(paid).plus(refunded));
        return {
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          bookingId: inv.booking.id,
          bookingNumber: inv.booking.bookingNumber,
          guestName: inv.booking.guest.fullName,
          guestMobile: inv.booking.guest.mobile,
          grandTotal: netInvoice.toFixed(2),
          paidAmount: paid.toFixed(2),
          balanceDue: balance.toFixed(2),
          issueDate: inv.issueDate,
        };
      })
      .filter((p) => d(p.balanceDue).gt(0));

    const outstandingPaymentsTotal = sumMoney(pendingPayments.map((p) => p.balanceDue));

    // Build 7-day collection trend from payments - refunds
    const last7Start = dayjs(now).subtract(6, 'day').startOf('day');
    const [weekPayments, weekRefunds] = await Promise.all([
      prisma.payment.findMany({
        where: { status: 'SUCCESS', paymentDate: { gte: last7Start.toDate(), lte: todayEnd } },
        select: { amount: true, paymentDate: true },
      }),
      prisma.refund.findMany({
        where: { status: 'SUCCESS', refundDate: { gte: last7Start.toDate(), lte: todayEnd } },
        select: { amount: true, refundDate: true },
      }),
    ]);

    const dailyTrend: Array<{ date: string; netCollection: number }> = [];
    for (let i = 0; i < 7; i++) {
      const day = last7Start.add(i, 'day');
      const dayStr = day.format('YYYY-MM-DD');
      const pSum = sumMoney(
        weekPayments.filter((p) => dayjs(p.paymentDate).format('YYYY-MM-DD') === dayStr).map((p) => p.amount),
      );
      const rSum = sumMoney(
        weekRefunds.filter((r) => dayjs(r.refundDate).format('YYYY-MM-DD') === dayStr).map((r) => r.amount),
      );
      dailyTrend.push({
        date: day.format('DD MMM'),
        netCollection: pSum.minus(rSum).toNumber(),
      });
    }

    const occupancyRate = totalRooms > 0 ? Number(((occupiedRooms / totalRooms) * 100).toFixed(1)) : 0;

    return sendSuccess(res, {
      metrics: {
        totalRooms,
        availableRooms,
        occupiedRooms,
        reservedRooms,
        maintenanceRooms,
        occupancyRate,
        todaysArrivals: todaysArrivalsList.length,
        todaysDepartures: todaysDeparturesList.length,
        activeStays: activeStays.length,
        todaysCollection: todaysCollection.toFixed(2),
        monthlyRevenue: periodRevenue.toFixed(2),
        monthlyInvoiced: periodInvoiced.toFixed(2),
        outstandingPayments: outstandingPaymentsTotal.toFixed(2),
      },
      filterRange: { from: filterFrom, to: filterTo },
      recentBookings,
      upcomingCheckIns,
      upcomingCheckOuts,
      pendingPayments: pendingPayments.slice(0, 10),
      dailyTrend,
    });
  } catch (err) {
    return next(err);
  }
});

// ==========================================
// 2. REPORTS ROUTER (/api/v1/reports)
// ==========================================
export const reportsRouter = Router();
reportsRouter.use(authenticate);

function parseDateRange(req: { query: Record<string, unknown> }) {
  const from = req.query.from
    ? dayjs(String(req.query.from)).startOf('day').toDate()
    : dayjs().startOf('month').toDate();
  const to = req.query.to
    ? dayjs(String(req.query.to)).endOf('day').toDate()
    : dayjs().endOf('day').toDate();
  if (to < from) {
    throw new AppError('End date must be on or after start date', 400, 'INVALID_DATE_RANGE');
  }
  return { from, to };
}

async function handleExportIfRequested(
  req: { query: Record<string, unknown> },
  res: Parameters<typeof sendSuccess>[0],
  payload: {
    sheetName: string;
    title: string;
    subtitle: string;
    columns: Array<{ header: string; key: string; width: number }>;
    rows: Array<Record<string, string | number>>;
    summaryLines?: Array<{ label: string; value: string }>;
    rawResult: unknown;
  },
) {
  const format = String(req.query.format || 'json').toLowerCase();
  const property = await prisma.property.findFirst();
  const propertyName = property?.name || 'Homestay Property';

  if (format === 'pdf') {
    const buffer = await generateReportPdfBuffer({
      propertyName,
      title: payload.title,
      subtitle: payload.subtitle,
      columns: payload.columns,
      rows: payload.rows,
      summaryLines: payload.summaryLines,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${payload.sheetName}.pdf"`);
    return res.send(buffer);
  }

  if (format === 'xlsx' || format === 'excel') {
    const buffer = await generateReportExcelBuffer({
      sheetName: payload.sheetName,
      title: `${propertyName} - ${payload.title}`,
      subtitle: payload.subtitle,
      columns: payload.columns,
      rows: payload.rows,
      summaryLines: payload.summaryLines,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${payload.sheetName}.xlsx"`);
    return res.send(buffer);
  }

  return sendSuccess(res, payload.rawResult);
}

reportsRouter.get('/revenue', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const { from, to } = parseDateRange(req);
    const granularity = String(req.query.granularity || 'daily'); // daily | weekly | monthly

    const [payments, refunds, invoices, expenses] = await Promise.all([
      prisma.payment.findMany({
        where: { status: 'SUCCESS', paymentDate: { gte: from, lte: to } },
        orderBy: { paymentDate: 'asc' },
      }),
      prisma.refund.findMany({
        where: { status: 'SUCCESS', refundDate: { gte: from, lte: to } },
        orderBy: { refundDate: 'asc' },
      }),
      prisma.invoice.findMany({
        where: { type: 'TAX_INVOICE', issueDate: { gte: from, lte: to } },
        orderBy: { issueDate: 'asc' },
      }),
      prisma.expense.findMany({
        where: { expenseDate: { gte: from, lte: to } },
      }),
    ]);

    const bucketKey = (dt: Date) => {
      const m = dayjs(dt);
      if (granularity === 'monthly') return m.format('YYYY-MM');
      if (granularity === 'weekly') return `${m.startOf('week').format('YYYY-MM-DD')} (Wk)`;
      return m.format('YYYY-MM-DD');
    };

    const buckets = new Map<
      string,
      { period: string; grossPayments: string; refunds: string; netCollections: string; invoicedTotal: string }
    >();

    const ensureBucket = (key: string) => {
      if (!buckets.has(key)) {
        buckets.set(key, {
          period: key,
          grossPayments: '0.00',
          refunds: '0.00',
          netCollections: '0.00',
          invoicedTotal: '0.00',
        });
      }
      return buckets.get(key)!;
    };

    for (const p of payments) {
      const b = ensureBucket(bucketKey(p.paymentDate));
      b.grossPayments = d(b.grossPayments).plus(d(p.amount)).toFixed(2);
    }
    for (const r of refunds) {
      const b = ensureBucket(bucketKey(r.refundDate));
      b.refunds = d(b.refunds).plus(d(r.amount)).toFixed(2);
    }
    for (const inv of invoices) {
      const b = ensureBucket(bucketKey(inv.issueDate));
      b.invoicedTotal = d(b.invoicedTotal).plus(d(inv.grandTotal)).toFixed(2);
    }

    const rows = Array.from(buckets.values())
      .sort((a, b) => a.period.localeCompare(b.period))
      .map((b) => ({
        ...b,
        netCollections: d(b.grossPayments).minus(d(b.refunds)).toFixed(2),
      }));

    const totalGrossPayments = sumMoney(payments.map((p) => p.amount));
    const totalRefunds = sumMoney(refunds.map((r) => r.amount));
    const netRevenue = totalGrossPayments.minus(totalRefunds);
    const totalInvoiced = sumMoney(invoices.map((i) => i.grandTotal));
    const totalExpenses = sumMoney(expenses.map((e) => e.amount));

    const summary = {
      totalGrossPayments: totalGrossPayments.toFixed(2),
      totalRefunds: totalRefunds.toFixed(2),
      netCollections: netRevenue.toFixed(2),
      totalInvoiced: totalInvoiced.toFixed(2),
      totalExpenses: totalExpenses.toFixed(2),
      netOperatingCashflow: netRevenue.minus(totalExpenses).toFixed(2),
    };

    return handleExportIfRequested(req, res, {
      sheetName: 'revenue-report',
      title: `Revenue Report (${granularity.toUpperCase()})`,
      subtitle: `${dayjs(from).format('DD MMM YYYY')} to ${dayjs(to).format('DD MMM YYYY')}`,
      columns: [
        { header: 'Period', key: 'period', width: 140 },
        { header: 'Gross Payments', key: 'grossPayments', width: 130 },
        { header: 'Refunds', key: 'refunds', width: 110 },
        { header: 'Net Collections', key: 'netCollections', width: 130 },
        { header: 'Invoiced Total', key: 'invoicedTotal', width: 130 },
      ],
      rows,
      summaryLines: [
        { label: 'Net Collections (Cash Basis)', value: summary.netCollections },
        { label: 'Total Invoiced (Accrual)', value: summary.totalInvoiced },
        { label: 'Total Expenses', value: summary.totalExpenses },
        { label: 'Net Operating Cashflow', value: summary.netOperatingCashflow },
      ],
      rawResult: { summary, rows, from, to, granularity },
    });
  } catch (err) {
    return next(err);
  }
});

reportsRouter.get('/occupancy', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const { from, to } = parseDateRange(req);
    const totalDays = Math.max(1, dayjs(to).diff(dayjs(from), 'day') + 1);

    const [rooms, stays] = await Promise.all([
      prisma.room.findMany({
        where: { operationalStatus: { not: 'INACTIVE' } },
        include: { roomType: { select: { name: true } } },
        orderBy: { roomNumber: 'asc' },
      }),
      prisma.stay.findMany({
        where: {
          status: { in: ['ACTIVE', 'CHECKED_OUT'] },
          checkInAt: { lte: to },
          OR: [{ actualCheckOutAt: { gte: from } }, { actualCheckOutAt: null }],
        },
      }),
    ]);

    const rows = rooms.map((room) => {
      const roomStays = stays.filter((s) => s.roomId === room.id);
      let occupiedHours = 0;
      for (const s of roomStays) {
        const start = s.checkInAt > from ? s.checkInAt : from;
        const endRaw = s.actualCheckOutAt || new Date();
        const end = endRaw < to ? endRaw : to;
        if (end > start) {
          occupiedHours += dayjs(end).diff(dayjs(start), 'minute') / 60;
        }
      }
      const totalPeriodHours = totalDays * 24;
      const occupancyPct = Math.min(100, (occupiedHours / totalPeriodHours) * 100);
      return {
        roomNumber: room.roomNumber,
        roomType: room.roomType.name,
        floor: room.floor || '-',
        totalStays: roomStays.length,
        occupiedHours: occupiedHours.toFixed(1),
        occupancyPercent: `${occupancyPct.toFixed(1)}%`,
      };
    });

    return handleExportIfRequested(req, res, {
      sheetName: 'occupancy-report',
      title: 'Room Occupancy Report',
      subtitle: `${dayjs(from).format('DD MMM YYYY')} to ${dayjs(to).format('DD MMM YYYY')}`,
      columns: [
        { header: 'Room', key: 'roomNumber', width: 80 },
        { header: 'Room Type', key: 'roomType', width: 130 },
        { header: 'Floor', key: 'floor', width: 100 },
        { header: 'Stays Count', key: 'totalStays', width: 100 },
        { header: 'Occupied Hours', key: 'occupiedHours', width: 120 },
        { header: 'Occupancy %', key: 'occupancyPercent', width: 110 },
      ],
      rows,
      rawResult: { rows, from, to, totalDays },
    });
  } catch (err) {
    return next(err);
  }
});

reportsRouter.get('/bookings', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const { from, to } = parseDateRange(req);
    const status = req.query.status ? String(req.query.status) : undefined;
    const bookings = await prisma.booking.findMany({
      where: {
        createdAt: { gte: from, lte: to },
        ...(status ? { status: status as never } : {}),
      },
      include: {
        guest: { select: { fullName: true, mobile: true } },
        bookingRooms: { include: { room: { select: { roomNumber: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const rows = bookings.map((b) => ({
      bookingNumber: b.bookingNumber,
      guestName: b.guest.fullName,
      mobile: b.guest.mobile,
      room: b.bookingRooms.map((r) => r.room.roomNumber).join(', '),
      type: b.bookingType,
      source: b.source,
      status: b.status,
      checkIn: dayjs(b.expectedCheckIn).format('DD/MM/YY HH:mm'),
      checkOut: dayjs(b.expectedCheckOut).format('DD/MM/YY HH:mm'),
      estimatedAmount: b.estimatedAmount.toFixed(2),
    }));

    return handleExportIfRequested(req, res, {
      sheetName: 'booking-history',
      title: status ? `Bookings Report (${status})` : 'Booking History Report',
      subtitle: `${dayjs(from).format('DD MMM YYYY')} to ${dayjs(to).format('DD MMM YYYY')}`,
      columns: [
        { header: 'Booking No', key: 'bookingNumber', width: 115 },
        { header: 'Guest', key: 'guestName', width: 120 },
        { header: 'Mobile', key: 'mobile', width: 85 },
        { header: 'Room', key: 'room', width: 55 },
        { header: 'Type', key: 'type', width: 65 },
        { header: 'Status', key: 'status', width: 85 },
        { header: 'Check-In', key: 'checkIn', width: 95 },
        { header: 'Amount', key: 'estimatedAmount', width: 80 },
      ],
      rows,
      rawResult: { rows, count: rows.length, from, to },
    });
  } catch (err) {
    return next(err);
  }
});

reportsRouter.get('/guests', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const guests = await prisma.guest.findMany({
      include: {
        bookings: {
          include: {
            payments: { where: { status: 'SUCCESS' }, select: { amount: true } },
            refunds: { where: { status: 'SUCCESS' }, select: { amount: true } },
          },
        },
        stays: { select: { id: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const rows = guests.map((g) => {
      let paid = d(0);
      let refunded = d(0);
      for (const b of g.bookings) {
        paid = paid.plus(sumMoney(b.payments.map((p) => p.amount)));
        refunded = refunded.plus(sumMoney(b.refunds.map((r) => r.amount)));
      }
      return {
        fullName: g.fullName,
        mobile: g.mobile,
        email: g.email || '-',
        totalBookings: g.bookings.length,
        totalStays: g.stays.length,
        netPaid: paid.minus(refunded).toFixed(2),
      };
    });

    return handleExportIfRequested(req, res, {
      sheetName: 'guest-history',
      title: 'Guest History Report',
      subtitle: `Generated on ${dayjs().format('DD MMM YYYY HH:mm')}`,
      columns: [
        { header: 'Guest Name', key: 'fullName', width: 160 },
        { header: 'Mobile', key: 'mobile', width: 110 },
        { header: 'Email', key: 'email', width: 170 },
        { header: 'Bookings', key: 'totalBookings', width: 90 },
        { header: 'Stays', key: 'totalStays', width: 90 },
        { header: 'Net Collected', key: 'netPaid', width: 110 },
      ],
      rows,
      rawResult: { rows, count: rows.length },
    });
  } catch (err) {
    return next(err);
  }
});

reportsRouter.get('/check-ins', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const { from, to } = parseDateRange(req);
    const stays = await prisma.stay.findMany({
      where: { checkInAt: { gte: from, lte: to } },
      include: {
        guest: { select: { fullName: true, mobile: true } },
        room: { select: { roomNumber: true } },
        booking: { select: { bookingNumber: true, bookingType: true, source: true } },
      },
      orderBy: { checkInAt: 'desc' },
    });

    const rows = stays.map((s) => ({
      bookingNumber: s.booking.bookingNumber,
      guestName: s.guest.fullName,
      mobile: s.guest.mobile,
      roomNumber: s.room.roomNumber,
      bookingType: s.booking.bookingType,
      source: s.booking.source,
      checkInAt: dayjs(s.checkInAt).format('DD/MM/YY HH:mm'),
      expectedCheckOut: dayjs(s.expectedCheckOutAt).format('DD/MM/YY HH:mm'),
      status: s.status,
    }));

    return handleExportIfRequested(req, res, {
      sheetName: 'check-in-report',
      title: 'Check-In Report',
      subtitle: `${dayjs(from).format('DD MMM YYYY')} to ${dayjs(to).format('DD MMM YYYY')}`,
      columns: [
        { header: 'Booking No', key: 'bookingNumber', width: 120 },
        { header: 'Guest', key: 'guestName', width: 140 },
        { header: 'Mobile', key: 'mobile', width: 95 },
        { header: 'Room', key: 'roomNumber', width: 65 },
        { header: 'Type', key: 'bookingType', width: 75 },
        { header: 'Check-In', key: 'checkInAt', width: 110 },
        { header: 'Status', key: 'status', width: 95 },
      ],
      rows,
      rawResult: { rows, count: rows.length, from, to },
    });
  } catch (err) {
    return next(err);
  }
});

reportsRouter.get('/check-outs', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const { from, to } = parseDateRange(req);
    const stays = await prisma.stay.findMany({
      where: { status: 'CHECKED_OUT', actualCheckOutAt: { gte: from, lte: to } },
      include: {
        guest: { select: { fullName: true, mobile: true } },
        room: { select: { roomNumber: true } },
        booking: { select: { bookingNumber: true, bookingType: true } },
        invoices: { where: { type: 'TAX_INVOICE' }, select: { invoiceNumber: true, grandTotal: true } },
      },
      orderBy: { actualCheckOutAt: 'desc' },
    });

    const rows = stays.map((s) => ({
      bookingNumber: s.booking.bookingNumber,
      guestName: s.guest.fullName,
      roomNumber: s.room.roomNumber,
      checkInAt: dayjs(s.checkInAt).format('DD/MM/YY HH:mm'),
      checkOutAt: s.actualCheckOutAt ? dayjs(s.actualCheckOutAt).format('DD/MM/YY HH:mm') : '-',
      invoiceNumber: s.invoices[0]?.invoiceNumber || '-',
      invoiceTotal: s.invoices[0] ? s.invoices[0].grandTotal.toFixed(2) : '0.00',
    }));

    return handleExportIfRequested(req, res, {
      sheetName: 'checkout-report',
      title: 'Check-Out Report',
      subtitle: `${dayjs(from).format('DD MMM YYYY')} to ${dayjs(to).format('DD MMM YYYY')}`,
      columns: [
        { header: 'Booking No', key: 'bookingNumber', width: 120 },
        { header: 'Guest', key: 'guestName', width: 145 },
        { header: 'Room', key: 'roomNumber', width: 65 },
        { header: 'Check-In', key: 'checkInAt', width: 110 },
        { header: 'Check-Out', key: 'checkOutAt', width: 110 },
        { header: 'Invoice No', key: 'invoiceNumber', width: 120 },
        { header: 'Invoice Total', key: 'invoiceTotal', width: 95 },
      ],
      rows,
      rawResult: { rows, count: rows.length, from, to },
    });
  } catch (err) {
    return next(err);
  }
});

reportsRouter.get('/cancelled', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const { from, to } = parseDateRange(req);
    const bookings = await prisma.booking.findMany({
      where: {
        status: { in: ['CANCELLED', 'NO_SHOW'] },
        updatedAt: { gte: from, lte: to },
      },
      include: {
        guest: { select: { fullName: true, mobile: true } },
        bookingRooms: { include: { room: { select: { roomNumber: true } } } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const rows = bookings.map((b) => ({
      bookingNumber: b.bookingNumber,
      guestName: b.guest.fullName,
      mobile: b.guest.mobile,
      room: b.bookingRooms.map((r) => r.room.roomNumber).join(', '),
      status: b.status,
      reason: b.cancelReason || '-',
      cancelledAt: b.cancelledAt ? dayjs(b.cancelledAt).format('DD/MM/YY HH:mm') : '-',
    }));

    return handleExportIfRequested(req, res, {
      sheetName: 'cancelled-bookings',
      title: 'Cancelled & No-Show Bookings Report',
      subtitle: `${dayjs(from).format('DD MMM YYYY')} to ${dayjs(to).format('DD MMM YYYY')}`,
      columns: [
        { header: 'Booking No', key: 'bookingNumber', width: 125 },
        { header: 'Guest', key: 'guestName', width: 140 },
        { header: 'Mobile', key: 'mobile', width: 100 },
        { header: 'Room', key: 'room', width: 70 },
        { header: 'Status', key: 'status', width: 90 },
        { header: 'Reason', key: 'reason', width: 150 },
      ],
      rows,
      rawResult: { rows, count: rows.length, from, to },
    });
  } catch (err) {
    return next(err);
  }
});

reportsRouter.get('/pending-payments', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const invoices = await prisma.invoice.findMany({
      where: { type: 'TAX_INVOICE', status: { in: ['ISSUED', 'PARTIALLY_PAID'] } },
      include: {
        creditNotes: { select: { grandTotal: true } },
        booking: {
          select: {
            bookingNumber: true,
            guest: { select: { fullName: true, mobile: true } },
            payments: { where: { status: 'SUCCESS' }, select: { amount: true } },
            refunds: { where: { status: 'SUCCESS' }, select: { amount: true } },
          },
        },
      },
      orderBy: { issueDate: 'desc' },
    });

    const rows = invoices
      .map((inv) => {
        const netInv = maxZero(d(inv.grandTotal).minus(sumMoney(inv.creditNotes.map((c) => c.grandTotal))));
        const paid = sumMoney(inv.booking.payments.map((p) => p.amount));
        const refunded = sumMoney(inv.booking.refunds.map((r) => r.amount));
        const balance = maxZero(netInv.minus(paid).plus(refunded));
        return {
          invoiceNumber: inv.invoiceNumber,
          bookingNumber: inv.booking.bookingNumber,
          guestName: inv.booking.guest.fullName,
          mobile: inv.booking.guest.mobile,
          issueDate: dayjs(inv.issueDate).format('DD/MM/YY'),
          invoiceTotal: netInv.toFixed(2),
          paidAmount: paid.toFixed(2),
          balanceDue: balance.toFixed(2),
        };
      })
      .filter((r) => d(r.balanceDue).gt(0));

    const totalOutstanding = sumMoney(rows.map((r) => r.balanceDue)).toFixed(2);

    return handleExportIfRequested(req, res, {
      sheetName: 'pending-payments',
      title: 'Pending Payments & Receivables Report',
      subtitle: `Generated on ${dayjs().format('DD MMM YYYY HH:mm')}`,
      columns: [
        { header: 'Invoice No', key: 'invoiceNumber', width: 120 },
        { header: 'Booking No', key: 'bookingNumber', width: 120 },
        { header: 'Guest', key: 'guestName', width: 135 },
        { header: 'Mobile', key: 'mobile', width: 95 },
        { header: 'Total', key: 'invoiceTotal', width: 85 },
        { header: 'Paid', key: 'paidAmount', width: 85 },
        { header: 'Balance Due', key: 'balanceDue', width: 95 },
      ],
      rows,
      summaryLines: [{ label: 'Total Outstanding Receivables', value: totalOutstanding }],
      rawResult: { rows, totalOutstanding },
    });
  } catch (err) {
    return next(err);
  }
});

reportsRouter.get('/expenses', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const { from, to } = parseDateRange(req);
    const expenses = await prisma.expense.findMany({
      where: { expenseDate: { gte: from, lte: to } },
      include: { category: { select: { name: true } } },
      orderBy: { expenseDate: 'desc' },
    });

    const rows = expenses.map((e) => ({
      date: dayjs(e.expenseDate).format('DD/MM/YY'),
      category: e.category.name,
      description: e.description,
      method: e.paymentMethod,
      amount: e.amount.toFixed(2),
    }));

    const byCategory = new Map<string, string>();
    for (const e of expenses) {
      const cur = byCategory.get(e.category.name) || '0.00';
      byCategory.set(e.category.name, d(cur).plus(d(e.amount)).toFixed(2));
    }

    const totalExpenses = sumMoney(expenses.map((e) => e.amount)).toFixed(2);

    return handleExportIfRequested(req, res, {
      sheetName: 'expense-report',
      title: 'Expense Report',
      subtitle: `${dayjs(from).format('DD MMM YYYY')} to ${dayjs(to).format('DD MMM YYYY')}`,
      columns: [
        { header: 'Date', key: 'date', width: 95 },
        { header: 'Category', key: 'category', width: 165 },
        { header: 'Description', key: 'description', width: 250 },
        { header: 'Method', key: 'method', width: 100 },
        { header: 'Amount', key: 'amount', width: 100 },
      ],
      rows,
      summaryLines: [{ label: 'Total Expenses', value: totalExpenses }],
      rawResult: {
        rows,
        byCategory: Array.from(byCategory.entries()).map(([category, amount]) => ({ category, amount })),
        totalExpenses,
        from,
        to,
      },
    });
  } catch (err) {
    return next(err);
  }
});

reportsRouter.get('/payment-methods', requirePermission(PERMISSIONS.REPORTS_READ), async (req, res, next) => {
  try {
    const { from, to } = parseDateRange(req);
    const [payments, refunds] = await Promise.all([
      prisma.payment.findMany({
        where: { status: 'SUCCESS', paymentDate: { gte: from, lte: to } },
      }),
      prisma.refund.findMany({
        where: { status: 'SUCCESS', refundDate: { gte: from, lte: to } },
      }),
    ]);

    const methods = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER'] as const;
    const rows = methods.map((method) => {
      const pList = payments.filter((p) => p.paymentMethod === method);
      const rList = refunds.filter((r) => r.refundMethod === method);
      const collected = sumMoney(pList.map((p) => p.amount));
      const refunded = sumMoney(rList.map((r) => r.amount));
      return {
        method,
        transactionsCount: pList.length,
        grossCollected: collected.toFixed(2),
        refunds: refunded.toFixed(2),
        netCollected: collected.minus(refunded).toFixed(2),
      };
    });

    return handleExportIfRequested(req, res, {
      sheetName: 'payment-methods',
      title: 'Payment Method Breakdown Report',
      subtitle: `${dayjs(from).format('DD MMM YYYY')} to ${dayjs(to).format('DD MMM YYYY')}`,
      columns: [
        { header: 'Payment Method', key: 'method', width: 140 },
        { header: 'Transactions', key: 'transactionsCount', width: 110 },
        { header: 'Gross Collected', key: 'grossCollected', width: 140 },
        { header: 'Refunds', key: 'refunds', width: 120 },
        { header: 'Net Collected', key: 'netCollected', width: 140 },
      ],
      rows,
      rawResult: { rows, from, to },
    });
  } catch (err) {
    return next(err);
  }
});

