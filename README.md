# Steel Plant Stock & Payment Management System

A web application for a steel plant or induction-furnace office with two jobs:

1. **Stock management**: materials, stock inward and outward, adjustments, current stock, the stock ledger and weighted-average valuation.
2. **Payment management**: supplier payments against purchase invoices, partial payments, outstanding balances and printable receipts.

Supplier records and purchase records exist only to support those two jobs. Posting a purchase adds its stock and records the amount payable, in one step.

**Stack:** React 19 + Vite, Tailwind CSS 4, React Router, React Hook Form + Zod, Recharts, and Lucide icons. The backend is Node.js + Express 5 with JWT auth, password hashing and MySQL.

---

**Moving to the factory server PC?** Follow [SERVER-SETUP.md](SERVER-SETUP.md): it covers installing, moving the data, phones, Cloudflare and Tally, step by step.

## 1. Requirements

| Tool | Version | Check |
|---|---|---|
| Node.js | 20 or newer (tested on 24) | `node --version` |
| MySQL or MariaDB | MySQL 8+ or MariaDB 10.4+ | `mysql --version` |

**On Windows with XAMPP:** start **MySQL** from the XAMPP Control Panel. XAMPP's MariaDB works as is, and its `root` user has no password by default.

## 2. Setup (first time)

Run these from the project folder.

**1. Create your settings file.** Copy the example and edit it:

```powershell
Copy-Item .env.example .env
```

In `.env`, set at least:

- `DB_ROOT_USER` / `DB_ROOT_PASSWORD`: a MySQL admin account. It's used only to create the database and the app's own MySQL user.
- `DB_PASSWORD`: a long random password for the app's MySQL user `steel_app`.
- `JWT_SECRET`: at least 32 random characters. You can generate one with:
  ```powershell
  node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
  ```
- `ADMIN_USERNAME` / `ADMIN_PASSWORD`: your first login.

**2. Install the packages:**

```powershell
npm --prefix server install
```

```powershell
npm --prefix client install
```

**3. Create the database.** This makes the tables, the app's MySQL user (data rights only), the admin login, the 6 material categories and the 21 stock items from the plant's stock list:

```powershell
npm --prefix server run db:init
```

**4. Optional demo data.** This adds 5 suppliers, 10 purchases, issues, an adjustment, payments and two demo logins: `store` (Worker) and `manager` (Manager). Both use `DEMO_PASSWORD` from `.env`.

```powershell
npm --prefix server run db:demo
```

Skip this step for a real plant. To start again from empty, run `npm --prefix server run db:init -- --reset`. **This deletes all data.**

**5. Add logins.** Create one login per person. The password is generated, saved in `.env` as `<USERNAME>_PASSWORD`, and never printed:

```powershell
npm --prefix server run user:add -- WORKER store.worker "Store Worker"
```

Give the password to that person; they can change it after signing in. An admin can also add people, change roles and reset passwords in **Settings → Users**.

**Updating an older copy.** If your database was made before the expense tracker, run this once. It keeps all data, adds the expense and labour salary tables, and turns Storekeepers into Workers and Accountants into Managers:

```powershell
npm --prefix server run db:migrate
```

## 3. Run

Open two terminals.

```powershell
npm --prefix server run dev
```

```powershell
npm --prefix client run dev
```

Then open **http://localhost:5173** and log in. The client sends `/api` requests to the server on port 5000.

**For office use (the office computer serves PCs and phones):**

1. Build the screens (again after every update):

   ```powershell
   npm --prefix client run build
   ```

2. Make MySQL and the app start by themselves, hidden, whenever you log in to this computer. Add `-- --start` to start them now as well:

   ```powershell
   npm --prefix server run app:autostart
   ```

   This adds "Sunrise Multi Steel MySQL" and "Sunrise Multi Steel app" to Windows Task Scheduler. The app writes its messages to `server/logs/app.log`. After an update (new code from GitHub), build the screens again and run `npm --prefix server run app:autostart -- --restart`. To undo auto-start: `npm --prefix server run app:autostart -- --remove`.

3. Open **https://localhost:5443** on this computer. Phones use `https://<this computer's Wi-Fi address>:5443` (see below).

To run it by hand instead, use `npm --prefix server start`. Change every value in `.env` before going live.

## Phones

Workers can use their Android phones on the plant Wi-Fi: Goods received with **Take photo**, Stock out, Add expense. Forms stack into one column on a phone, and the Save button stays in reach. On the Wi-Fi, phones talk straight to the office computer.

**From another place** (the factory, the owner at home): set up a Cloudflare Tunnel, see [CLOUDFLARE.md](CLOUDFLARE.md). Everyone then opens one internet address, and the data still lives only on the office computer. Phones need no certificate that way.

**Why there is a certificate.** Phones only allow the camera on secure (`https://`) pages. The app makes its own certificate authority, "Sunrise Multi Steel local CA", the first time it starts in office mode. Each phone trusts it **once**. The app then issues itself a certificate for this computer's current addresses, renews it before it expires, and replaces it within a minute when the Wi-Fi address changes, for example when a laptop moves from the office to the plant. Phones never need to be set up again. The CA's private key stays in `server/certs` on this computer and is not in git. Back up that folder, or every phone has to be set up again after a reinstall.

**Set up a phone (about 2 minutes, once per phone):**

1. On the office computer: **Settings → Phones** (Admin or Manager) shows a QR code.
2. Connect the phone to the **same Wi-Fi**, then scan the QR code with its camera. It opens `http://<address>:5080/phone`.
3. Follow the page: **Download certificate**, then in Android Settings search **CA certificate** → Install anyway → pick `sunrise-ca.crt`. Android may ask for a screen lock first.
4. Tap **Open Sunrise app**, log in, then Chrome **⋮ → Add to Home screen**. A long press on the Sunrise icon offers Goods received, Stock out and Add expense directly.

**Once on the office computer:**

- The Wi-Fi must be a **Private** network in Windows: Settings → Network & internet → Wi-Fi → the network → Private.
- Allow the app through Windows Firewall. Run this in PowerShell as administrator:

  ```powershell
  New-NetFirewallRule -DisplayName "Sunrise Multi Steel app" -Direction Inbound -Protocol TCP -LocalPort 5443,5080 -Action Allow -Profile Private
  ```

- Ask whoever manages the router to give this computer a fixed address ("DHCP reservation"), so the phones' home-screen icon always finds it.

**If a phone shows "Your connection is not private",** the certificate is missing or was installed under "VPN & app user" or "Wi-Fi" instead of "CA certificate". **If the page doesn't open at all,** the phone is on mobile data or another Wi-Fi, or the firewall rule above is missing. When the computer can't be reached, the home-screen app shows "Can't reach the Sunrise computer" with a Try again button.

Ports: `HTTPS_PORT` (5443) and `HTTP_PORT` (5080) in `.env`. The http port only serves the setup page and the certificate, and sends everything else to https.

## Tally

Purchase bills, supplier payments, expenses and labour payments can go into TallyPrime by themselves, and a cancel in the app cancels the voucher in Tally. A small helper on the Tally PC asks the app for new entries and passes them to Tally on that PC, so Tally's port is never opened to the network. Set it up under **Settings → Tally**; the full guide, and what to check on a test company first, is in [TALLY.md](TALLY.md).

## Backups

**Instant copy after every entry.** A few seconds after anything is saved (an entry, a bill photo, a cancel, a setting), the app copies the whole database again and brings the bill files up to date. The copy goes to `C:\Sunrise-Backups\latest\steel_plant_latest.sql.gz`, and to the same place on the USB drive when it is plugged in. Each new copy replaces the last one, but only once it is complete and written to the disk, so a power cut in the middle never leaves you without a copy. It takes about a second. **Settings → Backups** shows when it was last updated. The instant copy runs only in the office app (`npm start` / autostart), never in tests.

Because the instant copy also copies a mistake (a wrong deletion is saved like any entry), the evening copies below keep one dated copy a day to go back to.

**Evening copy.** Every evening at 19:00 the computer makes a copy of the database and all bill photos/PDFs. If the computer is off at 19:00, the copy is made as soon as it is next switched on. It waits up to 15 minutes for MySQL to start.

**Where the copies go:**

- `C:\Sunrise-Backups` on this computer (`BACKUP_DIR`). Database copies from the last 30 days are kept, and the newest 7 are never deleted.
- The **USB drive named `SUNRISE-BKP`** (`BACKUP_USB_LABEL`), whatever drive letter it gets. C: and D: on this computer are the same physical disk, so **only the USB copy survives a disk failure**. To prepare a drive: plug it in, right-click it in File Explorer → **Rename** → `SUNRISE-BKP`, and leave it plugged in.

The phone certificates (`server/certs`) are copied too, so phones keep working after a reinstall.

**Each copy is checked.** After the copy is made it is loaded into a scratch database (`steel_plant_backup_check`), and every table's rows are compared with the live data. A copy that can't be restored is reported as **Failed**.

**See the results:** **Settings → Backups** (Admin) lists every run and has a **Back up now** button. The Admin's dashboard shows a warning when the last backup failed, when there has been no backup for 2 days, or when the USB drive was missing. Every run is also written to `C:\Sunrise-Backups\backup-log.txt`.

**Set up on a new computer (once):**

```powershell
npm --prefix server run backup:schedule
```

Add `-- 20:30` for another time, or `-- --remove` to stop the schedule. It shows in Windows **Task Scheduler** as "Sunrise Multi Steel backup". Run a backup by hand with `npm --prefix server run backup`.

**Bring data back (restore):**

1. Stop the app.
2. List the copies. The instant copy, with everything up to the last entry, is shown first:

   ```powershell
   npm --prefix server run db:restore
   ```

3. Restore one. This replaces all current data with that copy. The current data is saved first as `before-restore_<date>.sql.gz`, so a wrong restore can be undone:

   ```powershell
   npm --prefix server run db:restore -- "E:\Sunrise-Backups\database\steel_plant_2026-12-11_1900.sql.gz" --yes
   ```

   For the instant copy, use `C:\Sunrise-Backups\latest\steel_plant_latest.sql.gz` (or the one on the USB drive). Missing bill files are copied back from the `uploads` folder next to that `database` or `latest` folder.
4. Start the app again.

## 4. Tests

```powershell
npm --prefix server test
```

The tests use a separate database, `steel_plant_test`, which they recreate on every run, so your data is never touched. They check the acceptance criteria end to end over the real API:

- Login, and role permissions on every restricted API.
- Opening stock, and stock changing exactly once per purchase, with KG ↔ MT conversion.
- Weighted-average outward value, refusal of negative stock, and two simultaneous issues that can't both take the last stock.
- Adjustments keep the before and after balance and need an Admin or Manager approver.
- The ledger and current stock agree.
- Partial payments, overpayment refused, double-click protection, opening-balance payments, and payment cancellation.
- Dashboard totals equal report totals, and every one of the 28 reports runs.
- Billets: billets out can never be more than the stock of that size (exact to the kilogram), billets that already went out can't be un-made, cancelled entries stop counting, and only a Manager or Admin cancels.
- Labour salary: daily and monthly pay worked out exactly, advances cut once, one salary per person per month, workers kept out.
- Expenses: duplicates and unlisted types refused, "Other expense" needs a note, only a Manager or Admin cancels, cancelled expenses never count.
- Expense types: a worker adds a new type and uses it at once; only a Manager or Admin deactivates one, after which it is refused.
- Backup: the copy restores with every row, bill files are copied once, old copies are pruned while the newest 7 stay.
- Bill files: photos and PDFs are checked by their content (a renamed text file is refused), the 10 MB limit holds, only logged-in users can open them, and only a Manager or Admin removes them.
- A purchase can't be cancelled while payments are applied or after its stock has been issued.
- Tally (`tally.test.js`): the real helper and app against a stand-in TallyPrime that refuses unbalanced vouchers and unknown names. Bills, payments, expenses and labour arrive once each with the right GST split and units; a lost answer never makes a second voucher; cancels cancel; a missing name holds the entry with the reason; nothing is sent while the company is closed or before the start date; workers can't see it.

---

## 5. Menu

The menu has nine entries. Related pages sit as tabs at the top of each one.

| Menu | Tabs |
|---|---|
| Dashboard | — |
| Stock | Current stock · Stock in and out · Adjustments · Stock ledger · Materials |
| Billets | Billet stock · Made and out |
| Purchases | Purchase bills · Suppliers |
| Payments | Supplier dues · Pay supplier · Payment history |
| Expenses | One list with **Add expense** and **Expense types** buttons |
| Labour salary | Salary and advances · Labourers (Admin and Manager only) |
| Reports | Stock reports · Purchase reports · Payment reports · Expense reports |
| Settings | Company settings · Users · Phones · Backups · Tally |

Each role sees only the entries and tabs it may use. Every table has one **Download** button for Excel, PDF and print.

## 6. How the numbers work

**Money and quantities are exact.** MySQL stores everything as `DECIMAL`. The server calculates with whole-number arithmetic (`server/src/utils/decimal.js`) and never uses floating point. The browser uses the same file to preview totals, but the server always recalculates and ignores totals sent by the browser.

**One entry per delivery:**

- When goods arrive from a supplier, the worker enters them once, with **Goods received**: the supplier, the bill number and the items. That single entry adds the stock and records the amount owed.
- There is no separate "stock in" for supplier goods, so a delivery can't be counted twice. The only other way stock comes in is **Return to store**, for unused material coming back from a department. A return has no supplier and no rate, and comes back at the average cost.

**Stock:**

- The `stock_transactions` table is the ledger and the source of truth. Every stock change writes one row there and updates the material's cached balance in the same database transaction, while holding a lock on the material's row.
- Current stock = opening + inward − outward ± adjustments.
- Units: each material has a base unit. KG and MT convert (1 MT = 1,000 KG). Litre and Nos never convert.
- Valuation is weighted average. Inward stock adds its value and recalculates the average cost. Outward stock leaves at the average cost; issuing the last of a material takes its whole remaining value, so no rounding is left behind. Purchased stock is valued before GST.
- Negative stock is refused unless an admin turns on **Settings → Company settings → Allow negative stock**.
- If a material has opening stock, no entry can be dated before the day it was counted.

**Payables:**

- A purchase's value is its grand total. A payment is money paid against purchases. A payment's amount always equals the sum of its allocations, so nothing is counted twice.
- Outstanding = opening payable + posted purchases − active payments. Opening balances are stored separately, so they are never counted as purchases.
- Each payment is split across invoices (or the opening balance), and no allocation may be more than what is still due. Invoice status is Unpaid, Partially paid or Paid.

**Corrections and audit:**

- Nothing posted is ever deleted.
- Cancelling a direct inward or outward entry posts a reversal row and keeps the original.
- Cancelling a purchase reverses its stock. This only works when no payments are applied and the stock is still in the store.
- Cancelling a payment keeps it, marked as cancelled, and returns its amount to the invoices.
- Every cancellation needs a reason. Cancellations, adjustments, postings and user changes are all written to `audit_logs`.

**Expenses:**

- An expense is money spent on running the plant that never becomes stock: electricity, furnace and refractory consumption, CCM consumption, maintenance and repair, gas and fuel, water, laboratory.
- Anyone who enters expenses can add a new type, like a new category or material in Stock: use **Add a new type** under "Spent on" in the form, or the **Expense types** button. A Manager or Admin deactivates a type that is no longer needed; past expenses keep it. **Other expense** is always offered too, and then needs a note saying what it was.
- Stock materials are never expenses. They come in once with Goods received. Material taken from the store for the furnace, CCM or laboratory is already counted as stock out, so use those expense types only for things bought and used straight away. Freight on a supplier's bill goes in that bill's other charges.
- Wrong expenses are cancelled with a reason, never deleted, and stop counting in every total.
- There is no profit figure: sales are not recorded in this software.

**Billets:**

- Billets are the plant's finished product. They are kept per **size** (for example 100 x 100 mm) in **MT and pieces**. Anyone can add a size under **Billets → Billet sizes**, with the billets of that size already in the yard as its opening stock.
- **Billets made** adds stock. **Billets out** takes it away; only the date, size, weight and pieces are recorded (no party or vehicle). The form shows what is in the yard and the average kg per billet, so typing mistakes stand out.
- Billet stock is never typed in: it is always opening + made − out, counting only entries that are not cancelled. Billets out can never be more than the stock of that size, in MT or in pieces.
- Wrong entries are cancelled by a Manager or Admin, with a reason. A "made" entry can't be cancelled once those billets have gone out; cancel the "out" entry first. A size with billets in stock can't be hidden.
- The dashboard shows billet stock, made today, out today and made this month. **Reports → Stock reports** has billets made and out day-wise and month-wise.

**Labour salary:**

- Each labourer is paid a **daily wage** or a **monthly salary**. At month end you type the days worked (half days allowed).
- Daily wage: rate × days. Monthly salary: salary × days ÷ days in that month, so a full month is exactly the salary.
- Extra (overtime or bonus) is added; advances given earlier are cut. The advance cut can never be more than the pending advance or the salary earned.
- Pending advance is always worked out from the entries, never typed in. Each person can be paid only one salary per month; to correct it, cancel it and pay again.
- An advance that has already been cut from a salary can't be cancelled until that salary is cancelled.
- Changing someone's rate affects only salaries paid after the change.

**Bill photos and PDFs:**

- On **Goods received**, attach the supplier's bill with **Upload from computer** (photo or PDF) or **Take photo** (live camera). More can be added later on the purchase page.
- Every photo opens in **Check the photo** before it is kept. **Clear text** (the default) brightens and sharpens the letters; **Black & white scan** removes shadows and uneven light; **Original** keeps it as taken. Turn buttons fix sideways photos. A blurred photo gets a warning to retake it, because no filter can bring back text the camera did not catch.
- The cleanup runs in the browser, so only the finished picture (usually under 1 MB) is uploaded.
- The live camera needs a secure page: `localhost`, or `https://` on the network. On a phone opening the app over plain `http://`, **Take photo** opens the phone's own camera instead, and the photo still goes through Check the photo.
- Files are kept in `server/uploads` (or `UPLOAD_DIR`) under random names, and are not in git. **Back up this folder together with the database.**
- Up to 10 files of 10 MB each per purchase. Only a Manager or Admin removes a file; the purchase itself never changes.

**Double submission:**

- Each form sends a request id, and the server ignores a second submit with the same id.
- A supplier's invoice number can be posted only once.

## 7. Roles

| Role | Can do |
|---|---|
| Admin | The owner. Everything, including users, categories, settings and cancelling purchases and payments |
| Manager | Runs the plant: all stock work, billets (and cancelling wrong billet entries), suppliers, paying suppliers, expenses and all reports. Approves adjustments and cancels wrong stock entries and expenses. Pays labour salaries and advances |
| Worker | Store and gate: goods received, stock out, billets made and out, return to store, adjustments (a Manager approves), materials, expenses, stock and purchase reports. Sees rates and values, but not supplier payments or labour salaries |

The server checks permissions on every API (`server/src/config/permissions.js`). The client reads the same list to hide menus.

## 8. Project structure

```
client/                 React app (Vite)
  src/components/       Table, dropdowns, dialogs, document layout
  src/features/         dashboard, stock, suppliers, purchases, payments, reports
  src/pages/            login, users, settings
  src/hooks/ services/ utils/
server/                 Express API
  src/routes/           every endpoint and its permission
  src/controllers/      input validation → service
  src/services/         business rules and SQL (stock, purchases, payments, reports, ...)
  src/validators/       Zod schemas for every request body
  src/config/           env, DB pool, permissions
  src/scripts/          db:init, db:demo, db:migrate, user:add, backup, db:restore, backup:schedule
  uploads/              bill photos and PDFs (not in git; back it up)
  certs/                this computer's HTTPS certificates (not in git; back it up)
  logs/                 app.log when started at log-on
  test/                 decimal, end-to-end workflow and Tally tests
tally-helper/           the small program for the Tally PC (see TALLY.md)
database/schema.sql     tables, keys, constraints, indexes
database/seed.sql       the plant's stock items (codes, names, categories)
.env.example            every setting, with comments
```

## 9. Known limits

- **Credit notes and supplier returns** aren't built. To correct a purchase that has no payments and whose stock is still in the store, cancel it and post it again.
- **Advance payments** (paying before an invoice exists) are refused. Every payment must be applied to an invoice or the opening balance.
- **Opening stock** is fixed once a material is created. Correct it with a stock adjustment.
- **PDF exports** show amounts as plain figures under an "(INR)" heading, because the PDF's built-in font has no rupee sign. Excel and printed pages show ₹.
- **Logging out** removes the login from that browser only. A copied login token stays valid until it expires (`JWT_EXPIRES`, 10 hours by default). Deactivating a user blocks them at once.
