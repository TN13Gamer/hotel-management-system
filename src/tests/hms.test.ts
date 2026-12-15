import { beforeAll, describe, expect, it } from 'vitest';
import { initDatabase } from '../db/database.js';
import { createApp } from '../app.js';

let app: ReturnType<typeof createApp>;
let adminToken = '';
let hkToken = '';

beforeAll(async () => {
  initDatabase(':memory:');
  app = createApp();

  const loginAdmin = await app.request('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  });
  const adminJson = (await loginAdmin.json()) as { data: { token: string } };
  adminToken = adminJson.data.token;

  const loginHk = await app.request('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'housekeeping', password: 'hk123' }),
  });
  const hkJson = (await loginHk.json()) as { data: { token: string } };
  hkToken = hkJson.data.token;
});

describe('AuraStay Hotel Management System API', () => {
  it('returns health status and seeded available rooms', async () => {
    const health = await app.request('/health');
    expect(health.status).toBe(200);

    const roomsRes = await app.request('/api/v1/public/rooms?checkIn=2027-01-10&checkOut=2027-01-12&guests=2');
    expect(roomsRes.status).toBe(200);
    const body = (await roomsRes.json()) as { data: Array<{ roomNumber: string }> };
    expect(body.data.length).toBeGreaterThanOrEqual(8);
  });

  it('prevents overlapping double-bookings on the same room', async () => {
    const first = await app.request('/api/v1/public/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 'Test Guest One',
        guestPhone: '+919900112233',
        roomId: 'rm_201',
        checkInDate: '2027-02-01',
        checkOutDate: '2027-02-04',
        guestsCount: 2,
        advanceAmount: 3000,
        paymentMethod: 'UPI',
      }),
    });
    expect(first.status).toBe(201);

    const overlap = await app.request('/api/v1/public/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 'Test Guest Two',
        guestPhone: '+919900445566',
        roomId: 'rm_201',
        checkInDate: '2027-02-02',
        checkOutDate: '2027-02-05',
        guestsCount: 2,
      }),
    });
    expect(overlap.status).toBe(409);
    const errJson = (await overlap.json()) as { code: string };
    expect(errJson.code).toBe('ROOM_DATE_CONFLICT');
  });

  it('enforces booking state machine, check-in wifi generation, and auto-housekeeping on check-out', async () => {
    const createdRes = await app.request('/api/v1/public/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 'State Flow Guest',
        guestPhone: '+919911223344',
        roomId: 'rm_101',
        checkInDate: '2027-03-01',
        checkOutDate: '2027-03-03',
        guestsCount: 2,
      }),
    });
    expect(createdRes.status).toBe(201);
    const created = ((await createdRes.json()) as { data: { id: string; status: string; totalAmount: number } }).data;
    expect(created.status).toBe('Pending');

    // Invalid direct transition Pending -> Checked Out must fail
    const badTransition = await app.request(`/api/v1/bookings/${created.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'Checked Out' }),
    });
    expect(badTransition.status).toBe(400);

    // Record payment -> auto confirms Pending booking
    const payRes = await app.request('/api/v1/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        bookingId: created.id,
        amount: created.totalAmount,
        method: 'Card',
      }),
    });
    expect(payRes.status).toBe(201);
    const payJson = (await payRes.json()) as { data: { booking: { status: string; paymentStatus: string; balanceAmount: number } } };
    expect(payJson.data.booking.status).toBe('Confirmed');
    expect(payJson.data.booking.paymentStatus).toBe('Fully Paid');
    expect(payJson.data.booking.balanceAmount).toBe(0);

    // Check In -> generates wifiCode and marks Room 101 Occupied
    const checkInRes = await app.request(`/api/v1/bookings/${created.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'Checked In' }),
    });
    expect(checkInRes.status).toBe(200);
    const checkedIn = ((await checkInRes.json()) as { data: { wifiCode: string | null } }).data;
    expect(checkedIn.wifiCode).toMatch(/^AURA-101-/);

    // Check Out -> marks Room 101 Dirty and creates Housekeeping task
    const checkOutRes = await app.request(`/api/v1/bookings/${created.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'Checked Out' }),
    });
    expect(checkOutRes.status).toBe(200);

    const roomRes = await app.request('/api/v1/rooms/rm_101', {
      headers: { Authorization: `Bearer ${hkToken}` },
    });
    const roomJson = (await roomRes.json()) as { data: { status: string } };
    expect(roomJson.data.status).toBe('Dirty');

    // Completing housekeeping task restores Room 101 to Available
    const hkListRes = await app.request('/api/v1/housekeeping?status=Pending', {
      headers: { Authorization: `Bearer ${hkToken}` },
    });
    const hkList = ((await hkListRes.json()) as { data: Array<{ id: string; roomId: string }> }).data;
    const task = hkList.find((t) => t.roomId === 'rm_101');
    expect(task).toBeDefined();

    const completeRes = await app.request(`/api/v1/housekeeping/${task!.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hkToken}` },
      body: JSON.stringify({ status: 'Completed' }),
    });
    expect(completeRes.status).toBe(200);

    const roomAfter = await app.request('/api/v1/rooms/rm_101', {
      headers: { Authorization: `Bearer ${hkToken}` },
    });
    const roomAfterJson = (await roomAfter.json()) as { data: { status: string } };
    expect(roomAfterJson.data.status).toBe('Available');
  });

  it('enforces RBAC so housekeeping cannot access financial reports', async () => {
    const res = await app.request('/api/v1/reports/summary', {
      headers: { Authorization: `Bearer ${hkToken}` },
    });
    expect(res.status).toBe(403);

    const adminRes = await app.request('/api/v1/reports/summary', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(adminRes.status).toBe(200);
    const summary = (await adminRes.json()) as { data: { kpis: { occupancyRate: number }; rooms: { totalRooms: number } } };
    expect(summary.data.rooms.totalRooms).toBe(10);
  });

  it('supports availability calendar, guest VIP toggle, invoice lookup, refunds, and night audit', async () => {
    const badLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong' }),
    });
    expect(badLogin.status).toBe(401);

    const calRes = await app.request('/api/v1/calendar?days=7', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(calRes.status).toBe(200);
    const calJson = (await calRes.json()) as { data: { dates: string[]; rooms: Array<{ roomNumber: string }> } };
    expect(calJson.data.dates).toHaveLength(7);
    expect(calJson.data.rooms).toHaveLength(10);

    const lookupRes = await app.request('/api/v1/public/bookings/lookup?code=AUR-1001');
    expect(lookupRes.status).toBe(200);
    const lookupJson = (await lookupRes.json()) as { data: Array<{ guestId: string; bookingCode: string }> };
    expect(lookupJson.data[0].bookingCode).toBe('AUR-1001');

    const invRes = await app.request('/api/v1/public/bookings/AUR-1001/invoice');
    expect(invRes.status).toBe(200);
    const invJson = (await invRes.json()) as { data: { invoiceNumber: string; taxBreakdown: { gstPercent: number } } };
    expect(invJson.data.invoiceNumber).toBe('INV-AUR-1001');
    expect(invJson.data.taxBreakdown.gstPercent).toBe(12);

    const vipRes = await app.request(`/api/v1/guests/${lookupJson.data[0].guestId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ vip: false }),
    });
    expect(vipRes.status).toBe(200);

    const refundRes = await app.request('/api/v1/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        bookingId: 'AUR-1001',
        amount: 500,
        method: 'UPI',
        type: 'Refund',
      }),
    });
    expect(refundRes.status).toBe(201);

    const auditRes = await app.request('/api/v1/reports/night-audit', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(auditRes.status).toBe(200);
    const auditJson = (await auditRes.json()) as { data: { auditId: string } };
    expect(auditJson.data.auditId).toMatch(/^aud_/);
  });
});
