const fmt = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

const checkInEl = document.getElementById('checkIn');
const checkOutEl = document.getElementById('checkOut');
const guestsEl = document.getElementById('guestsCount');
const categoryEl = document.getElementById('categoryFilter');
const roomsGrid = document.getElementById('roomsGrid');
const roomsHeading = document.getElementById('roomsHeading');
const roomsSub = document.getElementById('roomsSub');

const bookingModal = document.getElementById('bookingModal');
const bookForm = document.getElementById('bookForm');
const bookingConfirmation = document.getElementById('bookingConfirmation');
const toastEl = document.getElementById('toast');

let currentRooms = [];
let selectedRoom = null;

function showToast(msg, isErr = false) {
  toastEl.textContent = msg;
  toastEl.style.background = isErr ? '#991b1b' : '#0a3540';
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 3500);
}

function defaultDates() {
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const dayAfter = new Date(today);
  dayAfter.setDate(dayAfter.getDate() + 3);
  checkInEl.value = tomorrow.toISOString().slice(0, 10);
  checkOutEl.value = dayAfter.toISOString().slice(0, 10);
}

function calcNights(cIn, cOut) {
  const s = Date.parse(cIn + 'T00:00:00Z');
  const e = Date.parse(cOut + 'T00:00:00Z');
  return Math.max(1, Math.round((e - s) / 86400000));
}

async function fetchRooms(useDates = true) {
  const params = new URLSearchParams();
  if (useDates && checkInEl.value && checkOutEl.value) {
    params.set('checkIn', checkInEl.value);
    params.set('checkOut', checkOutEl.value);
    params.set('guests', guestsEl.value);
  }
  if (categoryEl.value) params.set('category', categoryEl.value);

  const res = await fetch('/api/v1/public/rooms?' + params.toString());
  const json = await res.json();
  if (!res.ok) {
    showToast(json.message || 'Could not load rooms', true);
    return;
  }

  currentRooms = json.data;
  if (json.filteredByDates) {
    const nights = calcNights(checkInEl.value, checkOutEl.value);
    roomsHeading.textContent = `${currentRooms.length} Available Room(s) (${nights} night${nights > 1 ? 's' : ''})`;
    roomsSub.textContent = `Showing rooms open from ${checkInEl.value} to ${checkOutEl.value} for ${guestsEl.value} guest(s).`;
  }

  if (currentRooms.length === 0) {
    roomsGrid.innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;color:var(--muted);">No rooms match your selected dates/filters. Try adjusting dates or guest count.</div>`;
    return;
  }

  roomsGrid.innerHTML = currentRooms
    .map((r) => `
      <div class="card room-card">
        <div class="room-banner">
          <div>
            <div class="room-num">Room ${r.roomNumber}</div>
            <div style="font-size:0.85rem;color:var(--muted);">${r.category} • Floor ${r.floor}</div>
          </div>
          <div style="text-align:right;">
            <div class="price-tag">${fmt(r.baseRate)}</div>
            <div style="font-size:0.74rem;color:var(--muted);">per night + GST</div>
          </div>
        </div>
        <p style="font-size:0.88rem;color:var(--muted);">${r.description}</p>
        <div class="chips">
          <span class="chip">Up to ${r.maxOccupancy} guests</span>
          ${r.amenities.map((a) => `<span class="chip">${a}</span>`).join('')}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:0.25rem;">
          <span class="badge badge-success">Available for dates</span>
          <button class="btn btn-primary btn-sm" onclick="openBookingModal('${r.id}')">Book Room</button>
        </div>
      </div>
    `)
    .join('');
}

window.openBookingModal = (roomId) => {
  selectedRoom = currentRooms.find((r) => r.id === roomId);
  if (!selectedRoom) return;
  const nights = calcNights(checkInEl.value, checkOutEl.value);
  const subtotal = selectedRoom.baseRate * nights;
  const taxRate = selectedRoom.baseRate > 7500 ? 0.18 : 0.12;
  const tax = Math.round(subtotal * taxRate);
  const total = subtotal + tax;

  document.getElementById('bookRoomId').value = selectedRoom.id;
  document.getElementById('modalTitle').textContent = `Reserve Room ${selectedRoom.roomNumber} (${selectedRoom.category})`;
  document.getElementById('quoteSummary').innerHTML = `
    <strong>Stay:</strong> ${checkInEl.value} &rarr; ${checkOutEl.value} (${nights} night${nights > 1 ? 's' : ''})<br/>
    <strong>Room Subtotal:</strong> ${fmt(subtotal)} + GST (${Math.round(taxRate * 100)}%): ${fmt(tax)}<br/>
    <strong>Total Payable:</strong> <span style="font-size:1.05rem;color:var(--primary-dark);font-weight:800;">${fmt(total)}</span>
  `;
  document.getElementById('advanceAmount').value = Math.round(total * 0.3);
  bookForm.classList.remove('hidden');
  bookingConfirmation.classList.add('hidden');
  bookingModal.classList.add('open');
};

function closeModal() {
  bookingModal.classList.remove('open');
}

document.getElementById('closeModalBtn').addEventListener('click', closeModal);
document.getElementById('cancelModalBtn').addEventListener('click', closeModal);

document.getElementById('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  fetchRooms(true);
});

bookForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    roomId: document.getElementById('bookRoomId').value,
    guestName: document.getElementById('guestName').value.trim(),
    guestPhone: document.getElementById('guestPhone').value.trim(),
    guestEmail: document.getElementById('guestEmail').value.trim() || null,
    checkInDate: checkInEl.value,
    checkOutDate: checkOutEl.value,
    guestsCount: Number(guestsEl.value),
    advanceAmount: Number(document.getElementById('advanceAmount').value || 0),
    paymentMethod: document.getElementById('paymentMethod').value,
    specialRequests: document.getElementById('specialRequests').value.trim() || null,
  };

  const res = await fetch('/api/v1/public/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok) {
    showToast(json.message || 'Booking failed', true);
    return;
  }

  const b = json.data;
  bookForm.classList.add('hidden');
  bookingConfirmation.classList.remove('hidden');
  bookingConfirmation.innerHTML = `
    <div style="background:var(--success-bg);color:var(--success);padding:1rem;border-radius:10px;margin-bottom:1rem;">
      <strong>Reservation Confirmed!</strong> Your booking code is <strong style="font-size:1.15rem;">${b.bookingCode}</strong>.
    </div>
    <p style="font-size:0.9rem;margin-bottom:0.85rem;">
      Guest: <strong>${b.guestName}</strong> | Room: <strong>${b.roomNumber}</strong><br/>
      Status: <strong>${b.status}</strong> | Paid: <strong>${fmt(b.paidAmount)}</strong> | Balance: <strong>${fmt(b.balanceAmount)}</strong>
    </p>
    <div style="display:flex;gap:0.6rem;flex-wrap:wrap;">
      <a class="btn btn-primary btn-sm" href="/invoice.html?id=${b.bookingCode}" target="_blank">View GST Tax Invoice</a>
      <button type="button" class="btn btn-outline btn-sm" onclick="document.getElementById('bookingModal').classList.remove('open')">Done</button>
    </div>
  `;
  showToast(`Booked ${b.bookingCode}`);
  fetchRooms(true);
});

document.getElementById('lookupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = document.getElementById('lookupCode').value.trim();
  const phone = document.getElementById('lookupPhone').value.trim();
  const params = new URLSearchParams();
  if (code) params.set('code', code);
  if (phone) params.set('phone', phone);

  const res = await fetch('/api/v1/public/bookings/lookup?' + params.toString());
  const json = await res.json();
  const out = document.getElementById('lookupResults');
  if (!res.ok) {
    out.innerHTML = `<p style="color:var(--danger);font-size:0.9rem;">${json.message}</p>`;
    return;
  }
  if (!json.data.length) {
    out.innerHTML = `<p style="color:var(--muted);font-size:0.9rem;">No reservations found.</p>`;
    return;
  }

  out.innerHTML = json.data
    .map((b) => `
      <div class="card" style="margin-bottom:0.75rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.75rem;">
        <div>
          <strong>${b.bookingCode}</strong> &mdash; ${b.guestName} (Room ${b.roomNumber}, ${b.roomCategory})<br/>
          <span style="font-size:0.85rem;color:var(--muted);">${b.checkInDate} to ${b.checkOutDate} &bull; Total ${fmt(b.totalAmount)} &bull; Balance ${fmt(b.balanceAmount)}</span>
          ${b.wifiCode ? `<div style="font-size:0.82rem;color:var(--primary);font-weight:700;">Wi-Fi Access Code: ${b.wifiCode}</div>` : ''}
        </div>
        <div style="display:flex;gap:0.5rem;align-items:center;">
          <span class="badge badge-info">${b.status}</span>
          <a class="btn btn-outline btn-sm" href="/invoice.html?id=${b.bookingCode}" target="_blank">Tax Invoice</a>
        </div>
      </div>
    `)
    .join('');
});

defaultDates();
fetchRooms(true);
