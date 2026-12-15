const fmt = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

const ROOM_IMAGES = {
  Standard: '/images/room-standard.jpg',
  Deluxe: '/images/room-deluxe.jpg',
  'Executive Suite': '/images/room-suite.jpg',
  'Family Villa': '/images/room-villa.jpg',
};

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
  toastEl.style.background = isErr ? '#991b1b' : '#092e38';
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
    roomsGrid.innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;color:var(--muted);">No rooms match your selected dates or filters. Try adjusting dates or guest count.</div>`;
    return;
  }

  roomsGrid.innerHTML = currentRooms
    .map((r) => {
      const img = ROOM_IMAGES[r.category] || '/images/room-standard.jpg';
      return `
      <div class="card room-card">
        <div class="room-photo-wrap">
          <img class="room-photo" src="${img}" alt="${r.category} Room ${r.roomNumber}" loading="lazy" />
          <span class="room-photo-tag">${r.category} &bull; Floor ${r.floor}</span>
          <div class="room-price-pill">${fmt(r.baseRate)} <span>/ night</span></div>
        </div>
        <div class="room-body">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h3 style="font-size:1.25rem;">Room ${r.roomNumber}</h3>
            <span class="badge badge-success"><i class="fa-solid fa-circle-check"></i> Available</span>
          </div>
          <p style="font-size:0.88rem;color:var(--muted);flex:1;">${r.description}</p>
          <div class="chips">
            <span class="chip"><i class="fa-solid fa-users"></i> Up to ${r.maxOccupancy}</span>
            ${r.amenities.map((a) => `<span class="chip">${a}</span>`).join('')}
          </div>
          <button class="btn btn-primary" style="width:100%;margin-top:0.25rem;" onclick="openBookingModal('${r.id}')">
            <i class="fa-regular fa-calendar-plus"></i> Reserve Room ${r.roomNumber}
          </button>
        </div>
      </div>
    `;
    })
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
    <div style="display:flex;justify-content:space-between;"><span>Stay Window:</span><strong>${checkInEl.value} &rarr; ${checkOutEl.value} (${nights} night${nights > 1 ? 's' : ''})</strong></div>
    <div style="display:flex;justify-content:space-between;"><span>Room Subtotal:</span><span>${fmt(subtotal)}</span></div>
    <div style="display:flex;justify-content:space-between;"><span>GST (${Math.round(taxRate * 100)}%):</span><span>${fmt(tax)}</span></div>
    <div style="display:flex;justify-content:space-between;border-top:1px solid rgba(0,0,0,0.1);padding-top:0.4rem;margin-top:0.4rem;font-size:1.05rem;"><strong>Total Payable:</strong><strong style="color:var(--primary-dark);">${fmt(total)}</strong></div>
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
      <strong><i class="fa-solid fa-circle-check"></i> Reservation Confirmed!</strong> Your booking code is <strong style="font-size:1.15rem;">${b.bookingCode}</strong>.
    </div>
    <p style="font-size:0.9rem;margin-bottom:0.85rem;">
      Guest: <strong>${b.guestName}</strong> | Room: <strong>${b.roomNumber} (${b.roomCategory})</strong><br/>
      Status: <strong>${b.status}</strong> | Paid: <strong>${fmt(b.paidAmount)}</strong> | Balance: <strong>${fmt(b.balanceAmount)}</strong>
    </p>
    <div style="display:flex;gap:0.6rem;flex-wrap:wrap;">
      <a class="btn btn-primary btn-sm" href="/invoice.html?id=${b.bookingCode}" target="_blank"><i class="fa-solid fa-file-invoice"></i> View GST Tax Invoice</a>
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
          ${b.wifiCode ? `<div style="font-size:0.82rem;color:var(--primary);font-weight:700;margin-top:0.2rem;"><i class="fa-solid fa-wifi"></i> Wi-Fi Access Code: ${b.wifiCode}</div>` : ''}
        </div>
        <div style="display:flex;gap:0.5rem;align-items:center;">
          <span class="badge badge-info">${b.status}</span>
          <a class="btn btn-outline btn-sm" href="/invoice.html?id=${b.bookingCode}" target="_blank"><i class="fa-solid fa-file-invoice"></i> Tax Invoice</a>
        </div>
      </div>
    `)
    .join('');
});

defaultDates();
fetchRooms(true);
