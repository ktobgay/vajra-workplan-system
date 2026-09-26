import type { AttendeeStatus } from '@prisma/client';

export type CurrentAttendeeStatus = Exclude<AttendeeStatus, 'LATE_PRESENT'>;

export const ATTENDEE_STATUSES: CurrentAttendeeStatus[] = ['PRESENT', 'ABSENT', 'LEAVE', 'ON_TOUR'];

// Late Present was retired in favour of On Tour; old rows count as Present.
export function currentAttendeeStatus(status: AttendeeStatus): CurrentAttendeeStatus {
  return status === 'LATE_PRESENT' ? 'PRESENT' : status;
}
