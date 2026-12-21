/**
 * WhatsApp message for the applicant after GM/HRAD decides. It only opens
 * WhatsApp with the text typed; the person checks it and presses send.
 */
function fmtNiceDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Builds a pre-filled WhatsApp click-to-chat URL for Bhutan (+975) or international numbers */
export function buildLeaveWhatsAppUrl(opts: {
  phone: string | null | undefined;
  applicantName: string;
  serialNo?: string | null;
  statusText: string;
  fromDate: string;
  toDate: string;
  days?: number | null;
  supervisorName?: string | null;
  finalByName?: string | null;
  note?: string | null;
}): string | null {
  const raw = (opts.phone || '').replace(/\D+/g, '').replace(/^00/, '');
  if (raw.length < 7) return null;
  const normalized = raw.length === 8 ? `975${raw}` : raw;
  const dateLine = `${fmtNiceDate(opts.fromDate)} to ${fmtNiceDate(opts.toDate)}${opts.days ? ` (${opts.days} day${opts.days > 1 ? 's' : ''})` : ''}`;

  const lines = [
    `🏢 *VAJRA INFRATECH PTE. LTD.*`,
    `_Official Leave Notification_`,
    ``,
    `*Employee:* ${opts.applicantName}`,
    opts.serialNo ? `*Ref No:* ${opts.serialNo}` : '',
    `*Status:* ${opts.statusText}`,
    `*Dates:* ${dateLine}`,
    opts.supervisorName ? `*Supervisor:* ${opts.supervisorName}` : '',
    opts.finalByName ? `*Final Decision By:* ${opts.finalByName}` : '',
    opts.note ? `*Remarks:* ${opts.note}` : '',
  ].filter((x) => x !== '');

  return `https://wa.me/${normalized}?text=${encodeURIComponent(lines.join('\n'))}`;
}
