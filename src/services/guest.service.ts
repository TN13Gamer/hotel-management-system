import crypto from 'node:crypto';
import { getDb } from '../db/database.js';
import { Guest } from '../domain/types.js';
import { DomainError } from '../domain/booking.state-machine.js';

interface GuestRow {
  id: string;
  full_name: string;
  phone: string;
  email: string | null;
  id_proof_type: string | null;
  id_proof_number: string | null;
  address: string | null;
  vip: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function mapGuest(row: GuestRow): Guest {
  return {
    id: row.id,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email,
    idProofType: row.id_proof_type,
    idProofNumber: row.id_proof_number,
    address: row.address,
    vip: Boolean(row.vip),
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listGuests(search?: string): (Guest & { bookingsCount: number; totalSpent: number })[] {
  const db = getDb();
  const q = search ? `%${search.trim()}%` : null;
  const rows = db.prepare(`
    SELECT g.*,
      COUNT(b.id) as bookings_count,
      COALESCE(SUM(CASE WHEN b.status != 'Cancelled' THEN b.paid_amount ELSE 0 END), 0) as total_spent
    FROM guests g
    LEFT JOIN bookings b ON b.guest_id = g.id
    ${q ? 'WHERE g.full_name LIKE ? OR g.phone LIKE ? OR g.email LIKE ?' : ''}
    GROUP BY g.id
    ORDER BY g.updated_at DESC
  `).all(...(q ? [q, q, q] : [])) as unknown as (GuestRow & { bookings_count: number; total_spent: number })[];

  return rows.map((row) => ({
    ...mapGuest(row),
    bookingsCount: row.bookings_count,
    totalSpent: row.total_spent,
  }));
}

export function getGuestById(id: string): Guest {
  const db = getDb();
  const row = db.prepare('SELECT * FROM guests WHERE id = ?').get(id) as unknown as GuestRow | undefined;
  if (!row) {
    throw new DomainError(404, 'GUEST_NOT_FOUND', `Guest '${id}' not found`);
  }
  return mapGuest(row);
}

export function upsertGuestByPhone(input: {
  fullName: string;
  phone: string;
  email?: string | null;
  idProofType?: string | null;
  idProofNumber?: string | null;
  address?: string | null;
  vip?: boolean;
  notes?: string | null;
}): Guest {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM guests WHERE phone = ?').get(input.phone.trim()) as unknown as GuestRow | undefined;

  if (existing) {
    db.prepare(`
      UPDATE guests
      SET full_name = ?,
          email = COALESCE(?, email),
          id_proof_type = COALESCE(?, id_proof_type),
          id_proof_number = COALESCE(?, id_proof_number),
          address = COALESCE(?, address),
          vip = COALESCE(?, vip),
          notes = COALESCE(?, notes),
          updated_at = ?
      WHERE id = ?
    `).run(
      input.fullName.trim(),
      input.email ?? null,
      input.idProofType ?? null,
      input.idProofNumber ?? null,
      input.address ?? null,
      input.vip === undefined ? null : input.vip ? 1 : 0,
      input.notes ?? null,
      now,
      existing.id,
    );
    return getGuestById(existing.id);
  }

  const id = `gst_${crypto.randomBytes(5).toString('hex')}`;
  db.prepare(`
    INSERT INTO guests (id, full_name, phone, email, id_proof_type, id_proof_number, address, vip, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.fullName.trim(),
    input.phone.trim(),
    input.email ?? null,
    input.idProofType ?? null,
    input.idProofNumber ?? null,
    input.address ?? null,
    input.vip ? 1 : 0,
    input.notes ?? null,
    now,
    now,
  );
  return getGuestById(id);
}

export function updateGuest(
  id: string,
  updates: Partial<{
    fullName: string;
    phone: string;
    email: string | null;
    idProofType: string | null;
    idProofNumber: string | null;
    address: string | null;
    vip: boolean;
    notes: string | null;
  }>,
): Guest {
  const existing = getGuestById(id);
  const db = getDb();
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE guests
    SET full_name = ?, phone = ?, email = ?, id_proof_type = ?, id_proof_number = ?,
        address = ?, vip = ?, notes = ?, updated_at = ?
    WHERE id = ?
  `).run(
    updates.fullName ?? existing.fullName,
    updates.phone ?? existing.phone,
    updates.email !== undefined ? updates.email : existing.email,
    updates.idProofType !== undefined ? updates.idProofType : existing.idProofType,
    updates.idProofNumber !== undefined ? updates.idProofNumber : existing.idProofNumber,
    updates.address !== undefined ? updates.address : existing.address,
    updates.vip !== undefined ? (updates.vip ? 1 : 0) : existing.vip ? 1 : 0,
    updates.notes !== undefined ? updates.notes : existing.notes,
    now,
    id,
  );
  return getGuestById(id);
}
