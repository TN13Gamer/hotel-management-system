import { Hono } from 'hono';
import { z } from 'zod';
import { getDb, verifyPassword } from '../db/database.js';
import { AppEnv, requireAuth, requireRoles, signToken } from '../middleware/auth.js';
import { DomainError } from '../domain/booking.state-machine.js';
import { findAvailableRooms, getRoomById, listRooms, updateRoom } from '../services/room.service.js';
import { getGuestById, listGuests, updateGuest, upsertGuestByPhone } from '../services/guest.service.js';
import {
  createBooking,
  getBookingByIdOrCode,
  listBookings,
  transitionBookingStatus,
} from '../services/booking.service.js';
import { generateInvoiceData, listPayments, recordPayment } from '../services/payment.service.js';
import {
  createHousekeepingTask,
  listHousekeepingTasks,
  updateHousekeepingTask,
} from '../services/housekeeping.service.js';
import { getDashboardSummary, getRoomCalendar, runNightAudit } from '../services/report.service.js';
import { env } from '../config/env.js';

export const apiRouter = new Hono<AppEnv>();

const STAFF_ROLES = ['Admin', 'Manager', 'Reception'] as const;
const ALL_STAFF_ROLES = ['Admin', 'Manager', 'Reception', 'Housekeeping'] as const;

// ── Public Hotel Info & Guest Portal Endpoints ───────────────────────────

apiRouter.get('/hotel', (c) => {
  return c.json({ success: true, data: env.hotel });
});

apiRouter.get('/public/rooms', (c) => {
  const checkIn = c.req.query('checkIn');
  const checkOut = c.req.query('checkOut');
  const guests = Number(c.req.query('guests') || 1);
  const category = c.req.query('category') || undefined;

  if (checkIn && checkOut) {
    const available = findAvailableRooms(checkIn, checkOut, guests, category);
    return c.json({ success: true, data: available, filteredByDates: true });
  }
  const rooms = listRooms({ category });
  return c.json({ success: true, data: rooms, filteredByDates: false });
});

const publicBookingSchema = z.object({
  guestName: z.string().min(2).max(100),
  guestPhone: z.string().min(7).max(20),
  guestEmail: z.string().email().optional().or(z.literal('')).nullable(),
  roomId: z.string().min(1),
  checkInDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkOutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  guestsCount: z.number().int().min(1).max(10),
  advanceAmount: z.number().min(0).optional(),
  paymentMethod: z.enum(['UPI', 'Card', 'Cash', 'Bank Transfer']).optional(),
  specialRequests: z.string().max(500).optional().nullable(),
});

apiRouter.post('/public/bookings', async (c) => {
  const body = publicBookingSchema.parse(await c.req.json());
  const booking = createBooking({
    ...body,
    guestEmail: body.guestEmail || null,
    source: 'Direct Website',
    createdBy: 'guest-portal',
  });
  return c.json({ success: true, message: 'Reservation created successfully', data: booking }, 201);
});

apiRouter.get('/public/bookings/lookup', (c) => {
  const code = c.req.query('code')?.trim();
  const phone = c.req.query('phone')?.trim();
  if (!code && !phone) {
    throw new DomainError(400, 'MISSING_LOOKUP', 'Provide booking code or phone number');
  }
  if (code) {
    const booking = getBookingByIdOrCode(code);
    if (phone && booking.guestPhone !== phone) {
      throw new DomainError(403, 'PHONE_MISMATCH', 'Phone number does not match this reservation');
    }
    return c.json({ success: true, data: [booking] });
  }
  const bookings = listBookings({ phone });
  return c.json({ success: true, data: bookings });
});

apiRouter.get('/public/bookings/:id/invoice', (c) => {
  const invoice = generateInvoiceData(c.req.param('id'));
  return c.json({ success: true, data: invoice });
});

// ── Authentication ───────────────────────────────────────────────────────

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

apiRouter.post('/auth/login', async (c) => {
  const { username, password } = loginSchema.parse(await c.req.json());
  const db = getDb();
  const row = db
    .prepare('SELECT id, username, full_name, email, role, password_hash, active FROM users WHERE username = ?')
    .get(username.trim()) as
    | {
        id: string;
        username: string;
        full_name: string;
        email: string;
        role: 'Admin' | 'Manager' | 'Reception' | 'Housekeeping' | 'Guest';
        password_hash: string;
        active: number;
      }
    | undefined;

  if (!row || !row.active || !verifyPassword(password, row.password_hash)) {
    throw new DomainError(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
  }

  const user = {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
  };
  const token = signToken(user);
  return c.json({ success: true, data: { token, user } });
});

apiRouter.get('/auth/me', requireAuth(), (c) => {
  return c.json({ success: true, data: c.get('user') });
});

// ── Rooms Management ─────────────────────────────────────────────────────

apiRouter.get('/rooms', requireAuth(), requireRoles([...ALL_STAFF_ROLES]), (c) => {
  const rooms = listRooms({
    category: c.req.query('category') || undefined,
    status: c.req.query('status') || undefined,
  });
  return c.json({ success: true, data: rooms });
});

apiRouter.get('/rooms/:id', requireAuth(), requireRoles([...ALL_STAFF_ROLES]), (c) => {
  return c.json({ success: true, data: getRoomById(c.req.param('id')!) });
});

const updateRoomSchema = z.object({
  status: z.enum(['Available', 'Occupied', 'Dirty', 'Maintenance']).optional(),
  baseRate: z.number().positive().optional(),
  description: z.string().min(5).max(400).optional(),
});

apiRouter.patch('/rooms/:id', requireAuth(), requireRoles([...STAFF_ROLES]), async (c) => {
  const body = updateRoomSchema.parse(await c.req.json());
  const updated = updateRoom(c.req.param('id')!, body);
  return c.json({ success: true, data: updated });
});

// ── Bookings Management ──────────────────────────────────────────────────

apiRouter.get('/bookings', requireAuth(), requireRoles([...STAFF_ROLES]), (c) => {
  const bookings = listBookings({
    status: c.req.query('status') || undefined,
    search: c.req.query('search') || undefined,
  });
  return c.json({ success: true, data: bookings });
});

apiRouter.get('/bookings/:id', requireAuth(), requireRoles([...STAFF_ROLES]), (c) => {
  return c.json({ success: true, data: getBookingByIdOrCode(c.req.param('id')!) });
});

const staffBookingSchema = publicBookingSchema.extend({
  idProofType: z.string().optional().nullable(),
  idProofNumber: z.string().optional().nullable(),
  source: z.enum(['Direct Website', 'Walk-In', 'Phone', 'Partner']).optional(),
  initialStatus: z.enum(['Pending', 'Confirmed']).optional(),
  paymentReference: z.string().optional().nullable(),
});

apiRouter.post('/bookings', requireAuth(), requireRoles([...STAFF_ROLES]), async (c) => {
  const user = c.get('user')!;
  const body = staffBookingSchema.parse(await c.req.json());
  const booking = createBooking({
    ...body,
    guestEmail: body.guestEmail || null,
    source: body.source ?? 'Walk-In',
    createdBy: user.username,
  });
  return c.json({ success: true, data: booking }, 201);
});

const statusUpdateSchema = z.object({
  status: z.enum(['Pending', 'Confirmed', 'Checked In', 'Checked Out', 'Completed', 'Cancelled', 'No Show']),
});

apiRouter.patch('/bookings/:id/status', requireAuth(), requireRoles([...STAFF_ROLES]), async (c) => {
  const user = c.get('user')!;
  const { status } = statusUpdateSchema.parse(await c.req.json());
  const booking = transitionBookingStatus(c.req.param('id')!, status, user.username);
  return c.json({ success: true, data: booking });
});

apiRouter.get('/bookings/:id/invoice', requireAuth(), requireRoles([...STAFF_ROLES]), (c) => {
  return c.json({ success: true, data: generateInvoiceData(c.req.param('id')!) });
});

// ── Guests CRM ───────────────────────────────────────────────────────────

apiRouter.get('/guests', requireAuth(), requireRoles([...STAFF_ROLES]), (c) => {
  return c.json({ success: true, data: listGuests(c.req.query('search') || undefined) });
});

const guestSchema = z.object({
  fullName: z.string().min(2).max(100),
  phone: z.string().min(7).max(20),
  email: z.string().email().optional().or(z.literal('')).nullable(),
  idProofType: z.string().optional().nullable(),
  idProofNumber: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  vip: z.boolean().optional(),
  notes: z.string().optional().nullable(),
});

apiRouter.post('/guests', requireAuth(), requireRoles([...STAFF_ROLES]), async (c) => {
  const body = guestSchema.parse(await c.req.json());
  const guest = upsertGuestByPhone({ ...body, email: body.email || null });
  return c.json({ success: true, data: guest }, 201);
});

apiRouter.patch('/guests/:id', requireAuth(), requireRoles([...STAFF_ROLES]), async (c) => {
  const body = guestSchema.partial().parse(await c.req.json());
  const guest = updateGuest(c.req.param('id')!, { ...body, email: body.email === '' ? null : body.email });
  return c.json({ success: true, data: guest });
});

apiRouter.get('/guests/:id', requireAuth(), requireRoles([...STAFF_ROLES]), (c) => {
  return c.json({ success: true, data: getGuestById(c.req.param('id')!) });
});

// ── Payments & Ledger ────────────────────────────────────────────────────

apiRouter.get('/payments', requireAuth(), requireRoles([...STAFF_ROLES]), (c) => {
  return c.json({ success: true, data: listPayments(c.req.query('bookingId') || undefined) });
});

const paymentSchema = z.object({
  bookingId: z.string().min(1),
  amount: z.number().positive(),
  method: z.enum(['UPI', 'Card', 'Cash', 'Bank Transfer']),
  type: z.enum(['Payment', 'Refund']).optional(),
  referenceNo: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

apiRouter.post('/payments', requireAuth(), requireRoles([...STAFF_ROLES]), async (c) => {
  const user = c.get('user')!;
  const body = paymentSchema.parse(await c.req.json());
  const result = recordPayment({ ...body, recordedBy: user.username });
  return c.json({ success: true, data: result }, 201);
});

// ── Housekeeping & Maintenance ───────────────────────────────────────────

apiRouter.get('/housekeeping', requireAuth(), requireRoles([...ALL_STAFF_ROLES]), (c) => {
  return c.json({ success: true, data: listHousekeepingTasks(c.req.query('status') || undefined) });
});

const createHkSchema = z.object({
  roomId: z.string().min(1),
  taskType: z.enum(['Cleaning', 'Deep Clean', 'Repair', 'Inspection']),
  priority: z.enum(['Low', 'Medium', 'High', 'Urgent']),
  assignedTo: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

apiRouter.post('/housekeeping', requireAuth(), requireRoles([...ALL_STAFF_ROLES]), async (c) => {
  const body = createHkSchema.parse(await c.req.json());
  const task = createHousekeepingTask(body);
  return c.json({ success: true, data: task }, 201);
});

const updateHkSchema = z.object({
  status: z.enum(['Pending', 'In Progress', 'Completed']).optional(),
  assignedTo: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

apiRouter.patch('/housekeeping/:id', requireAuth(), requireRoles([...ALL_STAFF_ROLES]), async (c) => {
  const body = updateHkSchema.parse(await c.req.json());
  const task = updateHousekeepingTask(c.req.param('id')!, body);
  return c.json({ success: true, data: task });
});

// ── Reports & Night Audit ────────────────────────────────────────────────

apiRouter.get('/reports/summary', requireAuth(), requireRoles([...STAFF_ROLES]), (c) => {
  return c.json({ success: true, data: getDashboardSummary() });
});

apiRouter.get('/calendar', requireAuth(), requireRoles([...STAFF_ROLES]), (c) => {
  const start = c.req.query('start') || undefined;
  const days = Math.min(21, Math.max(5, Number(c.req.query('days') || 10)));
  return c.json({ success: true, data: getRoomCalendar(start, days) });
});

apiRouter.post('/reports/night-audit', requireAuth(), requireRoles(['Admin', 'Manager']), (c) => {
  const user = c.get('user')!;
  const result = runNightAudit(user.username);
  return c.json({ success: true, data: result });
});
