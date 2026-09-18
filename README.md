# Vajra Builders — Work Plan System

Replaces the Google Drive–based Daily Work Plan workflow with a real web app:
role-based filling (SOD fills attendees, unit/section heads fill their own
Daily Work Distribution row, anyone can add Other Discussion/Announcement
items), and one-click **Export PDF** that reproduces the original template
layout.

Built to run anywhere via Docker — your own server if you have one, or any
cloud host, without changing a line of code.

---

## 1. How the org-chart logic works (read this first)

Your organogram is stored as a tree in the database: **Division → Section →
Unit** (R&D Lead's units skip the Section layer, exactly as drawn).

Each node can have a **head** (a user). The rule you described is implemented
in `src/lib/org.ts`:

> A unit head fills their unit's row in Agenda 2. If a unit has no head, its
> section head fills it instead. If the section also has no head, it falls
> back to the division head.

This is resolved automatically — nobody has to remember who covers what.
Set heads from the **Org Chart & Heads** page (Admin/Director only).

## 2. What's built vs. what's next

**Built now:** Daily Work Plan — meeting info, attendees, all 4 agenda
sections (Drivers/Operators, Work Distribution, Other Discussions,
Announcements), publish/lock, PDF export, org chart + head management,
branding settings, login with roles (Admin, Director, Staff).

**Not built yet (by your choice, to ship this first):** Daily Work Report.
The data model is intentionally structured (`SectionEntry`, `OrgNode`) so a
second `DailyReport` model can reuse the same org-node/permission logic
later — ask me to add it once the Work Plan side is in daily use.

---

## 3. Local development

Requires Node 20+ and a Postgres database.

```bash
cp .env.example .env          # then edit .env — set NEXTAUTH_SECRET at minimum
npm install
npm run prisma:generate
npm run prisma:push           # creates tables from prisma/schema.prisma
npm run prisma:seed           # loads your org chart + creates the first Admin login
npm run dev                   # http://localhost:3000
```

First login: whatever you set `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` to
in `.env` (defaults: `it.officer@vajrabuilders.bt` / `ChangeMe@123` — **change
this password after first login**, there's no self-service reset yet; ask
Admin to recreate the user with a new password via `/api/users` for now).

---

## 4. Deploying — Option A: your own server

If you confirm you have a server (even a modest Linux VM/VPS is enough):

```bash
# On the server, with Docker + Docker Compose installed:
git clone <this repo>          # or copy the folder over via scp
cd vajra-workplan-system
cp .env.example .env
nano .env                      # set DB_PASSWORD, NEXTAUTH_SECRET, NEXTAUTH_URL, admin login

docker compose build
docker compose up -d db
sleep 5

# One-time: create tables + load org chart + first Admin login
docker compose run --rm app npm run db:setup

docker compose up -d
```

Visit `http://<server-ip>:3000`. Put it behind nginx/Caddy with a domain and
HTTPS when you're ready — that's a reverse-proxy config change only, nothing
in the app needs to change.

**Applying schema changes later** (e.g. after adding Daily Work Report):

```bash
docker compose run --rm app npm run prisma:push
docker compose up -d --build
```

## 5. Deploying — Option B: cloud hosting (if no server)

Any host that runs Docker containers works unchanged (Render, Railway,
Fly.io, a DigitalOcean/AWS/Azure VM, etc.). General shape:

1. Push this folder to a private GitHub repo.
2. Create a managed Postgres database on the host — copy its connection
   string into `DATABASE_URL`.
3. Create a web service from the repo, using the included `Dockerfile`
   (most hosts auto-detect it).
4. Set environment variables: `DATABASE_URL`, `NEXTAUTH_URL` (the URL the
   host gives you), `NEXTAUTH_SECRET`, `SEED_ADMIN_EMAIL`,
   `SEED_ADMIN_PASSWORD`.
5. Nothing else to run manually — the container's start command applies the
   schema (`prisma db push`) and seeds the org chart/first Admin login on
   every boot, both safe to repeat. If a schema change would ever lose data,
   the container will fail to start instead of applying it silently; use the
   host's shell to run `npx prisma db push --accept-data-loss` yourself once
   you've confirmed that's really what you want.

Since you're unsure yet which you'll use — this is exactly why everything
here is Dockerized: the same image works on both, so you can decide later
without rebuilding anything.

---

## 6. Updating the logo / favicon

A placeholder logo (green "VB" mark) is already in place so nothing is
broken. To use your real logo:

1. Replace `public/branding/logo.png` (used in the sidebar and on the PDF
   header) and `public/branding/favicon.ico` (browser tab icon) with your
   actual files — keep the same filenames.
2. Self-hosted: since `docker-compose.yml` mounts `./public/branding` into
   the container, just replace the files on the server and refresh — no
   rebuild needed.
3. Cloud: replace the files in the repo and redeploy.

Company name (shown on the PDF header) and the 6 brand colors are editable
from **Branding** in the app (Admin only) — they're already pre-loaded with
your palette (Emerald Green `#2E7D32`, Dark Brown `#3B2618`, Dark Forest
`#1E4F22`, Soft Clay `#6A4B33`, Warm Gold `#C79341`, Neutral Sand `#D9C9B8`).

---

## 7. Day-to-day usage

1. **Director/Admin** opens a new Work Plan for the day (date, time, venue,
   assigns that day's SOD).
2. **SOD** fills Attendees, and Agenda 1 (Drivers/Operators) if relevant.
3. **Each unit/section head** goes to that Work Plan and adds their entry
   under Agenda 2 — the form only offers them the units/sections they're
   actually responsible for (including any unheaded units that fall back to
   them).
4. **Anyone** can add items under Agenda 3 (Other Discussions) and Agenda 4
   (Announcements).
5. **SOD/Director/Admin** clicks **Publish & Lock** once the meeting is
   done — this freezes the plan (Admin/Director can reopen it if a
   correction is needed).
6. **Export PDF** any time — draft or published — for printing/sharing,
   in the same layout as your current Word template.

---

## 8. Folder structure

```
vajra-workplan-system/
├── Dockerfile, docker-compose.yml, .env.example
├── prisma/
│   ├── schema.prisma      # data model — org tree, work plans, entries, branding
│   └── seed.ts            # loads your organogram + first Admin login
├── public/branding/       # logo.png, favicon.ico
└── src/
    ├── app/
    │   ├── login/                       # sign-in page
    │   ├── work-plans/                  # list, new, [id] detail/edit
    │   ├── org/                         # org chart + head assignment
    │   ├── settings/branding/           # logo/colors admin page
    │   └── api/
    │       ├── auth/[...nextauth]/      # login
    │       ├── org/                     # tree, my-nodes, nodes/[id]/head
    │       ├── users/                   # list/create users
    │       ├── settings/branding/       # branding get/patch
    │       └── work-plans/              # CRUD, attendees, entries, publish, pdf
    ├── components/                      # Sidebar, Providers
    └── lib/
        ├── auth.ts                      # NextAuth config
        ├── prisma.ts                    # DB client
        ├── org.ts                       # head-resolution & permission logic
        └── pdf-template.ts              # HTML template rendered to PDF
```

---

## 9. Known gaps to close before wider rollout

- No self-service "forgot password" flow yet (Admin resets manually).
- User creation is via `POST /api/users` only — no admin UI page yet for
  adding staff; happy to add one if useful, or you can call it directly.
- Visibility of the work-plan list is currently "any signed-in staff can see
  all plans" — tell me if certain sections/divisions should only see their
  own, and I'll scope it.
