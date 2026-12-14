const fmt = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

let token = localStorage.getItem('aurastay_token') || '';
let currentUser = null;
let cachedRooms = [];
let cachedPayments = [];

const loginView = document.getElementById('loginView');
const appShell = document.getElementById('appShell');
const toastEl = document.getElementById('toast');

function showToast(msg, isErr = false) {
  toastEl.textContent = msg;
  toastEl.style.background = isErr ? '#991b1b' : '#0a3540';
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 3200);
}

window.closeModal = (id) => document.getElementById(id).classList.remove('open');

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 401) {
      logout();
    }
    throw new Error(json.message || 'Request failed');
  }
  return json.data;
}

function statusBadge(status) {
  const map = {
    Available: 'badge-success',
    Confirmed: 'badge-info',
    'Checked In': 'badge-success',
    'Checked Out': 'badge-warn',
    Completed: 'badge-muted',
    Pending: 'badge-warn',
    Dirty: 'badge-warn',
    Occupied: 'badge-info',
    Maintenance: 'badge-danger',
    Cancelled: 'badge-danger',
    'No Show': 'badge-danger',
    'In Progress': 'badge-info',
  };
  return `<span class="badge ${map[status] || 'badge-muted'}">${status}</span>`;
}

async function initSession() {
  if (!token) return;
  try {
    currentUser = await apiFetch('/api/v1/auth/me');
    enterApp();
  } catch {
    token = '';
    localStorage.removeItem('aurastay_token');
  }
}

function enterApp() {
  loginView.classList.add('hidden');
  appShell.classList.remove('hidden');
  document.getElementById('staffMeta').textContent = `${currentUser.fullName} (${currentUser.role})`;

  const defaultTab = currentUser.role === 'Housekeeping' ? 'housekeeping' : 'overview';
  switchTab(defaultTab);
}

function logout() {
  token = '';
  currentUser = null;
  localStorage.removeItem('aurastay_token');
  appShell.classList.add('hidden');
  loginView.classList.remove('hidden');
}

document.getElementById('logoutBtn').addEventListener('click', logout);

document.querySelectorAll('.demo-login').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('loginUser').value = btn.dataset.u;
    document.getElementById('loginPass').value = btn.dataset.p;
    document.getElementById('loginForm').requestSubmit();
  });
});

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await apiFetch('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: document.getElementById('loginUser').value.trim(),
        password: document.getElementById('loginPass').value,
      }),
    });
    token = data.token;
    currentUser = data.user;
    localStorage.setItem('aurastay_token', token);
    enterApp();
  } catch (err) {
    showToast(err.message, true);
  }
});

function switchTab(tabName) {
  document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tabName}`));
  loadTabData(tabName);
}

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

async function loadTabData(tabName) {
  try {
    if (tabName === 'overview') await loadOverview();
    if (tabName === 'rooms') await loadRooms();
    if (tabName === 'bookings') await loadBookings();
    if (tabName === 'guests') await loadGuests();
    if (tabName === 'housekeeping') await loadHousekeeping();
    if (tabName === 'reports') await loadReports();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadOverview() {
  if (currentUser.role === 'Housekeeping') return;
  const data = await apiFetch('/api/v1/reports/summary');
  const k = data.kpis;
  const r = data.rooms;
  document.getElementById('kpiGrid').innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Occupancy Rate</div><div class="kpi-value">${k.occupancyRate}%</div><div style="font-size:0.8rem;color:var(--muted);">${r.occupiedRooms} / ${r.totalRooms} rooms occupied</div></div>
    <div class="kpi-card"><div class="kpi-label">ADR / RevPAR</div><div class="kpi-value">${fmt(k.adr)}</div><div style="font-size:0.8rem;color:var(--muted);">RevPAR: ${fmt(k.revPar)}</div></div>
    <div class="kpi-card"><div class="kpi-label">Collected Revenue</div><div class="kpi-value">${fmt(k.totalCollected)}</div><div style="font-size:0.8rem;color:var(--muted);">Pending Dues: ${fmt(k.pendingDues)}</div></div>
    <div class="kpi-card"><div class="kpi-label">Active Stays</div><div class="kpi-value">${k.activeStays}</div><div style="font-size:0.8rem;color:var(--muted);">Upcoming: ${k.upcomingBookings} | HK Tasks: ${k.pendingHousekeeping}</div></div>
  `;

  document.getElementById('catBreakdown').innerHTML = data.revenueByCategory
    .map((c) => `<div style="display:flex;justify-content:space-between;padding:0.45rem 0;border-bottom:1px solid var(--border);"><span>${c.category} (${c.bookings})</span><strong>${fmt(c.revenue)}</strong></div>`)
    .join('');

  document.getElementById('sourceBreakdown').innerHTML = data.revenueBySource
    .map((s) => `<div style="display:flex;justify-content:space-between;padding:0.45rem 0;border-bottom:1px solid var(--border);"><span>${s.source} (${s.bookings})</span><strong>${fmt(s.revenue)}</strong></div>`)
    .join('');
}

async function loadRooms() {
  const status = document.getElementById('roomStatusFilter').value;
  const rooms = await apiFetch('/api/v1/rooms' + (status ? `?status=${encodeURIComponent(status)}` : ''));
  cachedRooms = rooms;
  document.getElementById('pmsRoomsGrid').innerHTML = rooms
    .map((r) => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.5rem;">
          <strong style="font-size:1.1rem;">Room ${r.roomNumber}</strong>
          ${statusBadge(r.status)}
        </div>
        <div style="font-size:0.86rem;color:var(--muted);margin-bottom:0.65rem;">${r.category} • Floor ${r.floor} • ${fmt(r.baseRate)}/night</div>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
          ${['Available', 'Dirty', 'Maintenance']
            .filter((s) => s !== r.status && r.status !== 'Occupied')
            .map((s) => `<button class="btn btn-outline btn-sm" onclick="setRoomStatus('${r.id}','${s}')">Mark ${s}</button>`)
            .join('')}
        </div>
      </div>
    `)
    .join('');
}

window.setRoomStatus = async (roomId, status) => {
  try {
    await apiFetch(`/api/v1/rooms/${roomId}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    showToast(`Room marked ${status}`);
    loadRooms();
  } catch (err) {
    showToast(err.message, true);
  }
};

document.getElementById('roomStatusFilter').addEventListener('change', loadRooms);

async function loadBookings() {
  const q = document.getElementById('bookingSearch').value.trim();
  const status = document.getElementById('bookingStatusFilter').value;
  const params = new URLSearchParams();
  if (q) params.set('search', q);
  if (status) params.set('status', status);

  const rows = await apiFetch('/api/v1/bookings?' + params.toString());
  document.getElementById('bookingsTableBody').innerHTML = rows
    .map((b) => {
      const actions = [];
      if (b.status === 'Pending') {
        actions.push(`<button class="btn btn-primary btn-sm" onclick="transitionBooking('${b.id}','Confirmed')">Confirm</button>`);
        actions.push(`<button class="btn btn-danger btn-sm" onclick="transitionBooking('${b.id}','Cancelled')">Cancel</button>`);
      } else if (b.status === 'Confirmed') {
        actions.push(`<button class="btn btn-primary btn-sm" onclick="transitionBooking('${b.id}','Checked In')">Check In</button>`);
        actions.push(`<button class="btn btn-outline btn-sm" onclick="transitionBooking('${b.id}','No Show')">No Show</button>`);
        actions.push(`<button class="btn btn-danger btn-sm" onclick="transitionBooking('${b.id}','Cancelled')">Cancel</button>`);
      } else if (b.status === 'Checked In') {
        actions.push(`<button class="btn btn-accent btn-sm" onclick="transitionBooking('${b.id}','Checked Out')">Check Out</button>`);
      } else if (b.status === 'Checked Out') {
        actions.push(`<button class="btn btn-outline btn-sm" onclick="transitionBooking('${b.id}','Completed')">Archive</button>`);
      }
      if (b.status !== 'Cancelled') {
        actions.push(`<button class="btn btn-outline btn-sm" onclick="openPayModal('${b.id}', ${b.balanceAmount})">Pay</button>`);
      }
      actions.push(`<a class="btn btn-outline btn-sm" href="/invoice.html?id=${b.bookingCode}" target="_blank">Invoice</a>`);

      return `
        <tr>
          <td><strong>${b.bookingCode}</strong><div style="font-size:0.75rem;color:var(--muted);">${b.source}</div></td>
          <td><strong>${b.guestName}</strong><div style="font-size:0.78rem;color:var(--muted);">${b.guestPhone}</div></td>
          <td>Room ${b.roomNumber}<div style="font-size:0.75rem;color:var(--muted);">${b.roomCategory}</div></td>
          <td>${b.checkInDate} &rarr; ${b.checkOutDate}<div style="font-size:0.75rem;color:var(--muted);">${b.nights} night(s)</div></td>
          <td>${statusBadge(b.status)}${b.wifiCode ? `<div style="font-size:0.72rem;color:var(--primary);margin-top:0.2rem;">Wi-Fi: ${b.wifiCode}</div>` : ''}</td>
          <td>
            <div>Total: <strong>${fmt(b.totalAmount)}</strong></div>
            <div style="font-size:0.78rem;color:${b.balanceAmount > 0 ? 'var(--danger)' : 'var(--success)'};">Bal: ${fmt(b.balanceAmount)} (${b.paymentStatus})</div>
          </td>
          <td style="display:flex;gap:0.35rem;flex-wrap:wrap;">${actions.join('')}</td>
        </tr>
      `;
    })
    .join('');
}

window.transitionBooking = async (id, status) => {
  try {
    const updated = await apiFetch(`/api/v1/bookings/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    showToast(`${updated.bookingCode} updated to ${updated.status}`);
    loadBookings();
  } catch (err) {
    showToast(err.message, true);
  }
};

document.getElementById('bookingSearch').addEventListener('input', loadBookings);
document.getElementById('bookingStatusFilter').addEventListener('change', loadBookings);

document.getElementById('openWalkInBtn').addEventListener('click', async () => {
  const rooms = await apiFetch('/api/v1/rooms');
  document.getElementById('wiRoomId').innerHTML = rooms
    .map((r) => `<option value="${r.id}">Room ${r.roomNumber} (${r.category} — ${fmt(r.baseRate)})</option>`)
    .join('');
  const today = new Date().toISOString().slice(0, 10);
  const tom = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  document.getElementById('wiCheckIn').value = today;
  document.getElementById('wiCheckOut').value = tom;
  document.getElementById('walkInModal').classList.add('open');
});

document.getElementById('walkInForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const idRaw = document.getElementById('wiIdProof').value.trim();
    const b = await apiFetch('/api/v1/bookings', {
      method: 'POST',
      body: JSON.stringify({
        guestName: document.getElementById('wiGuestName').value.trim(),
        guestPhone: document.getElementById('wiGuestPhone').value.trim(),
        idProofType: idRaw ? 'Govt ID' : null,
        idProofNumber: idRaw || null,
        roomId: document.getElementById('wiRoomId').value,
        source: document.getElementById('wiSource').value,
        checkInDate: document.getElementById('wiCheckIn').value,
        checkOutDate: document.getElementById('wiCheckOut').value,
        guestsCount: Number(document.getElementById('wiGuests').value),
        advanceAmount: Number(document.getElementById('wiAdvance').value || 0),
        initialStatus: 'Confirmed',
      }),
    });
    closeModal('walkInModal');
    showToast(`Created reservation ${b.bookingCode}`);
    loadBookings();
  } catch (err) {
    showToast(err.message, true);
  }
});

window.openPayModal = (bookingId, balance) => {
  document.getElementById('payBookingId').value = bookingId;
  document.getElementById('payAmount').value = balance > 0 ? balance : 1000;
  document.getElementById('payModal').classList.add('open');
};

document.getElementById('payForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/v1/payments', {
      method: 'POST',
      body: JSON.stringify({
        bookingId: document.getElementById('payBookingId').value,
        type: document.getElementById('payType').value,
        method: document.getElementById('payMethod').value,
        amount: Number(document.getElementById('payAmount').value),
        referenceNo: document.getElementById('payRef').value.trim() || null,
      }),
    });
    closeModal('payModal');
    showToast('Transaction recorded');
    loadBookings();
  } catch (err) {
    showToast(err.message, true);
  }
});

async function loadGuests() {
  const q = document.getElementById('guestSearch').value.trim();
  const guests = await apiFetch('/api/v1/guests' + (q ? `?search=${encodeURIComponent(q)}` : ''));
  document.getElementById('guestsTableBody').innerHTML = guests
    .map((g) => `
      <tr>
        <td><strong>${g.fullName}</strong></td>
        <td>${g.phone}<div style="font-size:0.78rem;color:var(--muted);">${g.email || '-'}</div></td>
        <td>${g.idProofType ? `${g.idProofType}: ${g.idProofNumber}` : '<span style="color:var(--muted);">Not captured</span>'}</td>
        <td>${g.bookingsCount}</td>
        <td><strong>${fmt(g.totalSpent)}</strong></td>
        <td>
          <button class="btn btn-sm ${g.vip ? 'btn-accent' : 'btn-outline'}" onclick="toggleVip('${g.id}', ${!g.vip})">
            ${g.vip ? 'VIP ★' : 'Standard'}
          </button>
        </td>
      </tr>
    `)
    .join('');
}

window.toggleVip = async (id, vip) => {
  try {
    await apiFetch(`/api/v1/guests/${id}`, { method: 'PATCH', body: JSON.stringify({ vip }) });
    loadGuests();
  } catch (err) {
    showToast(err.message, true);
  }
};

document.getElementById('guestSearch').addEventListener('input', loadGuests);

async function loadHousekeeping() {
  const tasks = await apiFetch('/api/v1/housekeeping');
  document.getElementById('hkTableBody').innerHTML = tasks
    .map((t) => `
      <tr>
        <td><strong>Room ${t.roomNumber}</strong></td>
        <td>${t.taskType}</td>
        <td>${statusBadge(t.priority === 'Urgent' ? 'Maintenance' : t.priority === 'High' ? 'Dirty' : 'Pending').replace(/>.*</, `>${t.priority}<`)}</td>
        <td>${t.assignedTo || '-'}</td>
        <td style="max-width:260px;">${t.notes || '-'}</td>
        <td>${statusBadge(t.status)}</td>
        <td style="display:flex;gap:0.35rem;">
          ${t.status === 'Pending' ? `<button class="btn btn-outline btn-sm" onclick="setHkStatus('${t.id}','In Progress')">Start</button>` : ''}
          ${t.status !== 'Completed' ? `<button class="btn btn-primary btn-sm" onclick="setHkStatus('${t.id}','Completed')">Mark Complete</button>` : '<span style="color:var(--muted);font-size:0.8rem;">Done</span>'}
        </td>
      </tr>
    `)
    .join('');
}

window.setHkStatus = async (id, status) => {
  try {
    await apiFetch(`/api/v1/housekeeping/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    showToast(`Task marked ${status}`);
    loadHousekeeping();
  } catch (err) {
    showToast(err.message, true);
  }
};

document.getElementById('openNewHkBtn').addEventListener('click', async () => {
  const rooms = await apiFetch('/api/v1/rooms');
  document.getElementById('hkRoomId').innerHTML = rooms
    .map((r) => `<option value="${r.id}">Room ${r.roomNumber} (${r.status})</option>`)
    .join('');
  document.getElementById('hkModal').classList.add('open');
});

document.getElementById('hkForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/v1/housekeeping', {
      method: 'POST',
      body: JSON.stringify({
        roomId: document.getElementById('hkRoomId').value,
        taskType: document.getElementById('hkType').value,
        priority: document.getElementById('hkPriority').value,
        assignedTo: document.getElementById('hkAssigned').value.trim() || null,
        notes: document.getElementById('hkNotes').value.trim() || null,
      }),
    });
    closeModal('hkModal');
    showToast('Housekeeping task created');
    loadHousekeeping();
  } catch (err) {
    showToast(err.message, true);
  }
});

async function loadReports() {
  const [summary, payments] = await Promise.all([
    apiFetch('/api/v1/reports/summary'),
    apiFetch('/api/v1/payments'),
  ]);
  cachedPayments = payments;
  document.getElementById('auditList').innerHTML = summary.recentAudits.length
    ? summary.recentAudits
        .map((a) => `<div style="padding:0.4rem 0;border-bottom:1px solid var(--border);font-size:0.86rem;"><strong>${a.audit_date}</strong> &bull; Occupancy: ${a.occupancy_rate}% &bull; Revenue: ${fmt(a.total_revenue)} &bull; Expired Pending: ${a.expired_pending_count} &bull; No-Shows: ${a.no_show_marked_count} (by ${a.run_by})</div>`)
        .join('')
    : '<p style="font-size:0.86rem;color:var(--muted);">No night audits executed yet.</p>';

  document.getElementById('paymentsTableBody').innerHTML = payments
    .map((p) => `
      <tr>
        <td>${p.createdAt.slice(0, 10)}</td>
        <td><strong>${p.bookingCode}</strong></td>
        <td>${statusBadge(p.type === 'Refund' ? 'Cancelled' : 'Available').replace(/>.*</, `>${p.type}<`)}</td>
        <td>${p.method}</td>
        <td>${p.referenceNo || '-'}</td>
        <td><strong>${fmt(p.amount)}</strong></td>
        <td>${p.recordedBy}</td>
      </tr>
    `)
    .join('');
}

document.getElementById('runNightAuditBtn').addEventListener('click', async () => {
  try {
    const res = await apiFetch('/api/v1/reports/night-audit', { method: 'POST' });
    showToast(`Night Audit complete (${res.occupancyRate}% occupied)`);
    loadReports();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('exportCsvBtn').addEventListener('click', () => {
  const rows = [['ID', 'Booking', 'Type', 'Method', 'Amount', 'Reference', 'RecordedBy', 'Date']];
  for (const p of cachedPayments) {
    rows.push([p.id, p.bookingCode, p.type, p.method, p.amount, p.referenceNo || '', p.recordedBy, p.createdAt]);
  }
  const csv = rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'aurastay-payments.csv';
  a.click();
});

document.getElementById('refreshAllBtn').addEventListener('click', loadOverview);

initSession();
