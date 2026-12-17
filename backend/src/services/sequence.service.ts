import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';

export async function generateSequenceNumber(
  prefix: string,
  table: 'booking' | 'invoice' | 'payment' | 'refund',
  tx?: Prisma.TransactionClient,
): Promise<string> {
  const client = tx ?? prisma;
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const datePart = `${y}${m}${d}`;
  const fullPrefix = `${prefix}-${datePart}-`;

  let lastNumber: string | null = null;
  if (table === 'booking') {
    const rec = await client.booking.findFirst({
      where: { bookingNumber: { startsWith: fullPrefix } },
      orderBy: { bookingNumber: 'desc' },
      select: { bookingNumber: true },
    });
    lastNumber = rec?.bookingNumber ?? null;
  } else if (table === 'invoice') {
    const rec = await client.invoice.findFirst({
      where: { invoiceNumber: { startsWith: fullPrefix } },
      orderBy: { invoiceNumber: 'desc' },
      select: { invoiceNumber: true },
    });
    lastNumber = rec?.invoiceNumber ?? null;
  } else if (table === 'payment') {
    const rec = await client.payment.findFirst({
      where: { receiptNumber: { startsWith: fullPrefix } },
      orderBy: { receiptNumber: 'desc' },
      select: { receiptNumber: true },
    });
    lastNumber = rec?.receiptNumber ?? null;
  } else if (table === 'refund') {
    const rec = await client.refund.findFirst({
      where: { refundNumber: { startsWith: fullPrefix } },
      orderBy: { refundNumber: 'desc' },
      select: { refundNumber: true },
    });
    lastNumber = rec?.refundNumber ?? null;
  }

  let seq = 1;
  if (lastNumber) {
    const parts = lastNumber.split('-');
    const tail = Number.parseInt(parts[parts.length - 1] || '0', 10);
    if (!Number.isNaN(tail)) {
      seq = tail + 1;
    }
  }

  // Append random 2-char suffix only if seq >= 9999; otherwise zero-padded 4 digits
  return `${fullPrefix}${String(seq).padStart(4, '0')}`;
}

