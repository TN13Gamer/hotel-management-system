import crypto from 'node:crypto';
import { getDb, runInTransaction } from '../db/database.js';

export function getDashboardSummary() {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);

  const roomStats = db
    .prepare(`
      SELECT
        COUNT(*) as totalRooms,
        SUM(CASE WHEN status = 'Available' THEN 1 ELSE 0 END) as availableRooms,
        SUM(CASE WHEN status = 'Occupied' THEN 1 ELSE 0 END) as occupiedRooms,
        SUM(CASE WHEN status = 'Dirty' THEN 1 ELSE 0 END) as dirtyRooms,
        SUM(CASE WHEN status = 'Maintenance' THEN 1 ELSE 0 END) as maintenanceRooms
      FROM rooms
    `)
    .get() as {
      totalRooms: number;
      availableRooms: number;
      occupiedRooms: number;
      dirtyRooms: number;
      maintenanceRooms: number;
    };

  const financialStats = db
    .prepare(`
      SELECT
        COUNT(*) as totalBookings,
        SUM(CASE WHEN status IN ('Pending', 'Confirmed') THEN 1 ELSE 0 END) as upcomingBookings,
        SUM(CASE WHEN status = 'Checked In' THEN 1 ELSE 0 END) as activeStays,
        SUM(CASE WHEN check_in_date = ? AND status IN ('Confirmed', 'Pending') THEN 1 ELSE 0 END) as arrivalsToday,
        SUM(CASE WHEN check_out_date = ? AND status = 'Checked In' THEN 1 ELSE 0 END) as departuresToday,
        COALESCE(SUM(CASE WHEN status != 'Cancelled' THEN total_amount ELSE 0 END), 0) as totalBilled,
        COALESCE(SUM(CASE WHEN status != 'Cancelled' THEN paid_amount ELSE 0 END), 0) as totalCollected,
        COALESCE(SUM(CASE WHEN status IN ('Confirmed', 'Checked In', 'Checked Out') THEN balance_amount ELSE 0 END), 0) as pendingDues,
        COALESCE(AVG(CASE WHEN status != 'Cancelled' AND nights > 0 THEN room_subtotal / nights END), 0) as averageDailyRate
      FROM bookings
    `)
    .get(today, today) as {
      totalBookings: number;
      upcomingBookings: number;
      activeStays: number;
      arrivalsToday: number;
      departuresToday: number;
      totalBilled: number;
      totalCollected: number;
      pendingDues: number;
      averageDailyRate: number;
    };

  const pendingHousekeeping = (
    db.prepare(`SELECT COUNT(*) as c FROM housekeeping_tasks WHERE status != 'Completed'`).get() as { c: number }
  ).c;

  const occupancyRate = roomStats.totalRooms > 0
    ? Math.round((roomStats.occupiedRooms / roomStats.totalRooms) * 1000) / 10
    : 0;
  const adr = Math.round(financialStats.averageDailyRate * 100) / 100;
  const revPar = Math.round((adr * (occupancyRate / 100)) * 100) / 100;

  const revenueByCategory = db
    .prepare(`
      SELECT r.category as category,
             COUNT(b.id) as bookings,
             COALESCE(SUM(b.total_amount), 0) as revenue
      FROM rooms r
      LEFT JOIN bookings b ON b.room_id = r.id AND b.status != 'Cancelled'
      GROUP BY r.category
      ORDER BY revenue DESC
    `)
    .all();

  const revenueBySource = db
    .prepare(`
      SELECT source,
             COUNT(*) as bookings,
             COALESCE(SUM(total_amount), 0) as revenue
      FROM bookings
      WHERE status != 'Cancelled'
      GROUP BY source
      ORDER BY revenue DESC
    `)
    .all();

  const recentAudits = db
    .prepare('SELECT * FROM night_audits ORDER BY created_at DESC LIMIT 5')
    .all();

  return {
    date: today,
    rooms: roomStats,
    kpis: {
      occupancyRate,
      adr,
      revPar,
      totalBookings: financialStats.totalBookings,
      upcomingBookings: financialStats.upcomingBookings,
      activeStays: financialStats.activeStays,
      arrivalsToday: financialStats.arrivalsToday,
      departuresToday: financialStats.departuresToday,
      totalBilled: Math.round(financialStats.totalBilled * 100) / 100,
      totalCollected: Math.round(financialStats.totalCollected * 100) / 100,
      pendingDues: Math.round(financialStats.pendingDues * 100) / 100,
      pendingHousekeeping,
    },
    revenueByCategory,
    revenueBySource,
    recentAudits,
  };
}

export function runNightAudit(actorName: string) {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();

  return runInTransaction(db, () => {
    // 1. Cancel unpaid Pending reservations whose check-in date has already passed
    const expiredRes = db
      .prepare(`
        UPDATE bookings
        SET status = 'Cancelled', updated_at = ?
        WHERE status = 'Pending' AND paid_amount = 0 AND check_in_date < ?
      `)
      .run(now, today);

    // 2. Mark Confirmed bookings whose check-in date is strictly before today as No Show
    const noShowRes = db
      .prepare(`
        UPDATE bookings
        SET status = 'No Show', updated_at = ?
        WHERE status = 'Confirmed' AND check_in_date < ?
      `)
      .run(now, today);

    const summary = getDashboardSummary();
    const auditId = `aud_${crypto.randomBytes(5).toString('hex')}`;

    db.prepare(`
      INSERT INTO night_audits (
        id, audit_date, occupied_rooms, total_rooms, occupancy_rate, total_revenue,
        expired_pending_count, no_show_marked_count, run_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      auditId,
      today,
      summary.rooms.occupiedRooms,
      summary.rooms.totalRooms,
      summary.kpis.occupancyRate,
      summary.kpis.totalCollected,
      Number(expiredRes.changes),
      Number(noShowRes.changes),
      actorName,
      now,
    );

    return {
      auditId,
      auditDate: today,
      expiredPendingCount: Number(expiredRes.changes),
      noShowMarkedCount: Number(noShowRes.changes),
      occupancyRate: summary.kpis.occupancyRate,
      totalCollected: summary.kpis.totalCollected,
    };
  });
}

export function getRoomCalendar(startDate?: string, days = 10) {
  const db = getDb();
  const base = startDate ? new Date(`${startDate}T00:00:00Z`) : new Date();
  const dates: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(base);
    d.setUTCDate(d.getUTCDate() + i);
    dates.push(d.toISOString().slice(0, 10));
  }
  const rangeStart = dates[0];
  const endDateObj = new Date(`${dates[dates.length - 1]}T00:00:00Z`);
  endDateObj.setUTCDate(endDateObj.getUTCDate() + 1);
  const rangeEnd = endDateObj.toISOString().slice(0, 10);

  const rooms = db
    .prepare('SELECT id, room_number, floor, category, base_rate, status FROM rooms ORDER BY room_number ASC')
    .all() as Array<{
      id: string;
      room_number: string;
      floor: number;
      category: string;
      base_rate: number;
      status: string;
    }>;

  const bookings = db
    .prepare(`
      SELECT b.id, b.booking_code, b.room_id, b.check_in_date, b.check_out_date, b.status, g.full_name as guest_name
      FROM bookings b
      JOIN guests g ON g.id = b.guest_id
      WHERE b.status IN ('Pending', 'Confirmed', 'Checked In')
        AND b.check_in_date < ?
        AND b.check_out_date > ?
    `)
    .all(rangeEnd, rangeStart) as Array<{
      id: string;
      booking_code: string;
      room_id: string;
      check_in_date: string;
      check_out_date: string;
      status: string;
      guest_name: string;
    }>;

  const matrix = rooms.map((r) => {
    const cells = dates.map((day) => {
      const match = bookings.find(
        (b) => b.room_id === r.id && b.check_in_date <= day && b.check_out_date > day,
      );
      return {
        date: day,
        bookingCode: match ? match.booking_code : null,
        guestName: match ? match.guest_name : null,
        bookingStatus: match ? match.status : null,
      };
    });
    return {
      roomId: r.id,
      roomNumber: r.room_number,
      floor: r.floor,
      category: r.category,
      baseRate: r.base_rate,
      roomStatus: r.status,
      cells,
    };
  });

  return { dates, rooms: matrix };
}
