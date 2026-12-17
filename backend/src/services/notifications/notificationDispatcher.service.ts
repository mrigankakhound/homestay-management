import dayjs from 'dayjs';
import { NotificationEventType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import { d, maxZero, sumMoney } from '../../utils/decimal';
import { escapeHtml, sendTelegramStaffNotification } from './telegram.service';
import { sendWhatsAppTemplateMessage } from './whatsapp.service';
import { WHATSAPP_TEMPLATE_KEYS } from './whatsappTemplate.service';

async function notifySystemFailureOnTelegram(params: {
  sourceKey: string;
  title: string;
  detail: string;
  bookingId?: string | null;
  stayId?: string | null;
  paymentId?: string | null;
}) {
  try {
    await sendTelegramStaffNotification({
      eventType: 'SYSTEM_FAILURE',
      idempotencyKey: `sys-fail:${params.sourceKey}`,
      bookingId: params.bookingId,
      stayId: params.stayId,
      paymentId: params.paymentId,
      messageText: [
        `<b>Notification Delivery Alert</b>`,
        `<b>Issue:</b> ${escapeHtml(params.title)}`,
        `<b>Details:</b> ${escapeHtml(params.detail)}`,
      ].join('\n'),
    });
  } catch (err) {
    // Prevent endless failure-notification loops
    logger.error({ err }, 'Failed to send SYSTEM_FAILURE alert to Telegram');
  }
}

const inFlightOutboxEvents = new Map<string, Promise<void>>();

export async function processNotificationOutboxEvent(outboxEventId: string): Promise<void> {
  const existingPromise = inFlightOutboxEvents.get(outboxEventId);
  if (existingPromise) {
    return existingPromise;
  }

  const runPromise = executeNotificationOutboxEvent(outboxEventId).finally(() => {
    inFlightOutboxEvents.delete(outboxEventId);
  });
  inFlightOutboxEvents.set(outboxEventId, runPromise);
  return runPromise;
}

async function executeNotificationOutboxEvent(outboxEventId: string): Promise<void> {
  const event = await prisma.notificationEvent.findUnique({
    where: { id: outboxEventId },
  });

  if (!event) return;
  if (event.status === 'PROCESSED' || event.status === 'CANCELLED') {
    return;
  }

  await prisma.notificationEvent.update({
    where: { id: event.id },
    data: { lastAttemptAt: new Date() },
  });

  const property = await prisma.property.findFirst({ include: { settings: true } });
  const propertyName = property?.name || 'Homestay Property';
  const payload = (event.payload || {}) as Record<string, unknown>;

  try {
    switch (event.eventType) {
      case 'BOOKING_CONFIRMED': {
        const booking = await prisma.booking.findUnique({
          where: { id: event.aggregateId },
          include: {
            guest: true,
            bookingRooms: { include: { room: true } },
          },
        });
        if (!booking || !['CONFIRMED', 'CHECKED_IN'].includes(booking.status)) {
          await prisma.notificationEvent.update({
            where: { id: event.id },
            data: { status: 'CANCELLED', errorMessage: 'Booking is no longer confirmed' },
          });
          return;
        }

        const roomNumbers = booking.bookingRooms.map((br) => br.room.roomNumber).join(', ') || '-';
        const checkInFmt = dayjs(booking.expectedCheckIn).format('DD MMM YYYY HH:mm');
        const checkOutFmt = dayjs(booking.expectedCheckOut).format('DD MMM YYYY HH:mm');

        const waResult = await sendWhatsAppTemplateMessage({
          templateKey: WHATSAPP_TEMPLATE_KEYS.BOOKING_CONFIRMATION,
          idempotencyKey: `wa:booking_confirmed:${booking.id}`,
          guestId: booking.guestId,
          bookingId: booking.id,
          rawRecipientPhone: booking.guest.mobile,
          defaultCountryCode: booking.guest.defaultCountryCode,
          whatsappOptIn: booking.guest.whatsappOptIn,
          whatsappOptOut: booking.guest.whatsappOptOut,
          promotionalOptIn: booking.guest.promotionalOptIn,
          contextValues: {
            guestName: booking.guest.fullName,
            bookingNumber: booking.bookingNumber,
            roomNumber: roomNumbers,
            bookingType: booking.bookingType,
            checkInAt: checkInFmt,
            expectedCheckOutAt: checkOutFmt,
            propertyName,
          },
        });

        await sendTelegramStaffNotification({
          eventType: 'BOOKING_CONFIRMED',
          idempotencyKey: `tg:booking_confirmed:${booking.id}`,
          bookingId: booking.id,
          messageText: [
            `<b>New Confirmed Booking</b>`,
            `<b>Booking:</b> ${escapeHtml(booking.bookingNumber)} (${escapeHtml(booking.bookingType)})`,
            `<b>Guest:</b> ${escapeHtml(booking.guest.fullName)}`,
            `<b>Room(s):</b> ${escapeHtml(roomNumbers)}`,
            `<b>Check-In:</b> ${escapeHtml(checkInFmt)}`,
            `<b>Check-Out:</b> ${escapeHtml(checkOutFmt)}`,
            `<b>Source:</b> ${escapeHtml(booking.source)}`,
          ].join('\n'),
        });

        if (waResult.status === 'FAILED') {
          await notifySystemFailureOnTelegram({
            sourceKey: `wa:${waResult.notificationId}`,
            title: `WhatsApp booking confirmation failed (${booking.bookingNumber})`,
            detail: `${waResult.errorCode}: ${waResult.errorMessage}`,
            bookingId: booking.id,
          });
        }

        await prisma.notificationEvent.update({
          where: { id: event.id },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        break;
      }

      case 'CHECKED_IN': {
        const stay = await prisma.stay.findUnique({
          where: { id: event.aggregateId },
          include: {
            guest: true,
            room: true,
            booking: true,
          },
        });
        if (!stay || stay.status !== 'ACTIVE') {
          await prisma.notificationEvent.update({
            where: { id: event.id },
            data: { status: 'CANCELLED', errorMessage: 'Stay is not active' },
          });
          return;
        }

        const checkInFmt = dayjs(stay.checkInAt).format('DD MMM YYYY HH:mm');
        const checkOutFmt = dayjs(stay.expectedCheckOutAt).format('DD MMM YYYY HH:mm');

        const waResult = await sendWhatsAppTemplateMessage({
          templateKey: WHATSAPP_TEMPLATE_KEYS.CHECKIN_CONFIRMATION,
          idempotencyKey: `wa:checked_in:${stay.id}`,
          guestId: stay.guestId,
          bookingId: stay.bookingId,
          stayId: stay.id,
          rawRecipientPhone: stay.guest.mobile,
          defaultCountryCode: stay.guest.defaultCountryCode,
          whatsappOptIn: stay.guest.whatsappOptIn,
          whatsappOptOut: stay.guest.whatsappOptOut,
          promotionalOptIn: stay.guest.promotionalOptIn,
          contextValues: {
            guestName: stay.guest.fullName,
            bookingNumber: stay.booking.bookingNumber,
            roomNumber: stay.room.roomNumber,
            actualCheckInAt: checkInFmt,
            expectedCheckOutAt: checkOutFmt,
          },
        });

        await sendTelegramStaffNotification({
          eventType: 'CHECKED_IN',
          idempotencyKey: `tg:checked_in:${stay.id}`,
          bookingId: stay.bookingId,
          stayId: stay.id,
          messageText: [
            `<b>Guest Checked In</b>`,
            `<b>Booking:</b> ${escapeHtml(stay.booking.bookingNumber)}`,
            `<b>Room:</b> ${escapeHtml(stay.room.roomNumber)}`,
            `<b>Guest:</b> ${escapeHtml(stay.guest.fullName)}`,
            `<b>Checked In:</b> ${escapeHtml(checkInFmt)}`,
            `<b>Expected Out:</b> ${escapeHtml(checkOutFmt)}`,
          ].join('\n'),
        });

        if (waResult.status === 'FAILED') {
          await notifySystemFailureOnTelegram({
            sourceKey: `wa:${waResult.notificationId}`,
            title: `WhatsApp check-in message failed (${stay.booking.bookingNumber})`,
            detail: `${waResult.errorCode}: ${waResult.errorMessage}`,
            bookingId: stay.bookingId,
            stayId: stay.id,
          });
        }

        await prisma.notificationEvent.update({
          where: { id: event.id },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        break;
      }

      case 'PAYMENT_SUCCESS': {
        const payment = await prisma.payment.findUnique({
          where: { id: event.aggregateId },
          include: {
            booking: {
              include: {
                guest: true,
                payments: { where: { status: 'SUCCESS' } },
                refunds: { where: { status: 'SUCCESS' } },
                invoices: { where: { type: 'TAX_INVOICE' } },
              },
            },
          },
        });

        if (!payment || payment.status !== 'SUCCESS') {
          await prisma.notificationEvent.update({
            where: { id: event.id },
            data: { status: 'CANCELLED', errorMessage: 'Payment is not SUCCESS' },
          });
          return;
        }

        const totalPaid = sumMoney(payment.booking.payments.map((p) => p.amount));
        const totalRefunded = sumMoney(payment.booking.refunds.map((r) => r.amount));
        const totalInvoiced = sumMoney(payment.booking.invoices.map((i) => i.grandTotal));
        const baselineTotal = totalInvoiced.gt(0)
          ? totalInvoiced
          : d(payment.booking.overrideAmount ?? payment.booking.estimatedAmount);
        const remainingBalance = maxZero(baselineTotal.minus(totalPaid).plus(totalRefunded)).toFixed(2);
        const paymentDateFmt = dayjs(payment.paymentDate).format('DD MMM YYYY HH:mm');
        const amountFmt = `INR ${payment.amount.toFixed(2)}`;

        const waResult = await sendWhatsAppTemplateMessage({
          templateKey: WHATSAPP_TEMPLATE_KEYS.PAYMENT_RECEIPT,
          idempotencyKey: `wa:payment_receipt:${payment.id}`,
          guestId: payment.booking.guestId,
          bookingId: payment.bookingId,
          paymentId: payment.id,
          rawRecipientPhone: payment.booking.guest.mobile,
          defaultCountryCode: payment.booking.guest.defaultCountryCode,
          whatsappOptIn: payment.booking.guest.whatsappOptIn,
          whatsappOptOut: payment.booking.guest.whatsappOptOut,
          promotionalOptIn: payment.booking.guest.promotionalOptIn,
          contextValues: {
            guestName: payment.booking.guest.fullName,
            bookingNumber: payment.booking.bookingNumber,
            paymentAmount: amountFmt,
            paymentMethod: payment.paymentMethod,
            paymentReference: payment.referenceNumber || payment.receiptNumber,
            paymentDate: paymentDateFmt,
            remainingBalance: `INR ${remainingBalance}`,
          },
        });

        await sendTelegramStaffNotification({
          eventType: 'PAYMENT_SUCCESS',
          idempotencyKey: `tg:payment_success:${payment.id}`,
          bookingId: payment.bookingId,
          paymentId: payment.id,
          messageText: [
            `<b>Payment Received</b>`,
            `<b>Receipt:</b> ${escapeHtml(payment.receiptNumber)}`,
            `<b>Booking:</b> ${escapeHtml(payment.booking.bookingNumber)}`,
            `<b>Guest:</b> ${escapeHtml(payment.booking.guest.fullName)}`,
            `<b>Amount:</b> ${escapeHtml(amountFmt)} (${escapeHtml(payment.paymentMethod)})`,
            `<b>Remaining Balance:</b> INR ${escapeHtml(remainingBalance)}`,
          ].join('\n'),
        });

        if (waResult.status === 'FAILED') {
          await notifySystemFailureOnTelegram({
            sourceKey: `wa:${waResult.notificationId}`,
            title: `WhatsApp payment receipt failed (${payment.receiptNumber})`,
            detail: `${waResult.errorCode}: ${waResult.errorMessage}`,
            bookingId: payment.bookingId,
            paymentId: payment.id,
          });
        }

        await prisma.notificationEvent.update({
          where: { id: event.id },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        break;
      }

      case 'CHECKOUT_REMINDER': {
        const stay = await prisma.stay.findUnique({
          where: { id: event.aggregateId },
          include: { guest: true, room: true, booking: true },
        });

        if (!stay || stay.status !== 'ACTIVE' || stay.booking.status !== 'CHECKED_IN') {
          await prisma.notificationEvent.update({
            where: { id: event.id },
            data: { status: 'CANCELLED', errorMessage: 'Stay is no longer active' },
          });
          return;
        }

        const expectedFromPayload = payload.expectedCheckOutAt
          ? new Date(String(payload.expectedCheckOutAt)).getTime()
          : null;
        if (expectedFromPayload && stay.expectedCheckOutAt.getTime() !== expectedFromPayload) {
          await prisma.notificationEvent.update({
            where: { id: event.id },
            data: {
              status: 'CANCELLED',
              errorMessage: 'Stay expectedCheckOutAt changed; superseded by newer reminder',
            },
          });
          return;
        }

        if (new Date() >= stay.expectedCheckOutAt) {
          await prisma.notificationEvent.update({
            where: { id: event.id },
            data: {
              status: 'CANCELLED',
              errorMessage: 'Expected checkout time has already passed; outdated reminder skipped',
            },
          });
          return;
        }

        const checkOutFmt = dayjs(stay.expectedCheckOutAt).format('DD MMM YYYY HH:mm');
        const waResult = await sendWhatsAppTemplateMessage({
          templateKey: WHATSAPP_TEMPLATE_KEYS.CHECKOUT_REMINDER,
          idempotencyKey: `wa:checkout_reminder:${stay.id}:${stay.expectedCheckOutAt.getTime()}`,
          guestId: stay.guestId,
          bookingId: stay.bookingId,
          stayId: stay.id,
          rawRecipientPhone: stay.guest.mobile,
          defaultCountryCode: stay.guest.defaultCountryCode,
          whatsappOptIn: stay.guest.whatsappOptIn,
          whatsappOptOut: stay.guest.whatsappOptOut,
          promotionalOptIn: stay.guest.promotionalOptIn,
          scheduledAt: event.scheduledFor,
          contextValues: {
            guestName: stay.guest.fullName,
            bookingNumber: stay.booking.bookingNumber,
            roomNumber: stay.room.roomNumber,
            expectedCheckOutAt: checkOutFmt,
            propertyName,
          },
        });

        if (waResult.status === 'FAILED') {
          await notifySystemFailureOnTelegram({
            sourceKey: `wa:${waResult.notificationId}`,
            title: `WhatsApp checkout reminder failed (${stay.booking.bookingNumber})`,
            detail: `${waResult.errorCode}: ${waResult.errorMessage}`,
            bookingId: stay.bookingId,
            stayId: stay.id,
          });
        }

        await prisma.notificationEvent.update({
          where: { id: event.id },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        break;
      }

      case 'UPCOMING_CHECKOUT_ALERT':
      case 'OVERDUE_CHECKOUT_ALERT': {
        const stay = await prisma.stay.findUnique({
          where: { id: event.aggregateId },
          include: { guest: true, room: true, booking: true },
        });

        if (!stay || stay.status !== 'ACTIVE' || stay.booking.status !== 'CHECKED_IN') {
          await prisma.notificationEvent.update({
            where: { id: event.id },
            data: { status: 'CANCELLED', errorMessage: 'Stay is no longer active' },
          });
          return;
        }

        const expectedFromPayload = payload.expectedCheckOutAt
          ? new Date(String(payload.expectedCheckOutAt)).getTime()
          : null;
        if (expectedFromPayload && stay.expectedCheckOutAt.getTime() !== expectedFromPayload) {
          await prisma.notificationEvent.update({
            where: { id: event.id },
            data: { status: 'CANCELLED', errorMessage: 'Stay checkout time changed' },
          });
          return;
        }

        const isOverdue = event.eventType === 'OVERDUE_CHECKOUT_ALERT';
        const checkOutFmt = dayjs(stay.expectedCheckOutAt).format('DD MMM YYYY HH:mm');

        await sendTelegramStaffNotification({
          eventType: event.eventType,
          idempotencyKey: `tg:${event.eventType.toLowerCase()}:${stay.id}:${stay.expectedCheckOutAt.getTime()}`,
          bookingId: stay.bookingId,
          stayId: stay.id,
          messageText: [
            isOverdue ? `<b>OVERDUE CHECKOUT ALERT</b>` : `<b>Upcoming Checkout Alert</b>`,
            `<b>Room:</b> ${escapeHtml(stay.room.roomNumber)}`,
            `<b>Booking:</b> ${escapeHtml(stay.booking.bookingNumber)}`,
            `<b>Guest:</b> ${escapeHtml(stay.guest.fullName)}`,
            `<b>Expected Out:</b> ${escapeHtml(checkOutFmt)}`,
          ].join('\n'),
        });

        await prisma.notificationEvent.update({
          where: { id: event.id },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        break;
      }

      case 'CHECKED_OUT': {
        const stay = await prisma.stay.findUnique({
          where: { id: event.aggregateId },
          include: {
            guest: true,
            room: true,
            booking: true,
            invoices: { where: { type: 'TAX_INVOICE' }, orderBy: { issueDate: 'desc' }, take: 1 },
          },
        });
        if (!stay || stay.status !== 'CHECKED_OUT') {
          await prisma.notificationEvent.update({
            where: { id: event.id },
            data: { status: 'CANCELLED', errorMessage: 'Stay is not checked out' },
          });
          return;
        }

        const actualOutFmt = dayjs(stay.actualCheckOutAt || new Date()).format('DD MMM YYYY HH:mm');
        const inv = stay.invoices[0];

        const waResult = await sendWhatsAppTemplateMessage({
          templateKey: WHATSAPP_TEMPLATE_KEYS.CHECKOUT_THANKYOU,
          idempotencyKey: `wa:checked_out:${stay.id}`,
          guestId: stay.guestId,
          bookingId: stay.bookingId,
          stayId: stay.id,
          rawRecipientPhone: stay.guest.mobile,
          defaultCountryCode: stay.guest.defaultCountryCode,
          whatsappOptIn: stay.guest.whatsappOptIn,
          whatsappOptOut: stay.guest.whatsappOptOut,
          promotionalOptIn: stay.guest.promotionalOptIn,
          contextValues: {
            guestName: stay.guest.fullName,
            roomNumber: stay.room.roomNumber,
            bookingNumber: stay.booking.bookingNumber,
            actualCheckOutAt: actualOutFmt,
            propertyName,
          },
        });

        await sendTelegramStaffNotification({
          eventType: 'CHECKED_OUT',
          idempotencyKey: `tg:checked_out:${stay.id}`,
          bookingId: stay.bookingId,
          stayId: stay.id,
          messageText: [
            `<b>Guest Checked Out</b>`,
            `<b>Room:</b> ${escapeHtml(stay.room.roomNumber)}`,
            `<b>Booking:</b> ${escapeHtml(stay.booking.bookingNumber)}`,
            `<b>Guest:</b> ${escapeHtml(stay.guest.fullName)}`,
            `<b>Checked Out:</b> ${escapeHtml(actualOutFmt)}`,
            ...(inv
              ? [`<b>Invoice:</b> ${escapeHtml(inv.invoiceNumber)} (INR ${inv.grandTotal.toFixed(2)})`]
              : []),
          ].join('\n'),
        });

        if (waResult.status === 'FAILED') {
          await notifySystemFailureOnTelegram({
            sourceKey: `wa:${waResult.notificationId}`,
            title: `WhatsApp checkout thank-you failed (${stay.booking.bookingNumber})`,
            detail: `${waResult.errorCode}: ${waResult.errorMessage}`,
            bookingId: stay.bookingId,
            stayId: stay.id,
          });
        }

        await prisma.notificationEvent.update({
          where: { id: event.id },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        break;
      }

      default: {
        await prisma.notificationEvent.update({
          where: { id: event.id },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Outbox processing error';
    await prisma.notificationEvent.update({
      where: { id: event.id },
      data: {
        status: 'FAILED',
        retryCount: { increment: 1 },
        errorMessage: errMsg.slice(0, 500),
      },
    });
    logger.error({ err, outboxEventId: event.id }, 'Error processing notification outbox event');
    throw err;
  }
}
