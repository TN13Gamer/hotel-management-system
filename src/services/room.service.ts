import { getDb } from '../db/database.js';
import { Room, RoomCategory, RoomStatus } from '../domain/types.js';
import { DomainError } from '../domain/booking.state-machine.js';

interface RoomRow {
  id: string;
  room_number: string;
  floor: number;
  category: RoomCategory;
  base_rate: number;
  max_occupancy: number;
  status: RoomStatus;
  amenities_json: string;
  description: string;
  updated_at: string;
}

function mapRoom(row: RoomRow): Room {
  return {
    id: row.id,
    roomNumber: row.room_number,
    floor: row.floor,
    category: row.category,
    baseRate: row.base_rate,
    maxOccupancy: row.max_occupancy,
    status: row.status,
    amenities: JSON.parse(row.amenities_json) as string[],
    description: row.description,
    updatedAt: row.updated_at,
  };
}

export function listRooms(filters?: { category?: string; status?: string }): Room[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: string[] = [];

  if (filters?.category) {
    clauses.push('category = ?');
    params.push(filters.category);
  }
  if (filters?.status) {
    clauses.push('status = ?');
    params.push(filters.status);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM rooms ${where} ORDER BY room_number ASC`).all(...params) as unknown as RoomRow[];
  return rows.map(mapRoom);
}

export function findAvailableRooms(checkInDate: string, checkOutDate: string, guestsCount = 1, category?: string): Room[] {
  if (checkOutDate <= checkInDate) {
    throw new DomainError(400, 'INVALID_DATE_RANGE', 'Check-out date must be after check-in date');
  }
  const db = getDb();
  const params: (string | number)[] = [guestsCount, checkOutDate, checkInDate];
  let categoryClause = '';
  if (category) {
    categoryClause = 'AND r.category = ?';
    params.push(category);
  }

  const rows = db.prepare(`
    SELECT r.*
    FROM rooms r
    WHERE r.status != 'Maintenance'
      AND r.max_occupancy >= ?
      AND r.id NOT IN (
        SELECT b.room_id
        FROM bookings b
        WHERE b.status IN ('Pending', 'Confirmed', 'Checked In')
          AND b.check_in_date < ?
          AND b.check_out_date > ?
      )
      ${categoryClause}
    ORDER BY r.base_rate ASC, r.room_number ASC
  `).all(...params) as unknown as RoomRow[];

  return rows.map(mapRoom);
}

export function getRoomById(roomId: string): Room {
  const db = getDb();
  const row = db.prepare('SELECT * FROM rooms WHERE id = ? OR room_number = ?').get(roomId, roomId) as unknown as RoomRow | undefined;
  if (!row) {
    throw new DomainError(404, 'ROOM_NOT_FOUND', `Room '${roomId}' not found`);
  }
  return mapRoom(row);
}

export function updateRoom(
  roomId: string,
  updates: { status?: RoomStatus; baseRate?: number; description?: string },
): Room {
  const existing = getRoomById(roomId);
  const db = getDb();
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE rooms
    SET status = ?, base_rate = ?, description = ?, updated_at = ?
    WHERE id = ?
  `).run(
    updates.status ?? existing.status,
    updates.baseRate ?? existing.baseRate,
    updates.description ?? existing.description,
    now,
    existing.id,
  );

  return getRoomById(existing.id);
}
