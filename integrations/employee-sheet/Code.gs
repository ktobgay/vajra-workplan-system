/**
 * Lets Vajra BuildFlow read a few columns of the "Employees" sheet.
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
  var rows = tab.getDataRange().getDisplayValues();
  var headings = rows.shift().map(function (h) { return h.trim().toLowerCase(); });
  var at = {};
  Object.keys(COLUMNS).forEach(function (k) {
    at[k] = headings.indexOf(COLUMNS[k].toLowerCase());
    if (at[k] < 0) throw new Error('There is no column called "' + COLUMNS[k] + '"');
  });
  return rows
    .filter(function (r) { return r[at.name].trim(); })
    .map(function (r) {
      var out = {};
      Object.keys(at).forEach(function (k) { out[k] = r[at[k]].trim(); });
      return out;
    });
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
