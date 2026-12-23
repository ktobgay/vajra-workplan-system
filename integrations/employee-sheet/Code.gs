/**
 * Lets Vajra BuildFlow read the employee columns of the "Employees" sheet.
 * Read-only: it never changes the sheet. Setup steps are in README.md.
 */
var SHEET_ID = 'PASTE_SHEET_ID_HERE'; // the long code in the sheet's web address
var TAB = 'Employees';

// What is sent : the column heading it comes from. Nothing else leaves the sheet.
var COLUMNS = {
  id: 'ID',
  name: 'Full Name',
  designation: 'Designation',
  type: 'Employment Type',
  status: 'Status',
  cid: 'CID No./WP No.',
  tpn: 'TPN',
  bloodGroup: 'Blood Group',
  mobile: 'Mobile No.',
};

// Sent too when the sheet has the column; a missing one is simply left out.
var OPTIONAL_COLUMNS = {
  maritalStatus: 'Marital Status',
  joiningDate: 'Date of Joining',
  gender: 'Gender',
  dateOfBirth: 'Date of Birth',
  educationLevel: 'Education Level',
  personalEmail: 'Personal Email',
  village: 'Village',
  gewog: 'Gewog',
  dzongkhag: 'Dzongkhag',
  houseNumber: 'House Number',
  thramNumber: 'Thram Number',
  emergencyName: 'Emergency Contact Name',
  emergencyRelation: 'Relation',
  emergencyPhone: 'Emergency Phone No.',
};
var DATE_KEYS = ['joiningDate', 'dateOfBirth'];

/** Run this once. It makes the secret key and shows it in the Execution log. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('KEY');
  if (!key) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('KEY', key);
  }
  console.log('Key: ' + key);
  console.log('Employees found: ' + readEmployees_().length);
}

function doPost(e) {
  try {
    var key = PropertiesService.getScriptProperties().getProperty('KEY');
    var sent = JSON.parse(e.postData.contents).key;
    if (!key || sent !== key) return json_({ error: 'wrong key' });
    return json_({ employees: readEmployees_() });
  } catch (err) {
    return json_({ error: String((err && err.message) || err) });
  }
}

function readEmployees_() {
  var tab = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB);
  if (!tab) throw new Error('There is no tab called "' + TAB + '"');
  var range = tab.getDataRange();
  var rows = range.getDisplayValues();
  var raw = range.getValues(); // real dates, so day and month can't be mixed up
  var tz = Session.getScriptTimeZone();
  var headings = rows.shift().map(function (h) { return h.trim().toLowerCase(); });
  raw.shift();
  var at = {};
  Object.keys(COLUMNS).forEach(function (k) {
    at[k] = headings.indexOf(COLUMNS[k].toLowerCase());
    if (at[k] < 0) throw new Error('There is no column called "' + COLUMNS[k] + '"');
  });
  Object.keys(OPTIONAL_COLUMNS).forEach(function (k) {
    var i = headings.indexOf(OPTIONAL_COLUMNS[k].toLowerCase());
    if (i >= 0) at[k] = i;
  });
  var out = [];
  rows.forEach(function (r, n) {
    if (!r[at.name].trim()) return;
    var row = {};
    Object.keys(at).forEach(function (k) {
      var v = raw[n][at[k]];
      row[k] = DATE_KEYS.indexOf(k) >= 0 && v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : r[at[k]].trim();
    });
    out.push(row);
  });
  return out;
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
