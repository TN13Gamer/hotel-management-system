import crypto from 'node:crypto';
import { getDb, runInTransaction } from '../db/database.js';
import {
  Booking,
  BookingSource,
  BookingStatus,
  PaymentMethod,
  PaymentStatus,
  RoomCategory,
} from '../domain/types.js';
import { DomainError, validateBookingTransition } from '../domain/booking.state-machine.js';
import { upsertGuestByPhone } from './guest.service.js';

interface BookingJoinedRow {
  id: string;
  booking_code: string;
  guest_id: string;
  guest_name: string;
  guest_phone: string;
  guest_email: string | null;
  room_id: string;
  room_number: string;
  room_category: RoomCategory;
  check_in_date: string;
  check_out_date: string;
  nights: number;
  guests_count: number;
  source: BookingSource;
  status: BookingStatus;
  payment_status: PaymentStatus;
  room_subtotal: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  paid_amount: number;
  balance_amount: number;
  wifi_code: string | null;
  special_requests: string | null;
  created_at: string;
  updated_at: string;
}

function mapBooking(row: BookingJoinedRow): Booking {
  return {
    id: row.id,
    bookingCode: row.booking_code,
    guestId: row.guest_id,
    guestName: row.guest_name,
    guestPhone: row.guest_phone,
    guestEmail: row.guest_email,
    roomId: row.room_id,
    roomNumber: row.room_number,
    roomCategory: row.room_category,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    nights: row.nights,
    guestsCount: row.guests_count,
    source: row.source,
    status: row.status,
    paymentStatus: row.payment_status,
    roomSubtotal: row.room_subtotal,
    taxRate: row.tax_rate,
    taxAmount: row.tax_amount,
    totalAmount: row.total_amount,
    paidAmount: row.paid_amount,
    balanceAmount: row.balance_amount,
    wifiCode: row.wifi_code,
    specialRequests: row.special_requests,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const BASE_BOOKING_SELECT = `
  SELECT b.*,
         g.full_name as guest_name, g.phone as guest_phone, g.email as guest_email,
         r.room_number as room_number, r.category as room_category
  FROM bookings b
  JOIN guests g ON g.id = b.guest_id
  JOIN rooms r ON r.id = b.room_id
`;

export function computeNights(checkInDate: string, checkOutDate: string): number {
  const start = Date.parse(`${checkInDate}T00:00:00Z`);
  const end = Date.parse(`${checkOutDate}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    throw new DomainError(400, 'INVALID_DATES', 'Check-out date must be strictly after check-in date');
  }
  return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

export function computeTaxRate(nightlyRate: number): number {
  // Standard Indian GST hotel slab: 12% up to INR 7,500/night, 18% above INR 7,500/night
  return nightlyRate > 7500 ? 0.18 : 0.12;
}

export function listBookings(filters?: { status?: string; search?: string; phone?: string }): Booking[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: string[] = [];

  if (filters?.status) {
    clauses.push('b.status = ?');
    params.push(filters.status);
  }
  if (filters?.phone) {
    clauses.push('g.phone = ?');
    params.push(filters.phone.trim());
  }
  if (filters?.search) {
    const q = `%${filters.search.trim()}%`;
    clauses.push('(b.booking_code LIKE ? OR g.full_name LIKE ? OR g.phone LIKE ? OR r.room_number LIKE ?)');
    params.push(q, q, q, q);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`${BASE_BOOKING_SELECT} ${where} ORDER BY b.created_at DESC`)
    .all(...params) as unknown as BookingJoinedRow[];
  return rows.map(mapBooking);
}

export function getBookingByIdOrCode(idOrCode: string): Booking {
  const db = getDb();
  const row = db
    .prepare(`${BASE_BOOKING_SELECT} WHERE b.id = ? OR UPPER(b.booking_code) = UPPER(?)`)
    .get(idOrCode, idOrCode) as unknown as BookingJoinedRow | undefined;
  if (!row) {
    throw new DomainError(404, 'BOOKING_NOT_FOUND', `Booking '${idOrCode}' not found`);
  }
  return mapBooking(row);
}

export interface CreateBookingInput {
  guestName: string;
  guestPhone: string;
  guestEmail?: string | null;
  idProofType?: string | null;
  idProofNumber?: string | null;
  roomId: string;
  checkInDate: string;
  checkOutDate: string;
  guestsCount: number;
  source?: BookingSource;
  initialStatus?: 'Pending' | 'Confirmed';
  advanceAmount?: number;
  paymentMethod?: PaymentMethod;
  paymentReference?: string | null;
  specialRequests?: string | null;
  createdBy?: string;
}

export function createBooking(input: CreateBookingInput): Booking {
  const db = getDb();
  const nights = computeNights(input.checkInDate, input.checkOutDate);

  const bookingId = runInTransaction(db, () => {
    const room = db
      .prepare('SELECT id, room_number, base_rate, max_occupancy, status FROM rooms WHERE id = ? OR room_number = ?')
      .get(input.roomId, input.roomId) as
      | { id: string; room_number: string; base_rate: number; max_occupancy: number; status: string }
      | undefined;

    if (!room) {
      throw new DomainError(404, 'ROOM_NOT_FOUND', `Room '${input.roomId}' not found`);
    }
    if (room.status === 'Maintenance') {
      throw new DomainError(409, 'ROOM_UNDER_MAINTENANCE', `Room ${room.room_number} is currently under maintenance`);
    }
    if (input.guestsCount > room.max_occupancy) {
      throw new DomainError(
        400,
        'MAX_OCCUPANCY_EXCEEDED',
        `Room ${room.room_number} supports up to ${room.max_occupancy} guests`,
      );
    }

    const conflict = db
      .prepare(`
        SELECT booking_code FROM bookings
        WHERE room_id = ?
          AND status IN ('Pending', 'Confirmed', 'Checked In')
          AND check_in_date < ?
          AND check_out_date > ?
        LIMIT 1
      `)
      .get(room.id, input.checkOutDate, input.checkInDate) as { booking_code: string } | undefined;

    if (conflict) {
      throw new DomainError(
        409,
        'ROOM_DATE_CONFLICT',
        `Room ${room.room_number} is already reserved (${conflict.booking_code}) for the selected dates`,
      );
    }

    const guest = upsertGuestByPhone({
      fullName: input.guestName,
      phone: input.guestPhone,
      email: input.guestEmail,
      idProofType: input.idProofType,
      idProofNumber: input.idProofNumber,
    });

    const roomSubtotal = Math.round(room.base_rate * nights * 100) / 100;
    const taxRate = computeTaxRate(room.base_rate);
    const taxAmount = Math.round(roomSubtotal * taxRate * 100) / 100;
    const totalAmount = Math.round((roomSubtotal + taxAmount) * 100) / 100;
    const paidAmount = Math.min(Math.max(input.advanceAmount ?? 0, 0), totalAmount);
    const balanceAmount = Math.round((totalAmount - paidAmount) * 100) / 100;

    let paymentStatus: PaymentStatus = 'Unpaid';
    if (paidAmount >= totalAmount && totalAmount > 0) paymentStatus = 'Fully Paid';
    else if (paidAmount > 0) paymentStatus = 'Partially Paid';

    const id = `bkg_${crypto.randomBytes(5).toString('hex')}`;
    const bookingCode = `AUR-${Math.floor(1000 + crypto.randomInt(9000))}`;
    const now = new Date().toISOString();
    const initialStatus: BookingStatus = input.initialStatus ?? (paidAmount > 0 ? 'Confirmed' : 'Pending');

    db.prepare(`
      INSERT INTO bookings (
        id, booking_code, guest_id, room_id, check_in_date, check_out_date, nights, guests_count,
        source, status, payment_status, room_subtotal, tax_rate, tax_amount, total_amount, paid_amount, balance_amount,
        wifi_code, special_requests, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      bookingCode,
      guest.id,
      room.id,
      input.checkInDate,
      input.checkOutDate,
      nights,
      input.guestsCount,
      input.source ?? 'Direct Website',
      initialStatus,
      paymentStatus,
      roomSubtotal,
      taxRate,
      taxAmount,
      totalAmount,
      paidAmount,
      balanceAmount,
      null,
      input.specialRequests ?? null,
      now,
      now,
    );

    if (paidAmount > 0) {
      db.prepare(`
        INSERT INTO payments (id, booking_id, amount, method, type, reference_no, notes, recorded_by, created_at)
        VALUES (?, ?, ?, ?, 'Payment', ?, ?, ?, ?)
      `).run(
        `pay_${crypto.randomBytes(5).toString('hex')}`,
        id,
        paidAmount,
        input.paymentMethod ?? 'UPI',
        input.paymentReference ?? `ADV-${bookingCode}`,
        'Initial booking payment',
        input.createdBy ?? 'guest-portal',
        now,
      );
    }

    return id;
  });

  return getBookingByIdOrCode(bookingId);
}

export function transitionBookingStatus(idOrCode: string, nextStatus: BookingStatus, actorName = 'staff'): Booking {
  const db = getDb();

  const updatedId = runInTransaction(db, () => {
    const existing = getBookingByIdOrCode(idOrCode);
    validateBookingTransition(existing.status, nextStatus);
    const now = new Date().toISOString();

    let wifiCode = existing.wifiCode;

    if (nextStatus === 'Checked In') {
      const room = db.prepare('SELECT status FROM rooms WHERE id = ?').get(existing.roomId) as { status: string };
      if (room.status === 'Occupied') {
        throw new DomainError(409, 'ROOM_OCCUPIED', `Room ${existing.roomNumber} is still marked Occupied`);
      }
      if (room.status === 'Maintenance') {
        throw new DomainError(409, 'ROOM_MAINTENANCE', `Room ${existing.roomNumber} is under maintenance`);
      }
      wifiCode = `AURA-${existing.roomNumber}-${crypto.randomInt(1000, 9999)}`;
      db.prepare(`UPDATE rooms SET status = 'Occupied', updated_at = ? WHERE id = ?`).run(now, existing.roomId);
    }

    if (nextStatus === 'Checked Out') {
      db.prepare(`UPDATE rooms SET status = 'Dirty', updated_at = ? WHERE id = ?`).run(now, existing.roomId);
      db.prepare(`
        INSERT INTO housekeeping_tasks (id, room_id, task_type, priority, status, assigned_to, notes, created_at, updated_at, completed_at)
        VALUES (?, ?, 'Cleaning', 'High', 'Pending', 'Housekeeping Team', ?, ?, ?, NULL)
      `).run(
        `hk_${crypto.randomBytes(5).toString('hex')}`,
        existing.roomId,
        `Auto-generated checkout turnover for ${existing.bookingCode} (${existing.guestName})`,
        now,
        now,
      );
    }

    db.prepare(`
      UPDATE bookings
      SET status = ?, wifi_code = ?, updated_at = ?
      WHERE id = ?
    `).run(nextStatus, wifiCode, now, existing.id);

    void actorName;
    return existing.id;
  });

  return getBookingByIdOrCode(updatedId);
}
