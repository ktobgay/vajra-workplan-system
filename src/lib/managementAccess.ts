import { can, isAdminOrDirectorRole } from '@/lib/access';

/** Adding and editing workers and management staff in Master Data. */
export async function canManagePeople(sessionUser: any): Promise<boolean> {
  return can(sessionUser, 'masterWorkers', isAdminOrDirectorRole(sessionUser?.role));
}
