import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

let dbInstance: DatabaseSyncType | null = null;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, originalHash] = stored.split(':');
  if (!salt || !originalHash) return false;
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(originalHash, 'hex'));
}

export function initDatabase(dbPath: string): DatabaseSyncType {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      room_number TEXT UNIQUE NOT NULL,
      floor INTEGER NOT NULL,
      category TEXT NOT NULL,
      base_rate REAL NOT NULL,
      max_occupancy INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Available',
      amenities_json TEXT NOT NULL,
      description TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guests (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      email TEXT,
      id_proof_type TEXT,
      id_proof_number TEXT,
      address TEXT,
      vip INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      booking_code TEXT UNIQUE NOT NULL,
      guest_id TEXT NOT NULL REFERENCES guests(id),
      room_id TEXT NOT NULL REFERENCES rooms(id),
      check_in_date TEXT NOT NULL,
      check_out_date TEXT NOT NULL,
      nights INTEGER NOT NULL,
      guests_count INTEGER NOT NULL,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'Unpaid',
      room_subtotal REAL NOT NULL,
      tax_rate REAL NOT NULL,
      tax_amount REAL NOT NULL,
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      balance_amount REAL NOT NULL,
      wifi_code TEXT,
      special_requests TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_room_dates ON bookings(room_id, check_in_date, check_out_date);
    CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id),
      amount REAL NOT NULL,
      method TEXT NOT NULL,
      type TEXT NOT NULL,
      reference_no TEXT,
      notes TEXT,
      recorded_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS housekeeping_tasks (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id),
      task_type TEXT NOT NULL,
      priority TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      assigned_to TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS night_audits (
      id TEXT PRIMARY KEY,
      audit_date TEXT NOT NULL,
      occupied_rooms INTEGER NOT NULL,
      total_rooms INTEGER NOT NULL,
      occupancy_rate REAL NOT NULL,
      total_revenue REAL NOT NULL,
      expired_pending_count INTEGER NOT NULL,
      no_show_marked_count INTEGER NOT NULL,
      run_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  dbInstance = db;
  seedInitialData(db);
  return db;
}

export function getDb(): DatabaseSyncType {
  if (!dbInstance) {
    throw new Error('Database has not been initialized. Call initDatabase first.');
  }
  return dbInstance;
}

export function runInTransaction<T>(db: DatabaseSyncType, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function addDays(base: Date, days: number): string {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function seedInitialData(db: DatabaseSyncType): void {
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount > 0) return;

  const now = new Date().toISOString();
  const today = new Date();

  const insertUser = db.prepare(`
    INSERT INTO users (id, username, full_name, email, role, password_hash, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `);

  const seedUsers = [
    ['usr_admin', 'admin', 'Thejas Nirmal', 'admin@aurastay.in', 'Admin', hashPassword('admin123')],
    ['usr_manager', 'manager', 'Deetya D Kedilaya', 'manager@aurastay.in', 'Manager', hashPassword('manager123')],
    ['usr_reception', 'reception', 'Amith S Shekar', 'desk@aurastay.in', 'Reception', hashPassword('reception123')],
    ['usr_hk', 'housekeeping', 'Bharath Kumar', 'hk@aurastay.in', 'Housekeeping', hashPassword('hk123')],
  ];
  for (const u of seedUsers) {
    insertUser.run(...u, now);
  }

  const insertRoom = db.prepare(`
    INSERT INTO rooms (id, room_number, floor, category, base_rate, max_occupancy, status, amenities_json, description, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const seedRooms = [
    ['rm_101', '101', 1, 'Standard', 2800, 2, 'Available', JSON.stringify(['Wi-Fi', 'AC', 'Smart TV', 'Work Desk']), 'Cozy queen-bed room with courtyard view and ergonomic workspace.'],
    ['rm_102', '102', 1, 'Standard', 2800, 2, 'Occupied', JSON.stringify(['Wi-Fi', 'AC', 'Smart TV', 'Work Desk']), 'Quiet ground-floor Standard room near garden walkway.'],
    ['rm_103', '103', 1, 'Standard', 2950, 2, 'Dirty', JSON.stringify(['Wi-Fi', 'AC', 'Smart TV', 'Tea/Coffee']), 'Bright corner Standard room awaiting housekeeping turnover.'],
    ['rm_201', '201', 2, 'Deluxe', 4200, 3, 'Available', JSON.stringify(['Wi-Fi', 'AC', '4K TV', 'Mini Fridge', 'Balcony']), 'Spacious king-bed Deluxe room with private city-view balcony.'],
    ['rm_202', '202', 2, 'Deluxe', 4200, 3, 'Occupied', JSON.stringify(['Wi-Fi', 'AC', '4K TV', 'Mini Fridge', 'Balcony']), 'Deluxe twin/king room ideal for business or leisure stays.'],
    ['rm_203', '203', 2, 'Deluxe', 4400, 3, 'Available', JSON.stringify(['Wi-Fi', 'AC', '4K TV', 'Mini Fridge', 'Bathtub']), 'Upgraded Deluxe room with soaking tub and rainfall shower.'],
    ['rm_301', '301', 3, 'Executive Suite', 6800, 4, 'Available', JSON.stringify(['Wi-Fi', 'AC', '55" Smart TV', 'Lounge', 'Espresso Bar', 'Bathtub']), 'Executive suite with separate living lounge and panoramic terrace.'],
    ['rm_302', '302', 3, 'Executive Suite', 6800, 4, 'Maintenance', JSON.stringify(['Wi-Fi', 'AC', '55" Smart TV', 'Lounge', 'Espresso Bar']), 'Executive suite scheduled for AC thermostat calibration.'],
    ['rm_401', '401', 4, 'Family Villa', 9500, 6, 'Available', JSON.stringify(['Wi-Fi', '2 Bedrooms', 'Kitchenette', 'Private Patio', 'Dining Area']), 'Penthouse-level 2-bedroom Family Villa with private terrace dining.'],
    ['rm_402', '402', 4, 'Family Villa', 9500, 6, 'Available', JSON.stringify(['Wi-Fi', '2 Bedrooms', 'Kitchenette', 'Private Patio', 'Dining Area']), 'Luxury Family Villa designed for extended family retreats.'],
  ];
  for (const r of seedRooms) {
    insertRoom.run(...r, now);
  }

  const insertGuest = db.prepare(`
    INSERT INTO guests (id, full_name, phone, email, id_proof_type, id_proof_number, address, vip, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertGuest.run('gst_1', 'Aarav Menon', '+919845011223', 'aarav.menon@example.com', 'Aadhaar', 'XXXX-XXXX-4821', 'Indiranagar, Bengaluru', 1, 'Prefers high floor and early coffee service', now, now);
  insertGuest.run('gst_2', 'Priya Sharma', '+919880234567', 'priya.sharma@example.com', 'Passport', 'Z4918203', 'Banjara Hills, Hyderabad', 0, 'Corporate traveler', now, now);
  insertGuest.run('gst_3', 'Rohan Kulkarni', '+919740998877', 'rohan.k@example.com', 'Driving License', 'KA03-20190011223', 'Kothrud, Pune', 0, 'Late check-in requested', now, now);

  const insertBooking = db.prepare(`
    INSERT INTO bookings (
      id, booking_code, guest_id, room_id, check_in_date, check_out_date, nights, guests_count,
      source, status, payment_status, room_subtotal, tax_rate, tax_amount, total_amount, paid_amount, balance_amount,
      wifi_code, special_requests, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Active Checked-In booking in room 102
  insertBooking.run(
    'bkg_1', 'AUR-1001', 'gst_1', 'rm_102', addDays(today, -1), addDays(today, 2), 3, 2,
    'Direct Website', 'Checked In', 'Partially Paid', 8400, 0.12, 1008, 9408, 5000, 4408,
    'AURA-102-8841', 'Extra pillows and morning newspaper', now, now,
  );
  // Active Checked-In booking in room 202
  insertBooking.run(
    'bkg_2', 'AUR-1002', 'gst_2', 'rm_202', addDays(today, 0), addDays(today, 2), 2, 1,
    'Partner', 'Checked In', 'Fully Paid', 8400, 0.12, 1008, 9408, 9408, 0,
    'AURA-202-4920', 'Airport pickup coordinated', now, now,
  );
  // Upcoming Confirmed booking in room 301
  insertBooking.run(
    'bkg_3', 'AUR-1003', 'gst_3', 'rm_301', addDays(today, 1), addDays(today, 4), 3, 3,
    'Phone', 'Confirmed', 'Partially Paid', 20400, 0.18, 3672, 24072, 8000, 16072,
    null, 'Honeymoon decor setup requested', now, now,
  );

  const insertPayment = db.prepare(`
    INSERT INTO payments (id, booking_id, amount, method, type, reference_no, notes, recorded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertPayment.run('pay_1', 'bkg_1', 5000, 'UPI', 'Payment', 'UPI-410928371', 'Advance booking deposit', 'system', now);
  insertPayment.run('pay_2', 'bkg_2', 9408, 'Card', 'Payment', 'VISA-998120', 'Full settlement on arrival', 'reception', now);
  insertPayment.run('pay_3', 'bkg_3', 8000, 'Bank Transfer', 'Payment', 'NEFT-771230', 'Suite reservation advance', 'manager', now);

  const insertHk = db.prepare(`
    INSERT INTO housekeeping_tasks (id, room_id, task_type, priority, status, assigned_to, notes, created_at, updated_at, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertHk.run('hk_1', 'rm_103', 'Cleaning', 'High', 'Pending', 'Bharath Kumar', 'Post-checkout turnover and linen refresh', now, now, null);
  insertHk.run('hk_2', 'rm_302', 'Repair', 'Urgent', 'In Progress', 'Engineering Team', 'Replace smart AC thermostat controller', now, now, null);
}
