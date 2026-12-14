export type UserRole = 'Admin' | 'Manager' | 'Reception' | 'Housekeeping' | 'Guest';

export type RoomCategory = 'Standard' | 'Deluxe' | 'Executive Suite' | 'Family Villa';

export type RoomStatus = 'Available' | 'Occupied' | 'Dirty' | 'Maintenance';

export type BookingStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Checked In'
  | 'Checked Out'
  | 'Completed'
  | 'Cancelled'
  | 'No Show';

export type PaymentStatus = 'Unpaid' | 'Partially Paid' | 'Fully Paid' | 'Refunded';

export type PaymentMethod = 'UPI' | 'Card' | 'Cash' | 'Bank Transfer';

export type BookingSource = 'Direct Website' | 'Walk-In' | 'Phone' | 'Partner';

export type HousekeepingTaskType = 'Cleaning' | 'Deep Clean' | 'Repair' | 'Inspection';

export type HousekeepingPriority = 'Low' | 'Medium' | 'High' | 'Urgent';

export type HousekeepingStatus = 'Pending' | 'In Progress' | 'Completed';

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  email: string;
}

export interface Room {
  id: string;
  roomNumber: string;
  floor: number;
  category: RoomCategory;
  baseRate: number;
  maxOccupancy: number;
  status: RoomStatus;
  amenities: string[];
  description: string;
  updatedAt: string;
}

export interface Guest {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  idProofType: string | null;
  idProofNumber: string | null;
  address: string | null;
  vip: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Booking {
  id: string;
  bookingCode: string;
  guestId: string;
  guestName: string;
  guestPhone: string;
  guestEmail: string | null;
  roomId: string;
  roomNumber: string;
  roomCategory: RoomCategory;
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  guestsCount: number;
  source: BookingSource;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  roomSubtotal: number;
  taxRate: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  balanceAmount: number;
  wifiCode: string | null;
  specialRequests: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Payment {
  id: string;
  bookingId: string;
  bookingCode: string;
  amount: number;
  method: PaymentMethod;
  type: 'Payment' | 'Refund';
  referenceNo: string | null;
  notes: string | null;
  recordedBy: string;
  createdAt: string;
}

export interface HousekeepingTask {
  id: string;
  roomId: string;
  roomNumber: string;
  taskType: HousekeepingTaskType;
  priority: HousekeepingPriority;
  status: HousekeepingStatus;
  assignedTo: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}
