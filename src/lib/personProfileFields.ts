// The personal details shown in Master Data's details popup, shared by
// Management (users) and Workers. Safe in the browser.

export type ProfileField = {
  key: string;
  label: string;
  type?: 'date' | 'email' | 'tel' | 'url' | 'select';
  options?: string[];
  placeholder?: string;
};

export const MARITAL_STATUSES = ['Single', 'Married', 'Divorced', 'Widowed'];
export const GENDERS = ['Male', 'Female', 'Other'];
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
export const EMPLOYMENT_TYPES = ['Regular', 'Contract', 'Probation', 'Consultant', 'Deputation'];

/** In the order of the Employee form: after Full Name / Designation / (category). */
export const PROFILE_FIELDS: ProfileField[] = [
  { key: 'tpn', label: 'TPN' },
  { key: 'cidNumber', label: 'CID No./WP No.' },
  { key: 'maritalStatus', label: 'Marital Status', type: 'select', options: MARITAL_STATUSES },
  { key: 'joiningDate', label: 'Date of Joining', type: 'date' },
  { key: 'gender', label: 'Gender', type: 'select', options: GENDERS },
  { key: 'dateOfBirth', label: 'Date of Birth', type: 'date' },
  { key: 'bloodGroup', label: 'Blood Group', type: 'select', options: BLOOD_GROUPS },
  { key: 'educationLevel', label: 'Education Level' },
  { key: 'personalEmail', label: 'Personal Email', type: 'email' },
  { key: 'phone', label: 'Mobile No.', type: 'tel' },
  { key: 'village', label: 'Village' },
  { key: 'gewog', label: 'Gewog' },
  { key: 'dzongkhag', label: 'Dzongkhag' },
  { key: 'houseNumber', label: 'House Number' },
  { key: 'thramNumber', label: 'Thram Number' },
  { key: 'emergencyName', label: 'Emergency Contact Name' },
  { key: 'emergencyRelation', label: 'Relation' },
  { key: 'emergencyContact', label: 'Emergency Phone No.', type: 'tel' },
  { key: 'documentsUrl', label: 'Documents link (ID card QR)', type: 'url', placeholder: 'https://…' },
];

export const PROFILE_KEYS = PROFILE_FIELDS.map((f) => f.key);
