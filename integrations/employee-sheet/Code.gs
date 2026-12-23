/**
 * Lets Vajra BuildFlow read the employee columns of the "Employees" sheet.
 * Read-only: it never changes the sheet or the photos. Setup steps are in README.md.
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
  photoFileId: 'Photo File ID',
};
var PHOTO_COLUMN = 'Photo File ID';
var PHOTO_SIZE = 800; // longest side in pixels; keeps each photo small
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
  DriveApp.getRootFolder(); // asks for Drive access now, for the half photos
}

function doPost(e) {
  try {
    var key = PropertiesService.getScriptProperties().getProperty('KEY');
    var body = JSON.parse(e.postData.contents);
    if (!key || body.key !== key) return json_({ error: 'wrong key' });
    if (body.photo) return json_(readPhoto_(String(body.photo)));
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

/** One half photo, as base64. Only files named in the Photo File ID column are sent. */
function readPhoto_(id) {
  var tab = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB);
  var rows = tab.getDataRange().getDisplayValues();
  var col = rows[0].map(function (h) { return h.trim().toLowerCase(); }).indexOf(PHOTO_COLUMN.toLowerCase());
  var listed = col >= 0 && rows.slice(1).some(function (r) { return r[col].trim() === id; });
  if (!listed) return { error: 'that photo is not in the sheet' };

  var blob = null;
  try {
    // Drive's own preview, shrunk; it also turns iPhone HEIC photos into JPG.
    var auth = { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
    var meta = JSON.parse(UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?fields=thumbnailLink&supportsAllDrives=true', auth).getContentText());
    if (meta.thumbnailLink) blob = UrlFetchApp.fetch(meta.thumbnailLink.replace(/=s\d+$/, '=s' + PHOTO_SIZE), auth).getBlob();
  } catch (err) {
    blob = null;
  }
  if (!blob) blob = DriveApp.getFileById(id).getBlob();
  var mime = blob.getContentType();
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) return { error: 'a photo is not JPG, PNG or WebP' };
  var bytes = blob.getBytes();
  if (bytes.length > 3 * 1024 * 1024) return { error: 'a photo is bigger than 3 MB' };
  return { mime: mime, data: Utilities.base64Encode(bytes) };
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
