import { BookingStatus } from './types.js';

const ALLOWED_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  Pending: ['Confirmed', 'Cancelled', 'No Show'],
  Confirmed: ['Checked In', 'Cancelled', 'No Show'],
  'Checked In': ['Checked Out'],
  'Checked Out': ['Completed'],
  Completed: [],
  Cancelled: [],
  'No Show': [],
};

export class DomainError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

/**
 * Validates booking lifecycle state transitions so invalid jumps (e.g., Pending -> Checked Out) are blocked.
 */
export function validateBookingTransition(currentStatus: BookingStatus, nextStatus: BookingStatus): void {
  if (currentStatus === nextStatus) return;
  const allowed = ALLOWED_TRANSITIONS[currentStatus] ?? [];
  if (!allowed.includes(nextStatus)) {
    throw new DomainError(
      400,
      'INVALID_STATE_TRANSITION',
      `Cannot transition booking from '${currentStatus}' to '${nextStatus}'. Allowed next states: [${allowed.join(', ') || 'none'}]`,
    );
  }
}

export function getAllowedNextStatuses(currentStatus: BookingStatus): BookingStatus[] {
  return ALLOWED_TRANSITIONS[currentStatus] ?? [];
}
