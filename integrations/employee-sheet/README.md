# Employee Sheet connection (VCSC-2)

Lets **Master Data → Employee Sheet** read the HR Google Sheet. One way only: the sheet is never changed.

1. Open <https://script.google.com> with the account that owns the sheet and create a **New project**. Keep it separate from any existing app.
2. Replace everything in `Code.gs` with the [Code.gs](Code.gs) here, put the sheet's ID in `SHEET_ID`, and save.
3. Choose the function **setup**, press **Run** and allow access. The **Execution log** shows the key.
4. **Deploy → New deployment → Web app**. Execute as: **Me**. Who has access: **Anyone**. Copy the web app URL (it ends in `/exec`).
5. On the server (Render → Environment) add:
   - `EMPLOYEE_SHEET_URL`: the web app URL
   - `EMPLOYEE_SHEET_KEY`: the key from step 3

"Anyone" lets the server reach the script; without the key it only answers "wrong key". Never put the key in this repository.

To change the key, delete `KEY` under Project Settings → Script properties, run **setup** again and update `EMPLOYEE_SHEET_KEY`.
After editing the script, use Deploy → **Manage deployments** → Edit → **New version** so the URL stays the same.

The script sends ID, Full Name, Designation, Employment Type, Status, CID No./WP No., TPN, Blood Group and Mobile No. (these columns must exist), plus these when the sheet has them: Marital Status, Date of Joining, Gender, Date of Birth, Education Level, Personal Email, Village, Gewog, Dzongkhag, House Number, Thram Number, Emergency Contact Name, Relation, Emergency Phone No., Photo File ID

When the sheet has **Photo File ID**, the app can also ask for one half photo at a time. The script only sends files listed in that column, shrunk to 800 pixels. Because this reads Google Drive, run **setup** once more after updating the script and allow Drive access.
