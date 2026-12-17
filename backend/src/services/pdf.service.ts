import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import dayjs from 'dayjs';
import { d, DecimalInput, moneyNum, sumMoney } from '../utils/decimal';

function formatPdfMoney(amount: DecimalInput, currencyCode = 'INR'): string {
  const num = moneyNum(amount);
  const formatted = num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currencyCode === 'INR' ? 'Rs.' : currencyCode} ${formatted}`;
}

export interface InvoicePdfData {
  property: {
    name: string;
    legalName?: string | null;
    address: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    phone: string;
    email: string;
    logoUrl?: string | null;
  };
  settings: {
    currencyCode: string;
    invoiceFooterNote?: string | null;
    invoiceTerms?: string | null;
    authorizedSignatoryLabel: string;
  };
  invoice: {
    invoiceNumber: string;
    type: string;
    status: string;
    issueDate: Date;
    billableUnits: string;
    billableUnitLabel: string;
    roomCharges: string;
    extraCharges: string;
    discountAmount: string;
    taxableAmount: string;
    cgstAmount: string;
    sgstAmount: string;
    taxAmount: string;
    grandTotal: string;
    isGstInvoice: boolean;
    gstinSnapshot?: string | null;
    notes?: string | null;
    parentInvoiceNumber?: string | null;
  };
  booking: {
    bookingNumber: string;
    bookingType: string;
    roomNumbers: string;
  };
  stay?: {
    checkInAt: Date;
    actualCheckOutAt: Date | null;
  } | null;
  guest: {
    fullName: string;
    mobile: string;
    email?: string | null;
    address?: string | null;
  };
  items: Array<{
    description: string;
    sacCode?: string | null;
    quantity: string;
    unitPrice: string;
    lineSubtotal: string;
    taxPercentage: string;
    taxAmount: string;
    totalAmount: string;
  }>;
  payments: Array<{
    receiptNumber: string;
    paymentType: string;
    paymentMethod: string;
    amount: string;
    paymentDate: Date;
    referenceNumber?: string | null;
  }>;
  refunds: Array<{
    refundNumber: string;
    amount: string;
    refundMethod: string;
    refundDate: Date;
  }>;
}

export async function generateInvoicePdfBuffer(data: InvoicePdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const currency = data.settings.currencyCode || 'INR';
    const navy = '#1e3a5f';
    const dark = '#212529';
    const muted = '#5c6670';
    const border = '#dee2e6';

    // Header
    let y = 40;
    if (data.property.logoUrl) {
      const localLogoPath = path.resolve(process.cwd(), data.property.logoUrl.replace(/^\//, ''));
      if (fs.existsSync(localLogoPath)) {
        try {
          doc.image(localLogoPath, 40, y, { fit: [64, 64] });
        } catch {
          // Skip logo if unreadable
        }
      }
    }

    const headerLeft = data.property.logoUrl ? 115 : 40;
    doc.font('Helvetica-Bold').fontSize(16).fillColor(navy).text(data.property.name, headerLeft, y);
    y += 20;
    if (data.property.legalName) {
      doc.font('Helvetica').fontSize(9).fillColor(muted).text(data.property.legalName, headerLeft, y);
      y += 12;
    }
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(dark)
      .text(
        `${data.property.address}, ${data.property.city}, ${data.property.state} - ${data.property.postalCode}`,
        headerLeft,
        y,
        { width: 290 },
      );
    y = doc.y + 2;
    doc.text(`Phone: ${data.property.phone} | Email: ${data.property.email}`, headerLeft, y);
    y += 12;
    if (data.invoice.isGstInvoice && data.invoice.gstinSnapshot) {
      doc.font('Helvetica-Bold').text(`GSTIN: ${data.invoice.gstinSnapshot}`, headerLeft, y);
      y += 12;
    }

    // Invoice Title Box (Right)
    const titleLabel =
      data.invoice.type === 'CREDIT_NOTE'
        ? 'CREDIT NOTE'
        : data.invoice.isGstInvoice
          ? 'TAX INVOICE'
          : 'INVOICE';

    doc.font('Helvetica-Bold').fontSize(15).fillColor(navy).text(titleLabel, 360, 40, {
      align: 'right',
      width: 195,
    });
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(dark)
      .text(`Invoice No: ${data.invoice.invoiceNumber}`, 360, 62, { align: 'right', width: 195 })
      .text(`Date: ${dayjs(data.invoice.issueDate).format('DD MMM YYYY HH:mm')}`, 360, 75, {
        align: 'right',
        width: 195,
      })
      .text(`Booking No: ${data.booking.bookingNumber}`, 360, 88, { align: 'right', width: 195 })
      .text(`Status: ${data.invoice.status}`, 360, 101, { align: 'right', width: 195 });

    if (data.invoice.parentInvoiceNumber) {
      doc.text(`Ref Invoice: ${data.invoice.parentInvoiceNumber}`, 360, 114, {
        align: 'right',
        width: 195,
      });
    }

    y = Math.max(y, 132) + 8;
    doc.moveTo(40, y).lineTo(555, y).strokeColor(navy).lineWidth(1.2).stroke();
    y += 12;

    // Guest & Stay Metadata Columns
    const metaStartY = y;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(navy).text('BILLED TO', 40, y);
    y += 14;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(dark).text(data.guest.fullName, 40, y);
    y += 13;
    doc.font('Helvetica').fontSize(9).fillColor(dark).text(`Mobile: ${data.guest.mobile}`, 40, y);
    y += 12;
    if (data.guest.email) {
      doc.text(`Email: ${data.guest.email}`, 40, y);
      y += 12;
    }
    if (data.guest.address) {
      doc.text(`Address: ${data.guest.address}`, 40, y, { width: 240 });
      y = doc.y + 2;
    }

    let ry = metaStartY;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(navy).text('STAY DETAILS', 310, ry);
    ry += 14;
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(dark)
      .text(`Room(s): ${data.booking.roomNumbers || '-'}`, 310, ry);
    ry += 12;
    doc.text(`Booking Type: ${data.booking.bookingType}`, 310, ry);
    ry += 12;
    if (data.stay) {
      doc.text(`Check-In: ${dayjs(data.stay.checkInAt).format('DD MMM YYYY HH:mm')}`, 310, ry);
      ry += 12;
      doc.text(
        `Check-Out: ${data.stay.actualCheckOutAt ? dayjs(data.stay.actualCheckOutAt).format('DD MMM YYYY HH:mm') : '-'}`,
        310,
        ry,
      );
      ry += 12;
    }
    doc.text(
      `Billable Duration: ${data.invoice.billableUnits} ${data.invoice.billableUnitLabel}`,
      310,
      ry,
    );
    ry += 12;

    y = Math.max(y, ry) + 14;

    // Items Table Header
    doc.rect(40, y, 515, 22).fill('#f1f4f8');
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(navy);
    doc.text('#', 46, y + 6, { width: 20 });
    doc.text('Description', 66, y + 6, { width: 175 });
    doc.text('SAC', 245, y + 6, { width: 42 });
    doc.text('Qty', 288, y + 6, { width: 40, align: 'right' });
    doc.text('Rate', 332, y + 6, { width: 65, align: 'right' });
    doc.text('Tax', 402, y + 6, { width: 65, align: 'right' });
    doc.text('Total', 472, y + 6, { width: 78, align: 'right' });
    y += 24;

    doc.font('Helvetica').fontSize(8.5).fillColor(dark);
    data.items.forEach((item, idx) => {
      if (y > 700) {
        doc.addPage();
        y = 40;
      }
      const rowStart = y;
      doc.text(String(idx + 1), 46, rowStart, { width: 20 });
      doc.text(item.description, 66, rowStart, { width: 175 });
      const descBottom = doc.y;
      doc.text(item.sacCode || '-', 245, rowStart, { width: 42 });
      doc.text(d(item.quantity).toFixed(2), 288, rowStart, { width: 40, align: 'right' });
      doc.text(formatPdfMoney(item.unitPrice, currency), 332, rowStart, { width: 65, align: 'right' });
      doc.text(
        `${formatPdfMoney(item.taxAmount, currency)} (${d(item.taxPercentage).toFixed(0)}%)`,
        402,
        rowStart,
        { width: 65, align: 'right' },
      );
      doc.text(formatPdfMoney(item.totalAmount, currency), 472, rowStart, {
        width: 78,
        align: 'right',
      });

      y = Math.max(descBottom, rowStart + 14) + 6;
      doc.moveTo(40, y).lineTo(555, y).strokeColor(border).lineWidth(0.5).stroke();
      y += 6;
    });

    y += 6;
    if (y > 620) {
      doc.addPage();
      y = 40;
    }

    // Totals Breakdown (Right side)
    const totalsX = 330;
    const valX = 450;
    const drawSummaryRow = (label: string, val: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(dark);
      doc.text(label, totalsX, y, { width: 115 });
      doc.text(val, valX, y, { width: 105, align: 'right' });
      y += 15;
    };

    drawSummaryRow('Room Charges:', formatPdfMoney(data.invoice.roomCharges, currency));
    if (d(data.invoice.extraCharges).gt(0)) {
      drawSummaryRow('Additional Services:', formatPdfMoney(data.invoice.extraCharges, currency));
    }
    if (d(data.invoice.discountAmount).gt(0)) {
      drawSummaryRow('Discount:', `- ${formatPdfMoney(data.invoice.discountAmount, currency)}`);
    }
    drawSummaryRow('Taxable Value:', formatPdfMoney(data.invoice.taxableAmount, currency));

    if (data.invoice.isGstInvoice && d(data.invoice.taxAmount).gt(0)) {
      drawSummaryRow('CGST:', formatPdfMoney(data.invoice.cgstAmount, currency));
      drawSummaryRow('SGST:', formatPdfMoney(data.invoice.sgstAmount, currency));
    }

    doc.moveTo(totalsX, y).lineTo(555, y).strokeColor(navy).lineWidth(1).stroke();
    y += 6;
    drawSummaryRow('Grand Total:', formatPdfMoney(data.invoice.grandTotal, currency), true);

    const advancePaid = sumMoney(
      data.payments.filter((p) => p.paymentType === 'ADVANCE').map((p) => p.amount),
    );
    const otherPaid = sumMoney(
      data.payments.filter((p) => p.paymentType !== 'ADVANCE').map((p) => p.amount),
    );
    const totalPaid = advancePaid.plus(otherPaid);
    const totalRefunded = sumMoney(data.refunds.map((r) => r.amount));
    const balance = d(data.invoice.grandTotal).minus(totalPaid).plus(totalRefunded);

    if (advancePaid.gt(0)) {
      drawSummaryRow('Advance Paid:', formatPdfMoney(advancePaid, currency));
    }
    if (otherPaid.gt(0)) {
      drawSummaryRow('Additional Payments:', formatPdfMoney(otherPaid, currency));
    }
    if (totalRefunded.gt(0)) {
      drawSummaryRow('Refund Adjustments:', formatPdfMoney(totalRefunded, currency));
    }
    drawSummaryRow('Balance Due:', formatPdfMoney(balance.lt(0) ? 0 : balance, currency), true);

    // Payments List on left
    if (data.payments.length > 0) {
      let py = y - 105;
      if (py < 40) py = y + 10;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(navy).text('PAYMENT HISTORY', 40, py);
      py += 14;
      doc.font('Helvetica').fontSize(8.5).fillColor(dark);
      data.payments.slice(0, 6).forEach((p) => {
        doc.text(
          `${dayjs(p.paymentDate).format('DD/MM/YY')} | ${p.paymentMethod} (${p.paymentType}) | ${formatPdfMoney(p.amount, currency)}`,
          40,
          py,
          { width: 270 },
        );
        py += 12;
      });
    }

    // Footer & Signature
    y = Math.max(y + 24, 685);
    if (y > 760) {
      doc.addPage();
      y = 660;
    }

    if (data.settings.invoiceTerms) {
      doc.font('Helvetica').fontSize(8).fillColor(muted).text(`Terms: ${data.settings.invoiceTerms}`, 40, y, {
        width: 340,
      });
    }
    if (data.settings.invoiceFooterNote) {
      doc
        .font('Helvetica-Oblique')
        .fontSize(8.5)
        .fillColor(dark)
        .text(data.settings.invoiceFooterNote, 40, doc.y + 6, { width: 340 });
    }

    doc.moveTo(400, y + 32).lineTo(555, y + 32).strokeColor(dark).lineWidth(0.7).stroke();
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(dark)
      .text(data.settings.authorizedSignatoryLabel || 'Authorized Signatory', 400, y + 36, {
        width: 155,
        align: 'center',
      });

    doc.end();
  });
}

export async function generateReceiptPdfBuffer(params: {
  property: InvoicePdfData['property'];
  currencyCode: string;
  receiptNumber: string;
  bookingNumber: string;
  guestName: string;
  guestMobile: string;
  paymentType: string;
  paymentMethod: string;
  amount: string;
  paymentDate: Date;
  referenceNumber?: string | null;
  notes?: string | null;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A5', margin: 32 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const navy = '#1e3a5f';
    const dark = '#212529';

    doc.font('Helvetica-Bold').fontSize(14).fillColor(navy).text(params.property.name, 32, 32);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(dark)
      .text(`${params.property.address}, ${params.property.city}`)
      .text(`Phone: ${params.property.phone} | Email: ${params.property.email}`);

    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(12).fillColor(navy).text('PAYMENT RECEIPT');
    doc.moveTo(32, doc.y + 3).lineTo(388, doc.y + 3).strokeColor(navy).lineWidth(1).stroke();
    doc.moveDown(0.8);

    const row = (label: string, val: string) => {
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(dark).text(label, 32, y, { width: 130 });
      doc.font('Helvetica').fontSize(9).fillColor(dark).text(val, 165, y, { width: 220 });
      doc.moveDown(0.45);
    };

    row('Receipt Number:', params.receiptNumber);
    row('Payment Date:', dayjs(params.paymentDate).format('DD MMM YYYY HH:mm'));
    row('Booking Number:', params.bookingNumber);
    row('Guest Name:', params.guestName);
    row('Guest Mobile:', params.guestMobile);
    row('Payment Type:', params.paymentType);
    row('Payment Method:', params.paymentMethod);
    if (params.referenceNumber) row('Reference No:', params.referenceNumber);
    row('Amount Received:', formatPdfMoney(params.amount, params.currencyCode));
    if (params.notes) row('Notes:', params.notes);

    doc.moveDown(2);
    doc.font('Helvetica').fontSize(8.5).text('Thank you for your payment.', 32);
    doc.end();
  });
}

export async function generateReportPdfBuffer(params: {
  propertyName: string;
  title: string;
  subtitle: string;
  columns: Array<{ header: string; key: string; width: number }>;
  rows: Array<Record<string, string | number>>;
  summaryLines?: Array<{ label: string; value: string }>;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 32 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const navy = '#1e3a5f';
    const dark = '#212529';

    doc.font('Helvetica-Bold').fontSize(14).fillColor(navy).text(params.propertyName);
    doc.font('Helvetica-Bold').fontSize(12).fillColor(dark).text(params.title);
    doc.font('Helvetica').fontSize(9).fillColor('#5c6670').text(params.subtitle);
    doc.moveDown(0.7);

    if (params.summaryLines && params.summaryLines.length > 0) {
      params.summaryLines.forEach((s) => {
        doc.font('Helvetica-Bold').fontSize(9).fillColor(dark).text(`${s.label}: `, { continued: true });
        doc.font('Helvetica').text(s.value);
      });
      doc.moveDown(0.7);
    }

    const startX = 32;
    let y = doc.y;

    const drawHeader = () => {
      doc.rect(startX, y, 775, 20).fill('#f1f4f8');
      let x = startX + 4;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(navy);
      for (const col of params.columns) {
        doc.text(col.header, x, y + 6, { width: col.width - 6, ellipsis: true });
        x += col.width;
      }
      y += 22;
    };

    drawHeader();

    doc.font('Helvetica').fontSize(8).fillColor(dark);
    for (const r of params.rows) {
      if (y > 535) {
        doc.addPage();
        y = 32;
        drawHeader();
        doc.font('Helvetica').fontSize(8).fillColor(dark);
      }
      let x = startX + 4;
      for (const col of params.columns) {
        const val = r[col.key] !== undefined && r[col.key] !== null ? String(r[col.key]) : '';
        doc.text(val, x, y, { width: col.width - 6, ellipsis: true });
        x += col.width;
      }
      y += 16;
      doc.moveTo(startX, y - 2).lineTo(807, y - 2).strokeColor('#dee2e6').lineWidth(0.4).stroke();
    }

    doc.end();
  });
}
