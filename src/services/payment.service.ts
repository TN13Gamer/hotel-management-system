import crypto from 'node:crypto';
import { getDb, runInTransaction } from '../db/database.js';
import { Payment, PaymentMethod, PaymentStatus } from '../domain/types.js';
import { DomainError } from '../domain/booking.state-machine.js';
import { getBookingByIdOrCode } from './booking.service.js';
import { env } from '../config/env.js';

interface PaymentJoinedRow {
  id: string;
  booking_id: string;
  booking_code: string;
  amount: number;
  method: PaymentMethod;
  type: 'Payment' | 'Refund';
  reference_no: string | null;
  notes: string | null;
  recorded_by: string;
  created_at: string;
}

function mapPayment(row: PaymentJoinedRow): Payment {
  return {
    id: row.id,
    bookingId: row.booking_id,
    bookingCode: row.booking_code,
    amount: row.amount,
    method: row.method,
    type: row.type,
    referenceNo: row.reference_no,
    notes: row.notes,
    recordedBy: row.recorded_by,
    createdAt: row.created_at,
  };
}

export function listPayments(bookingId?: string): Payment[] {
  const db = getDb();
  const where = bookingId ? 'WHERE p.booking_id = ?' : '';
  const rows = db
    .prepare(`
      SELECT p.*, b.booking_code
      FROM payments p
      JOIN bookings b ON b.id = p.booking_id
      ${where}
      ORDER BY p.created_at DESC
    `)
    .all(...(bookingId ? [bookingId] : [])) as unknown as PaymentJoinedRow[];
  return rows.map(mapPayment);
}

export function recordPayment(input: {
  bookingId: string;
  amount: number;
  method: PaymentMethod;
  type?: 'Payment' | 'Refund';
  referenceNo?: string | null;
  notes?: string | null;
  recordedBy: string;
}) {
  if (input.amount <= 0) {
    throw new DomainError(400, 'INVALID_AMOUNT', 'Payment amount must be greater than zero');
  }
  const db = getDb();
  const txType = input.type ?? 'Payment';

  return runInTransaction(db, () => {
    const booking = getBookingByIdOrCode(input.bookingId);
    if (booking.status === 'Cancelled' && txType === 'Payment') {
      throw new DomainError(400, 'BOOKING_CANCELLED', 'Cannot accept payment on a cancelled booking');
    }
    if (txType === 'Refund' && input.amount > booking.paidAmount) {
      throw new DomainError(400, 'REFUND_EXCEEDS_PAID', `Refund (${input.amount}) exceeds paid amount (${booking.paidAmount})`);
    }

    const now = new Date().toISOString();
    const paymentId = `pay_${crypto.randomBytes(5).toString('hex')}`;
    db.prepare(`
      INSERT INTO payments (id, booking_id, amount, method, type, reference_no, notes, recorded_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      paymentId,
      booking.id,
      input.amount,
      input.method,
      txType,
      input.referenceNo ?? null,
      input.notes ?? null,
      input.recordedBy,
      now,
    );

    const ledger = db
      .prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN type = 'Payment' THEN amount ELSE 0 END), 0) as total_paid,
          COALESCE(SUM(CASE WHEN type = 'Refund' THEN amount ELSE 0 END), 0) as total_refunded
        FROM payments
        WHERE booking_id = ?
      `)
      .get(booking.id) as { total_paid: number; total_refunded: number };

    const netPaid = Math.max(0, Math.round((ledger.total_paid - ledger.total_refunded) * 100) / 100);
    const balanceAmount = Math.max(0, Math.round((booking.totalAmount - netPaid) * 100) / 100);

    let paymentStatus: PaymentStatus = 'Unpaid';
    if (ledger.total_refunded > 0 && netPaid === 0) paymentStatus = 'Refunded';
    else if (netPaid >= booking.totalAmount && booking.totalAmount > 0) paymentStatus = 'Fully Paid';
    else if (netPaid > 0) paymentStatus = 'Partially Paid';

    // Auto-confirm pending booking when a payment is received
    const nextStatus = booking.status === 'Pending' && netPaid > 0 ? 'Confirmed' : booking.status;

    db.prepare(`
      UPDATE bookings
      SET paid_amount = ?, balance_amount = ?, payment_status = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(netPaid, balanceAmount, paymentStatus, nextStatus, now, booking.id);

    const updatedBooking = getBookingByIdOrCode(booking.id);
    const payment = listPayments(booking.id).find((p) => p.id === paymentId)!;
    return { payment, booking: updatedBooking };
  });
}

export function generateInvoiceData(bookingIdOrCode: string) {
  const booking = getBookingByIdOrCode(bookingIdOrCode);
  const payments = listPayments(booking.id);
  const cgst = Math.round((booking.taxAmount / 2) * 100) / 100;
  const sgst = Math.round((booking.taxAmount - cgst) * 100) / 100;

  return {
    invoiceNumber: `INV-${booking.bookingCode}`,
    issuedAt: new Date().toISOString(),
    hotel: env.hotel,
    booking,
    taxBreakdown: {
      taxableValue: booking.roomSubtotal,
      gstPercent: Math.round(booking.taxRate * 100),
      cgstPercent: Math.round((booking.taxRate * 100) / 2),
      sgstPercent: Math.round((booking.taxRate * 100) / 2),
      cgstAmount: cgst,
      sgstAmount: sgst,
      totalTax: booking.taxAmount,
      grandTotal: booking.totalAmount,
    },
    payments,
  };
}
