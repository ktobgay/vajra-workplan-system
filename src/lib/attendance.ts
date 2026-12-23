import type { AttendeeStatus } from '@prisma/client';

export type CurrentAttendeeStatus = Exclude<AttendeeStatus, 'LATE_PRESENT' | 'HALF_DAY'>;

export const ATTENDEE_STATUSES: CurrentAttendeeStatus[] = ['PRESENT', 'ABSENT', 'LEAVE', 'ON_TOUR'];

// Late Present was retired in favour of On Tour; old rows count as Present.
// Half Day is a Daily Attendance status; on an attendee list it counts as Present.
export function currentAttendeeStatus(status: AttendeeStatus): CurrentAttendeeStatus {
  return status === 'LATE_PRESENT' || status === 'HALF_DAY' ? 'PRESENT' : status;
}
