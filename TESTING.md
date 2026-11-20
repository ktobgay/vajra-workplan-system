# Vajra BuildFlow — How to check that everything works

Use this after a deploy, after any change, or as a periodic health check. It covers the whole system, not just recent work. Tick each box as you go. Anything that doesn't match "Expected" is a bug — note the test ID, what you did and what you saw.

---

## 0. Before you start

### 0.1 Test accounts (create these once under Admin → Users)

| Account | Purpose |
|---|---|
| **Admin** | IT officer: users, org chart, branding, master data |
| **Director** | Sees/approves everything |
| **Unit head A** | Head of one unit (e.g. a fabrication unit) |
| **Unit head B** | Head of a *different* unit |
| **Store & Procurement head** | Head of the Store & Procurement Section |
| **Mechanical head** | Head of the Mechanical unit |
| **Staff** | A plain user who is a head of nothing |

Use a private/incognito window per role so sessions don't mix.

### 0.2 Test data (Master Data page)

- 1 **Technician** with: Daily wage `1000`, Normal OT rate `150` per hour, Odd OT rate `200` per hour
- 1 **MSW** worker with: Daily wage `800`, no OT rates
- 1 worker with **no** daily wage (to see the "wage not set" note)
- 1 **Driver & Vehicle** (name, vehicle, plate, rate)
- 1 **Tool/Equipment** with a quantity and a rate
- A Manpower Type, a Project, and a Topic/Site

### 0.3 Quick health check (1 minute)

| # | Do | Expected |
|---|---|---|
| H1 | Open the site URL | The **login page** shows (never a logged-in page) |
| H2 | Log in as Admin | Lands on Work Plans, top menu visible, no error banners |
| H3 | Click every top-menu item once | Each page loads with no "Failed to load" error |
| H4 | Open Render → Deploys | Latest deploy says **Live** |
| H5 | First load after idle | May take ~50 s (free instance waking) — then normal |

> If H1–H3 fail with a hang or "connection closed" errors, the free database or instance was asleep/stuck: restart the service on Render and retry.

---

## 1. Login & session

| # | Steps | Expected |
|---|---|---|
| L1 | Wrong password | Error message, no login |
| L2 | Correct login | Redirects to Work Plans |
| L3 | Close the browser tab/app entirely, wait >1 minute, reopen the URL | Login page shown (session ended) |
| L4 | While logged in, open the URL `/` | Goes to the login page, which then forwards you in only if the session is live |
| L5 | Stay logged in 8+ hours (or check the session cookie expiry) | Session expires after 8 hours |
| L6 | Click Sign out | Back to login; pressing Back doesn't reveal protected pages |
| L7 | Visit `/master-data` while logged out | Redirected to login |
| L8 | Account → Change Password: wrong current password | Rejected |
| L9 | Account → Change Password: valid | Can log in with the new password only |
| L10 | Account page | **No** helper/instruction text anywhere (e.g. next to the E-Signature) |

---

## 2. Roles & permissions (the most important section)

Log in as each role and confirm what's visible. ✔ = visible/allowed, ✘ = hidden/blocked.

| Feature | Admin | Director | Unit head | Store head | Mechanical head | Staff |
|---|---|---|---|---|---|---|
| Report menu (Work Plan / Distribution / Report) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Manpower Requisitions | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Daily Attendance (view) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Daily Attendance (mark) | only if that day's SOD | only if that day's SOD | only if SOD | only if SOD | only if SOD | only if SOD |
| Master Data | ✔ all tabs | ✔ all tabs | ✘ | ✔ **Tools tab only** | ✔ **Drivers & Vehicles tab only** | ✘ |
| Tool Requisitions | ✘ | ✔ | ✘ | ✔ | ✘ | ✘ |
| Vehicle Engagement | ✘ | ✔ | ✘ | ✘ | ✔ | ✘ |
| Dashboard | ✔ | ✔ | ✔ (own unit) | ✔ (own) | ✔ (own) | ✘ |
| Admin menu (Users, Org Chart, Branding, Attendance report) | ✔ | ✘ | ✘ | ✘ | ✘ | ✘ |

| # | Steps | Expected |
|---|---|---|
| P1 | For each role above, compare the top menu | Matches the table |
| P2 | As Staff, type `/master-data`, `/users`, `/tool-checkouts` directly | Blocked or "only X can…" message — never data |
| P3 | As Admin, open Tool Requisitions and Vehicle Engagement | Blocked ("not Admin") — this is intentional |
| P4 | As Unit head A, open another unit's group in Work Distribution | Not visible (only own unit's groups) |
| P5 | Call an admin API while Staff (e.g. try deleting a worker from Master Data) | Refused with a clear message |

---

## 3. Users, Org Chart & Heads (Admin)

| # | Steps | Expected |
|---|---|---|
| U1 | Users → add a user (name, email, role, password) | Appears in the list; can log in |
| U2 | Edit a user's role / deactivate them | Change saved; deactivated user cannot log in |
| U3 | Upload an E-Signature for a user | Shows on the Account page; later prints on PDFs |
| U4 | Org Chart → open the tree | Division → Section → Unit shown |
| U5 | Set a head on a unit | That user now gets that unit's rows to fill |
| U6 | Remove the unit head | The **section head** now covers that unit; if none, the **division head** |
| U7 | A node with two heads | Both can fill the node |
| U8 | Users page | No role-help helper paragraph |

---

## 4. Master Data

| # | Steps | Expected |
|---|---|---|
| M1 | Open every tab | The **Add row is at the top** of each tab, not the bottom |
| M2 | Workers → add worker with all fields | Appears in the list |
| M3 | Workers → set category **Technician** | **Normal OT / hr** and **Odd OT / hr** can be filled; for **MSW** they show "—" |
| M4 | Rows are read-only; click **✎ Edit**, change a cell (wage, name, designation), click **✓** | Saves; refresh shows the new value; any DRAFT roster with that worker shows the new wage |
| M5 | Long Leave = Yes | Worker is greyed/red and sinks to the bottom; hidden from Work Distribution pickers |
| M6 | Deactivate / delete a worker | Deactivated rows are dimmed; delete removes (blocked if in use, with a message) |
| M7 | Filters: search by name, category filter | List filters correctly |
| M8 | Drivers & Vehicles → add/edit | Saved; Mechanical head can also add/edit (not just Admin/Director) |
| M9 | Tools & Equipment → add/edit with quantity & rate | Saved; Store head can manage |
| M10 | Manpower Types, Projects, Topics tabs | Add / edit / deactivate work |

---

## 5. Daily Work Plan

| # | Steps | Expected |
|---|---|---|
| W1 | New Work Plan → pick date/project | Draft created; a paired Work Distribution is created for the same day |
| W2 | Add attendees; mark present/absent/etc. | Saved |
| W3 | Assign SODs for the day | Shown in the plan and in Daily Attendance ("SOD: …") |
| W4 | Agenda 1 (Drivers/Operators), 2 (Work Distribution), 3 (Other), 4 (Announcements): add an item to each | Each saves; a head only fills **their own** unit's Agenda 2 row |
| W5 | Fill manpower lines on an Agenda 2 entry (e.g. "Carpenter (3)") | Saved; counts show in Work Distribution's checklist |
| W6 | Publish the plan | Status PUBLISHED; editing now blocked ("published and locked") |
| W7 | Director/Admin reopens a published plan | Editable again |
| W8 | Export PDF | Downloads a PDF matching the template: logo, attendees, all 4 agendas, signatures |
| W9 | Duplicate a plan to another date | New plan has the same entries/groups/workers; **tools are un-issued requisitions**; ad-hoc worker moves are not copied |
| W10 | Work Plan page | No helper text paragraphs |

---

## 6. Daily Attendance (morning drill)

| # | Steps | Expected |
|---|---|---|
| A1 | Open Daily Attendance as **that day's SOD** | Five sections (Management, Technicians, MSW, Drivers & Operators, plus Other Workers if any); everyone defaults to **Present** |
| A2 | Set a few to Absent / Leave; **Save attendance** | "Saved ✓"; reload shows the same statuses |
| A3 | "All present" button | Resets that section to Present |
| A4 | Open as a **non-SOD** user | Read-only (buttons disabled/dimmed), no Save |
| A5 | Change the date | Loads that day's attendance; marking is allowed only if you're **that** day's SOD |
| A6 | Counts line | "N total · x present · y absent · z leave" is correct |
| A7 | Open Work Distribution for that date and add workers | **Absent/Leave workers and drivers do not appear** in the pickers |
| A8 | Print the roster PDF for that date | Absent workers print like long-leave (red, last) |
| A9 | Search box | Filters by name |
| A10 | Mark a **Management** person absent on a day whose Work Plan is still draft | They are also marked absent in the Work Plan's attendees |

---

## 7. Work Distribution (the core)

### 7.1 Planning view

| # | Steps | Expected |
|---|---|---|
| D1 | Open the day's distribution as Unit head A | Only unit A's groups are visible |
| D2 | Add a worker to the group | Appears; sl. no. increments |
| D3 | Add the same worker in another group | **Blocked**: "already assigned to <site> today" |
| D4 | Worker on Long Leave or marked Absent | Not offered in the picker |
| D5 | Manpower checklist | Required vs. assigned counts update as you add |
| D6 | Add a **Driver & Vehicle** to the group, then add a **second** one | Both listed (more than one is allowed) |
| D7 | As a non-Mechanical unit, add a driver | Creates a **request to Mechanical**, shown as pending with × |
| D8 | As Mechanical, fulfil that request | The driver then appears in the requesting group |
| D9 | Add a Tool/Equipment with quantity | Becomes a **requisition** (not issued yet); tool with limited stock refuses over-requests |
| D10 | Mark group "Out of area" | Tag appears; meals/lodging rule applies |
| D11 | Delete a group | Removed (and its workers free up) |
| D12 | Page text | No helper paragraphs |

### 7.2 Day-end entry — wages & OT

Switch to **Day-end entry**. Wage and OT rates are read-only here (they come from Master Data). Worked examples (Technician: wage 1000, Normal OT 150/hr, Odd OT 200/hr; MSW: wage 800, no OT rates):

| # | Worker / input | Expected Amount |
|---|---|---|
| E1 | Technician, full day, OT hours **0** | 1000 |
| E2 | Technician, OT **3** h (left early) | 1000 + 3×150 = **1450** |
| E3 | Technician, OT **5** h | 1000 + 5×150 = **1750** |
| E4 | Technician, OT **6** h | 1000 + 750 + 1×200 = **1950** |
| E5 | Technician, OT **7** h | 1000 + 750 + 2×200 = **2150** |
| E6 | Technician, OT **8** h | 1000 + 750 + 3×200 = **2350** |
| E6b | Technician, OT **9** h | 1000 + 750 + 4×200 = **2550** |
| E7 | Technician, **half day**, OT 5 h | 500 + 750 = **1250** |
| E8 | MSW, OT **7** h (no OT rates set) | 800 + 5×160 + 2×400 = **2400** (no rates: 5 normal hours = 1 wage, every 2 odd hours = 1 wage) |
| E9 | Worker with no wage set | Amount shows "—"; PDF footnote says "Daily wage not set for …" |
| E10 | Wage, Normal OT / hr, Odd OT / hr cells | Read-only; changing them is only possible in Master Data |
| E11 | Mark a worker **on leave** (⏸) | Excluded from working count and expense |
| E12 | "Manpower Expense" total | Equals the sum of the rows' Amounts |
| E13 | Edit a worker dispatched here from another unit | Pay fields are editable **only by their own unit's head**, not by the receiving unit |

### 7.3 Ad-hoc moves (worker worked at a different site)

Setup: Unit A group has the Technician (wage 1000). Unit B has its own group, with Unit B head logged in elsewhere.

| # | Steps | Expected |
|---|---|---|
| T1 | As head A, Day-end → click **↪** on the worker → choose B's group → **8** hours → Send | Worker's row in A shows **0 h** and "8 h sent to <B site> (awaiting acceptance)"; A's expense for them = 0 |
| T2 | As head B | The worker is in B's group marked "Sent here from <A> — awaiting acceptance"; **Accept / Reject** shown; B's expense still 0 |
| T3 | Head B clicks **Accept** | B's row Hours 8 h, Amount 1000; A's still 0. Total across sites = 1000 |
| T4 | Repeat with **5** hours to B | A keeps **3 h** (Amount 375), B gets **5 h** (Amount 625); total 1000 |
| T5 | Head B clicks **Reject** | B's row disappears; A's share returns to the previous value |
| T6 | Head A cancels a pending send (× on B's row if visible, or reject by B) | Share returns to A |
| T7 | Try sending more hours than the row has left | Send stays disabled / refused |
| T8 | Try sending the worker to a group that already has that worker | Refused |
| T9 | Send as a user who is head of **both** groups (or Admin/Director) | Auto-accepted straight away |
| T10 | Roster PDF and Daily Work Report PDF | Worker appears **only** in sites with an accepted share; Section A expense per site uses the share |
| T11 | Weekly expense report | Per-site totals use the split; the worker's total across sites = 1 day's wage |
| T12 | Publish the roster, then try ↪ | Blocked: "Roster is published and locked" |
| T13 | Remove the planned row that had sent shares | Moved lines to other groups are cleaned up too |
| T14 | Duplicate the plan to another day | Only the original plan carries over, not the ad-hoc moves |

### 7.4 Tools & Store (Tool Requisitions page, Store head)

| # | Steps | Expected |
|---|---|---|
| S1 | Open Tool Requisitions as Store head | Lists every requisition from Work Distribution, filter "Open" by default |
| S2 | Issue a quantity **less** than requested | Status → Issued; used quantity = issued − returned |
| S3 | Issue more than requested | Refused |
| S4 | Record a return, then "Reopen", then "Undo issue" | Each step works and quantities update |
| S5 | Issue a limited-stock tool beyond availability | Refused with "Only N available" |
| S6 | **Issue without a requisition**: pick date, group, tool, qty → Issue | A new line appears already **Issued** against that group, even though nobody planned it; works on a published roster too |
| S7 | Issue the same tool to the same group again | Refused: already issued, adjust in the table |
| S8 | Costing | Materials expense = used quantity × rate |

---

## 8. Manpower Requisitions

| # | Steps | Expected |
|---|---|---|
| R1 | Unit A creates a requisition to Unit B for "Carpenter ×2" | Visible to Unit B's head |
| R2 | Unit B fulfils it by picking workers | Workers appear in Unit A's group labelled "from Unit B" |
| R3 | Pick a worker already assigned today | Blocked with their current site shown |
| R4 | Pick an Absent/Leave worker | Not offered |
| R5 | Delete a fulfilled line | Worker is released |
| R6 | Page text | No "one group holds only one driver" style helper text |

---

## 9. Work Report & PDFs

| # | Steps | Expected |
|---|---|---|
| X1 | Open Work Report for a day | Sections: HR expenditure (A), PIU (B), General admin, Inventory Expense (D), Capital/Material (E) |
| X2 | Inventory Expense | Rows **Mess expenditure** and **Fuel** with Head Count / Amount / Rate; Rate = Amount ÷ Head Count |
| X3 | Enter Fuel amount | Total of Section D includes Fuel; shown in the PDF |
| X4 | As non-Admin, edit Inventory Expense | Refused (Admin only) |
| X5 | Export the Daily Work Report PDF | Opens; section totals match the on-screen page |
| X6 | Roster/Work Distribution PDF | Groups, workers, drivers (all drivers listed), tools; "not yet assigned" and long-leave blocks at the end |
| X7 | No empty "Capital Expenditure – Vehicle/Machinery Engaged" card | Not shown |
| X8 | PDF on Render | Generates (uses Chromium on the server) — if it fails, check logs for Chromium |

---

## 10. Vehicle Engagement (Director / Mechanical head)

| # | Steps | Expected |
|---|---|---|
| V1 | Open as Mechanical head | Tabs for Engagement and Maintenance |
| V2 | Add an engagement record (date, driver/vehicle, Km/Hr, site, work) | Amount = rate × quantity; saved |
| V3 | **Site filter** → choose a site | Only that site's records; totals follow the filter |
| V4 | **Export to Excel** (with and without a site filter) | An `.xlsx` downloads: header row, rows for the filtered records, **Total** row; file named `vehicle-engagement-YYYY-MM[-site].xlsx` |
| V5 | Open the file in Excel | Columns: Date, Driver/Operator, Vehicle, Plate No., Site, Km/Hr, Rate, Amount, Work Executed |
| V6 | Open as Admin / Staff | Blocked |
| V7 | Maintenance tab: add a record with labour lines | Labour line wage defaults from the worker's daily wage |

---

## 11. Dashboard & reports

| # | Steps | Expected |
|---|---|---|
| B1 | Admin/Director → Dashboard | Expense totals by division/section/unit, with a rollup |
| B2 | A unit head → Dashboard | Only their own node(s) |
| B3 | Cross-check one day | Dashboard's labour cost for that day = sum of the Work Distribution day-end Amounts for those groups |
| B4 | Weekly expense | Matches the daily figures summed for the week |
| B5 | Admin → Attendance report | Per-person attendance counts for the chosen range |

---

## 12. Branding (Admin)

| # | Steps | Expected |
|---|---|---|
| G1 | Upload a logo/favicon, change colours | Reflected in top bar, login page, and PDFs |
| G2 | Reload / log out and in | Branding persists |

---

## 13. End-to-end day (run this once per release)

1. **Evening before:** Admin/Director creates tomorrow's Work Plan; unit heads fill Agenda 2; manpower lines entered.
2. **Morning drill:** SOD opens Daily Attendance, marks two workers Absent/Leave, saves.
3. **Distribution:** unit heads open Work Distribution — the two absent workers are **not** offered; heads add workers, a driver, and request a tool.
4. **Requisition:** Unit A requests 2 carpenters from Unit B; B fulfils.
5. **Tools:** Store head issues tools; also issues one tool without a requisition.
6. **Day-end:** heads enter OT hours; one technician worked at a second site — head A sends 4 hours, head B accepts.
7. **Check:** amounts per worker (see section 7.2/7.3), total across sites = 1 daily wage.
8. **Report:** Admin enters Mess and Fuel; opens the Daily Work Report.
9. **Publish** the plan/distribution; export both PDFs and compare totals to the screen.
10. **Vehicle Engagement:** add a record, filter by site, export to Excel.
11. **Next day:** Duplicate the plan to a new date — confirm tools come over un-issued and ad-hoc moves don't.

---

## 14. Edge cases worth trying

- Open the same distribution in two browsers as two heads and edit different groups at once — neither should overwrite the other's rows.
- Dates: set the computer to a different time zone, or pick the first/last day of a month; a date should never shift by one day in lists, PDFs or exports.
- Very long names / site names — PDFs shouldn't clip or break.
- Worker with a name containing an apostrophe or `&`.
- Delete a project/topic/tool that is already used — should be refused or soft-deactivated, not corrupt old reports.
- Enter negative or non-numeric wage/OT — refused or ignored.
- Refresh mid-edit — nothing half-saved.

---

## 15. Technical checks (for whoever maintains the code)

Run from the project folder:

```bash
npx tsc --noEmit      # type-check — must print nothing
npm run build         # production build — must finish without errors
```

After deploying to Render:

| # | Check | Expected |
|---|---|---|
| Z1 | Render → Deploys | **Live**. If it failed, open the log and read the lines above `exit code 1` |
| Z2 | Build error mentioning `next/font` / Google Fonts | Transient network failure — retry the deploy (the font should be bundled in the project if it keeps happening) |
| Z3 | Logs on startup | `prisma db push` completes; no "data loss" warning; app listens on its port |
| Z4 | Neon database idle ("connection closed") | First request after a long idle may fail — retry; repeated failures mean restart the Render service |
| Z5 | Database backup | Neon dashboard → confirm point-in-time restore/backups are available before major changes |
| Z6 | Secrets | The database password was shared in chat earlier — rotate it in Neon and update `DATABASE_URL` on Render |

---

## 16. Added in the BuildFlow update

| # | Steps | Expected |
|---|---|---|
| B1 | Sign in to **VCSC-2** | Green logo on login, sidebar, PDFs and browser tab; name reads **Vajra BuildFlow** |
| B2 | Sign in to **VCSC-1** | Brown logo everywhere instead |
| B3 | Manpower Requisitions → open **Filter by day** | Calendar opens on top of the cards below it, not behind them |
| B4 | Work Plan → **Duplicate to another date** → untick some entries → Duplicate | New plan has only the ticked entries; only their Work Distribution groups (with workers/tools) come across |
| B5 | Work Plan / Work Distribution / Work Report → **Preview** | PDF opens in a viewer inside the page; **Download** saves it; Esc or × closes |
| B6 | Day-end → ↪ on a worker → enter **hours worked here** = 3 (of 8) → Send | 5 h goes to the other site; this row keeps 3 h |
| B7 | Worker Reservations → reserve one of **your own** unit's workers for tomorrow | Status **Booked** immediately |
| B8 | Reserve **another unit's** worker | Status **Awaiting approval**; that unit's head sees it under "Requests waiting for your answer" |
| B9 | Other head clicks **Accept** | Status Booked; on that day the worker appears under "Reserved for this unit today" in your Work Distribution picker |
| B10 | A third unit tries to add that worker on that day | Shown as "Reserved by another unit"; adding is refused |
| B11 | Try reserving a worker who is already reserved that day | Refused with "already reserved for …" |
| B12 | Work Distribution → **Unassigned workers** panel | Count of your units' workers not placed in any group (leave/absent excluded); expands to names by unit |
