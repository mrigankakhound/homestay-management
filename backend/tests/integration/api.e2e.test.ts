import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { execSync } from 'child_process';
import path from 'path';

import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';

const app = createApp();

let adminToken = '';
let receptionistToken = '';
let accountantToken = '';

let testRoomTypeId = '';
let testRoom1Id = '';
let testRoom2Id = '';
let testGuestId = '';
let testBookingId = '';
let testStayId = '';
let testInvoiceId = '';
let testPaymentId = '';

describe('Hotel & Homestay API Integration & E2E Tests', () => {
  beforeAll(async () => {
    const backendDir = path.resolve(__dirname, '../..');
    execSync('npx prisma migrate reset --force --skip-seed', {
      cwd: backendDir,
      env: {
        ...process.env,
        DATABASE_URL: process.env.DATABASE_URL,
        DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
      },
      stdio: 'pipe',
    });
    execSync('npx tsx prisma/seed.ts', {
      cwd: backendDir,
      env: {
        ...process.env,
        DATABASE_URL: process.env.DATABASE_URL,
        DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
      },
      stdio: 'pipe',
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('rejects unauthenticated requests to protected routes', async () => {
    const res = await request(app).get('/api/v1/dashboard');
    expect(res.status).toBe(401);
  });

  it('logs in Admin, Receptionist, and Accountant', async () => {
    const adminRes = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@homestay.local',
      password: 'Admin@12345',
    });
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data.accessToken).toBeTruthy();
    adminToken = adminRes.body.data.accessToken;

    const recRes = await request(app).post('/api/v1/auth/login').send({
      email: 'reception@homestay.local',
      password: 'Staff@12345',
    });
    expect(recRes.status).toBe(200);
    receptionistToken = recRes.body.data.accessToken;

    const accRes = await request(app).post('/api/v1/auth/login').send({
      email: 'accounts@homestay.local',
      password: 'Staff@12345',
    });
    expect(accRes.status).toBe(200);
    accountantToken = accRes.body.data.accessToken;
  });

  it('enforces RBAC permissions on backend endpoints', async () => {
    // Receptionist cannot update property settings or create rooms
    const forbiddenSettings = await request(app)
      .put('/api/v1/settings')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        currencyCode: 'INR',
        currencySymbol: '₹',
        timezone: 'Asia/Kolkata',
        defaultCheckInTime: '13:00',
        defaultCheckOutTime: '11:00',
        isGstRegistered: true,
        gstin: '05ABCDE1234F1Z5',
        applyGstOnRoom: true,
        applyGstOnServices: true,
      });
    expect(forbiddenSettings.status).toBe(403);

    // Accountant cannot create bookings
    const forbiddenBooking = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({});
    expect(forbiddenBooking.status).toBe(403);
  });

  it('creates room type, rate plan, and rooms as Admin', async () => {
    const rtRes = await request(app)
      .post('/api/v1/room-types')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Studio Loft',
        code: 'STL',
        description: 'E2E test studio loft',
        baseMaxGuests: 2,
        maxExtraGuests: 1,
      });
    expect(rtRes.status).toBe(201);
    testRoomTypeId = rtRes.body.data.id;

    const rpRes = await request(app)
      .post('/api/v1/rate-plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomTypeId: testRoomTypeId,
        name: 'Studio Standard Rate',
        hourlyRate: 500,
        nightlyRate: 2500,
        minHourlyDuration: 2,
        hourlyGraceMinutes: 15,
        additionalHourRate: 400,
        hourlyRoundingPolicy: 'CEIL_HOUR',
        nightlyPolicy: 'STANDARD_CHECKOUT',
        standardCheckInTime: '13:00',
        standardCheckOutTime: '11:00',
        maxGuests: 2,
        extraGuestCharge: 400,
        effectiveFrom: '2026-01-01T00:00:00Z',
      });
    expect(rpRes.status).toBe(201);

    const r1Res = await request(app)
      .post('/api/v1/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomTypeId: testRoomTypeId,
        roomNumber: '401',
        floor: '4th Floor',
        maxGuests: 3,
      });
    expect(r1Res.status).toBe(201);
    testRoom1Id = r1Res.body.data.id;

    const r2Res = await request(app)
      .post('/api/v1/rooms')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomTypeId: testRoomTypeId,
        roomNumber: '402',
        floor: '4th Floor',
        maxGuests: 3,
      });
    expect(r2Res.status).toBe(201);
    testRoom2Id = r2Res.body.data.id;
  });

  it('registers a guest and creates an hourly booking with pricing snapshot', async () => {
    const gRes = await request(app)
      .post('/api/v1/guests')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        fullName: 'Aarav Sharma',
        mobile: '9876543210',
        email: 'aarav@example.com',
        address: 'New Delhi',
        idProofType: 'Aadhaar',
        idProofNumber: '123456789012',
        adultsCount: 2,
        childrenCount: 0,
      });
    expect(gRes.status).toBe(201);
    testGuestId = gRes.body.data.id;

    const checkIn = new Date('2026-12-20T10:00:00Z');
    const checkOut = new Date('2026-12-20T13:00:00Z'); // 3 hours -> 2*500 + 1*400 = 1400

    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        guestId: testGuestId,
        roomId: testRoom1Id,
        bookingType: 'HOURLY',
        source: 'PHONE',
        status: 'CONFIRMED',
        expectedCheckIn: checkIn.toISOString(),
        expectedCheckOut: checkOut.toISOString(),
        adultsCount: 2,
        childrenCount: 0,
        advancePayment: {
          amount: 500,
          paymentMethod: 'UPI',
          referenceNumber: 'UPI123456',
        },
      });
    expect(bRes.status).toBe(201);
    expect(Number(bRes.body.data.estimatedAmount)).toBe(1400);
    testBookingId = bRes.body.data.id;

    // Update rate plan to higher price and confirm existing booking snapshot is unchanged
    const rp2Res = await request(app)
      .post('/api/v1/rate-plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomTypeId: testRoomTypeId,
        name: 'Studio Peak Rate',
        hourlyRate: 900,
        nightlyRate: 4500,
        minHourlyDuration: 2,
        hourlyGraceMinutes: 15,
        additionalHourRate: 700,
        effectiveFrom: '2026-06-01T00:00:00Z',
      });
    expect(rp2Res.status).toBe(201);

    const bGet = await request(app)
      .get(`/api/v1/bookings/${testBookingId}`)
      .set('Authorization', `Bearer ${receptionistToken}`);
    expect(bGet.status).toBe(200);
    expect(Number(bGet.body.data.estimatedAmount)).toBe(1400);
    expect(Number(bGet.body.data.pricingSnapshot.hourlyRate)).toBe(500);
  });

  it('prevents concurrent double-booking for the same room and overlapping dates', async () => {
    const payload = {
      guestId: testGuestId,
      roomId: testRoom2Id,
      bookingType: 'NIGHTLY',
      source: 'ONLINE',
      status: 'CONFIRMED',
      expectedCheckIn: '2026-12-25T13:00:00Z',
      expectedCheckOut: '2026-12-27T11:00:00Z',
      adultsCount: 2,
      childrenCount: 0,
    };

    const [res1, res2] = await Promise.all([
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${receptionistToken}`)
        .send(payload),
      request(app)
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${receptionistToken}`)
        .send(payload),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([201, 409]);

    // Cancel the successful one and verify cancelled booking cannot be checked in
    const winnerId = res1.status === 201 ? res1.body.data.id : res2.body.data.id;
    const cancelRes = await request(app)
      .post(`/api/v1/bookings/${winnerId}/cancel`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ status: 'CANCELLED', reason: 'Guest changed plans' });
    expect(cancelRes.status).toBe(200);

    const checkInCancelled = await request(app)
      .post('/api/v1/check-in')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ bookingId: winnerId });
    expect(checkInCancelled.status).toBe(409);
  });

  it('prevents booking during room maintenance block', async () => {
    const blockRes = await request(app)
      .post('/api/v1/rooms/blocks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roomId: testRoom2Id,
        blockType: 'MAINTENANCE',
        reason: 'AC servicing',
        startAt: '2026-12-28T09:00:00Z',
        endAt: '2026-12-28T18:00:00Z',
      });
    expect(blockRes.status).toBe(201);

    const blockedBooking = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        guestId: testGuestId,
        roomId: testRoom2Id,
        bookingType: 'HOURLY',
        source: 'WALK_IN',
        expectedCheckIn: '2026-12-28T10:00:00Z',
        expectedCheckOut: '2026-12-28T13:00:00Z',
      });
    expect(blockedBooking.status).toBe(409);
  });

  it('executes full E2E stay flow: check-in, charge, extend, transfer, checkout, idempotency, PDF invoice & refund', async () => {
    // 1. Check in hourly booking
    const ciRes = await request(app)
      .post('/api/v1/check-in')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        bookingId: testBookingId,
        actualCheckInAt: '2026-12-20T10:00:00Z',
        expectedCheckOutAt: '2026-12-20T13:00:00Z',
      });
    expect(ciRes.status).toBe(201);
    testStayId = ciRes.body.data.id;

    // 2. Add extra charge
    const chRes = await request(app)
      .post('/api/v1/charges')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        stayId: testStayId,
        category: 'FOOD',
        description: 'Masala Tea & Sandwich',
        quantity: 2,
        unitPrice: 150,
        taxApplicable: true,
      });
    expect(chRes.status).toBe(201);
    expect(Number(chRes.body.data.totalAmount)).toBe(300);

    // 3. Extend stay by 1 hour
    const extRes = await request(app)
      .post(`/api/v1/stays/${testStayId}/extend`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        newExpectedCheckOutAt: '2026-12-20T14:00:00Z',
      });
    expect(extRes.status).toBe(200);

    // 4. Transfer to Room 402
    const trRes = await request(app)
      .post(`/api/v1/stays/${testStayId}/transfer`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        toRoomId: testRoom2Id,
        reason: 'Guest requested quieter room',
      });
    expect(trRes.status).toBe(200);
    expect(trRes.body.data.roomId).toBe(testRoom2Id);

    // 5. Checkout with Idempotency-Key and partial payment
    // Stay 10:00 -> 14:00 = 4 hours -> 2*500 + 2*400 = 1800 room + 300 food = 2100. Advance = 500.
    // Pay 1000 now -> remaining balance = 600.
    const idemKey = 'checkout-e2e-001';
    const coRes = await request(app)
      .post(`/api/v1/checkout/${testStayId}`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        actualCheckOutAt: '2026-12-20T14:00:00Z',
        discountAmount: 0,
        finalPayment: {
          amount: 1000,
          paymentMethod: 'CASH',
        },
      });
    expect(coRes.status).toBe(201);
    expect(Number(coRes.body.data.invoice.grandTotal)).toBe(2100);
    expect(coRes.body.data.invoice.status).toBe('PARTIALLY_PAID');
    expect(Number(coRes.body.data.remainingBalance)).toBe(600);
    testInvoiceId = coRes.body.data.invoice.id;
    testPaymentId = coRes.body.data.finalPayment.id;

    // Replay same Idempotency-Key -> returns cached 201 response without double checkout!
    const coReplay = await request(app)
      .post(`/api/v1/checkout/${testStayId}`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        actualCheckOutAt: '2026-12-20T14:00:00Z',
      });
    expect(coReplay.status).toBe(201);
    expect(coReplay.body.data.invoice.id).toBe(testInvoiceId);

    // 6. Download PDF Invoice
    const pdfRes = await request(app)
      .get(`/api/v1/invoices/${testInvoiceId}/pdf`)
      .set('Authorization', `Bearer ${receptionistToken}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.length).toBeGreaterThan(1000);

    // 7. Record pending payment -> should NOT reduce balance or mark invoice PAID
    const pendingPay = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        bookingId: testBookingId,
        invoiceId: testInvoiceId,
        paymentType: 'FINAL',
        paymentMethod: 'BANK_TRANSFER',
        status: 'PENDING',
        amount: 600,
      });
    expect(pendingPay.status).toBe(201);

    const invAfterPending = await request(app)
      .get(`/api/v1/invoices/${testInvoiceId}`)
      .set('Authorization', `Bearer ${accountantToken}`);
    expect(invAfterPending.body.data.status).toBe('PARTIALLY_PAID');
    expect(invAfterPending.body.data.summary.balanceDue).toBe('600.00');

    // 8. Record final successful payment -> Invoice becomes PAID
    const finalPay = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        bookingId: testBookingId,
        invoiceId: testInvoiceId,
        paymentType: 'FINAL',
        paymentMethod: 'CARD',
        status: 'SUCCESS',
        amount: 600,
      });
    expect(finalPay.status).toBe(201);

    const invAfterPaid = await request(app)
      .get(`/api/v1/invoices/${testInvoiceId}`)
      .set('Authorization', `Bearer ${accountantToken}`);
    expect(invAfterPaid.body.data.status).toBe('PAID');
    expect(invAfterPaid.body.data.summary.balanceDue).toBe('0.00');

    // 9. Process refund as Admin
    const refRes = await request(app)
      .post('/api/v1/refunds')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        bookingId: testBookingId,
        invoiceId: testInvoiceId,
        paymentId: testPaymentId,
        amount: 200,
        refundMethod: 'CASH',
        reason: 'Goodwill adjustment',
      });
    expect(refRes.status).toBe(201);

    // 10. Dashboard & Reports (PDF + Excel export)
    const dashRes = await request(app)
      .get('/api/v1/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.metrics.totalRooms).toBeGreaterThanOrEqual(8);

    const excelRes = await request(app)
      .get('/api/v1/reports/revenue?format=xlsx')
      .set('Authorization', `Bearer ${accountantToken}`);
    expect(excelRes.status).toBe(200);
    expect(excelRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });
});

