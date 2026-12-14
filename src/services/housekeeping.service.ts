import crypto from 'node:crypto';
import { getDb, runInTransaction } from '../db/database.js';
import {
  HousekeepingPriority,
  HousekeepingStatus,
  HousekeepingTask,
  HousekeepingTaskType,
} from '../domain/types.js';
import { DomainError } from '../domain/booking.state-machine.js';
import { getRoomById } from './room.service.js';

interface HkRow {
  id: string;
  room_id: string;
  room_number: string;
  task_type: HousekeepingTaskType;
  priority: HousekeepingPriority;
  status: HousekeepingStatus;
  assigned_to: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

function mapTask(row: HkRow): HousekeepingTask {
  return {
    id: row.id,
    roomId: row.room_id,
    roomNumber: row.room_number,
    taskType: row.task_type,
    priority: row.priority,
    status: row.status,
    assignedTo: row.assigned_to,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

export function listHousekeepingTasks(status?: string): HousekeepingTask[] {
  const db = getDb();
  const where = status ? 'WHERE t.status = ?' : '';
  const rows = db
    .prepare(`
      SELECT t.*, r.room_number
      FROM housekeeping_tasks t
      JOIN rooms r ON r.id = t.room_id
      ${where}
      ORDER BY CASE t.status WHEN 'Pending' THEN 1 WHEN 'In Progress' THEN 2 ELSE 3 END, t.created_at DESC
    `)
    .all(...(status ? [status] : [])) as unknown as HkRow[];
  return rows.map(mapTask);
}

export function createHousekeepingTask(input: {
  roomId: string;
  taskType: HousekeepingTaskType;
  priority: HousekeepingPriority;
  assignedTo?: string | null;
  notes?: string | null;
}): HousekeepingTask {
  const db = getDb();
  const room = getRoomById(input.roomId);
  const now = new Date().toISOString();
  const id = `hk_${crypto.randomBytes(5).toString('hex')}`;

  runInTransaction(db, () => {
    db.prepare(`
      INSERT INTO housekeeping_tasks (id, room_id, task_type, priority, status, assigned_to, notes, created_at, updated_at, completed_at)
      VALUES (?, ?, ?, ?, 'Pending', ?, ?, ?, ?, NULL)
    `).run(id, room.id, input.taskType, input.priority, input.assignedTo ?? null, input.notes ?? null, now, now);

    if (input.taskType === 'Repair' && room.status !== 'Occupied') {
      db.prepare(`UPDATE rooms SET status = 'Maintenance', updated_at = ? WHERE id = ?`).run(now, room.id);
    } else if ((input.taskType === 'Cleaning' || input.taskType === 'Deep Clean') && room.status === 'Available') {
      db.prepare(`UPDATE rooms SET status = 'Dirty', updated_at = ? WHERE id = ?`).run(now, room.id);
    }
  });

  return listHousekeepingTasks().find((t) => t.id === id)!;
}

export function updateHousekeepingTask(
  taskId: string,
  updates: { status?: HousekeepingStatus; assignedTo?: string | null; notes?: string | null },
): HousekeepingTask {
  const db = getDb();

  runInTransaction(db, () => {
    const existing = db
      .prepare('SELECT * FROM housekeeping_tasks WHERE id = ?')
      .get(taskId) as unknown as Omit<HkRow, 'room_number'> | undefined;

    if (!existing) {
      throw new DomainError(404, 'TASK_NOT_FOUND', `Housekeeping task '${taskId}' not found`);
    }

    const nextStatus = updates.status ?? existing.status;
    const now = new Date().toISOString();
    const completedAt = nextStatus === 'Completed' ? now : null;

    db.prepare(`
      UPDATE housekeeping_tasks
      SET status = ?, assigned_to = ?, notes = ?, updated_at = ?, completed_at = ?
      WHERE id = ?
    `).run(
      nextStatus,
      updates.assignedTo !== undefined ? updates.assignedTo : existing.assigned_to,
      updates.notes !== undefined ? updates.notes : existing.notes,
      now,
      completedAt,
      taskId,
    );

    if (nextStatus === 'Completed') {
      const openTasks = db
        .prepare(`SELECT COUNT(*) as c FROM housekeeping_tasks WHERE room_id = ? AND status != 'Completed'`)
        .get(existing.room_id) as { c: number };
      const activeStay = db
        .prepare(`SELECT COUNT(*) as c FROM bookings WHERE room_id = ? AND status = 'Checked In'`)
        .get(existing.room_id) as { c: number };

      if (openTasks.c === 0 && activeStay.c === 0) {
        db.prepare(`UPDATE rooms SET status = 'Available', updated_at = ? WHERE id = ?`).run(now, existing.room_id);
      }
    }
  });

  return listHousekeepingTasks().find((t) => t.id === taskId)!;
}
