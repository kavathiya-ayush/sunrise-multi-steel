# Setting up the factory server PC

This guide moves the Sunrise app to the main server PC at the factory and connects TallyPrime. Do the parts in order. Plan about **2 hours**, plus 20 minutes for Cloudflare.

**Three computers are involved:**

| Computer | What runs on it |
|---|---|
| **Server PC** (factory) | The Sunrise app and its MySQL database. Phones and office PCs use it. It does **not** need Tally. |
| **Tally PC** (where the accountant works) | Licensed TallyPrime and the small Sunrise Tally helper. |
| **Old PC** (the one used until now) | Gives its data to the server PC, then stops running the app. |

The server PC and the Tally PC can be the same computer. Then do Part 5 on that computer too.

---

## Before you start

**Server PC:**

- Windows 10 or 11, at least 8 GB of memory, always on.
- Settings → System → Power → **Screen and sleep: Never** when plugged in. A sleeping PC means nobody can save entries.
- A Windows login that is used every day. The app starts when this login signs in. After a power cut or a Windows update, someone must sign in once; everything else starts by itself.
- An empty **USB drive** for backups (any size over 16 GB).
- Internet for the installs.

**Bring from the old PC** on a USB drive (Part 1 says how):

- the `.env` file,
- the `server\certs` folder,
- the latest backup with the bill photos.

---

## Part 1. On the old PC: take the data out

1. Close every Sunrise window on PCs and phones, so no one saves an entry during the move.
2. Make a fresh, checked backup. In the project folder, in PowerShell:

   ```powershell
   npm --prefix server run backup
   ```

   It must end with the backup **checked**. It writes to `C:\Sunrise-Backups`.
3. Copy these to a USB drive, in a folder named `Sunrise-move`:
   - the whole `C:\Sunrise-Backups` folder (it holds `latest\steel_plant_latest.sql.gz` and the `uploads` with all bill photos),
   - the file `.env` from the project folder,
   - the folder `server\certs` from the project folder.

   **Keep this USB drive safe.** `.env` holds the passwords and `certs` holds the key the phones trust.

4. Stop the app on the old PC, so nobody saves entries there after the move:

   ```powershell
   npm --prefix server run app:autostart -- --remove
   ```

   ```powershell
   npm --prefix server run backup:schedule -- --remove
   ```

   Then restart the old PC (this stops the app that is still running). If Cloudflare was set up on the old PC, leave it for now; Part 4 moves it.

---

## Part 2. On the server PC: install the programs

Open **PowerShell as administrator** (Start → type PowerShell → Run as administrator).

1. **Node.js:**

   ```powershell
   winget install OpenJS.NodeJS.LTS
   ```

2. **Git** (to download the app and its updates):

   ```powershell
   winget install Git.Git
   ```

3. **XAMPP** (for MySQL): download it from **apachefriends.org**, run the installer, and keep the folder `C:\xampp`. Only **MySQL** is needed; Apache, PHP and the rest can be unticked. Do not start MySQL from the XAMPP Control Panel at log-on; the app starts it.

4. **Close PowerShell and open a new one** (normal, not administrator), so it finds the new programs. Check:

   ```powershell
   node --version
   ```

   ```powershell
   git --version
   ```

   Node must show v20 or newer.

---

## Part 3. On the server PC: install the app

All commands from here run in a **normal** PowerShell.

1. **Download the app** into `C:\Sunrise`:

   ```powershell
   git clone https://github.com/kavathiya-ayush/sunrise-multi-steel.git C:\Sunrise
   ```

   ```powershell
   cd C:\Sunrise
   ```

2. **Put back the settings and certificates.** Copy from the USB drive's `Sunrise-move` folder:
   - `.env` into `C:\Sunrise`,
   - the `certs` folder into `C:\Sunrise\server` (so it is `C:\Sunrise\server\certs`),
   - the `Sunrise-Backups` folder to `C:\Sunrise-Backups`.

   Open `C:\Sunrise\.env` in Notepad and check `DB_ROOT_USER` and `DB_ROOT_PASSWORD`: a new XAMPP has user `root` with an **empty** password (`DB_ROOT_PASSWORD=`). Leave everything else as it is.

3. **Start MySQL once** for the setup: open the XAMPP Control Panel and press **Start** next to MySQL.

4. **Install the app's packages** (a few minutes each):

   ```powershell
   npm --prefix server install
   ```

   ```powershell
   npm --prefix client install
   ```

5. **Create the database**, then **load the data from the old PC**:

   ```powershell
   npm --prefix server run db:init
   ```

   ```powershell
   npm --prefix server run db:restore -- "C:\Sunrise-Backups\latest\steel_plant_latest.sql.gz" --yes
   ```

   ```powershell
   npm --prefix server run db:migrate
   ```

   The restore brings back every entry, login and setting, and copies the bill photos back from `C:\Sunrise-Backups\uploads`. Everyone keeps their own password.

6. **Build the screens:**

   ```powershell
   npm --prefix client run build
   ```

7. **Make it start by itself.** First press **Stop** next to MySQL in the XAMPP Control Panel and close the panel. Then:

   ```powershell
   npm --prefix server run app:autostart -- --start
   ```

   This starts MySQL and the app now, and at every log-on, hidden.

8. **Check it:** open **https://localhost:5443** in Chrome or Edge and log in with your usual login. Open Purchases, Payments and the dashboard: the numbers must match the old PC. Open one purchase with a bill photo and check the photo opens.

9. **Backups:**
   - Name the USB drive for backups: plug it in, File Explorer → right-click the drive → **Rename** → `SUNRISE-BKP`. Leave it plugged in.
   - Turn on the evening backup:

     ```powershell
     npm --prefix server run backup:schedule
     ```

   - In the app, **Settings → Backups → Back up now**. It must show **OK** with the USB drive.

10. **Let phones and office PCs in.** Run this in PowerShell **as administrator**:

    ```powershell
    New-NetFirewallRule -DisplayName "Sunrise Multi Steel app" -Direction Inbound -Protocol TCP -LocalPort 5443,5080 -Action Allow -Profile Private
    ```

    And make the factory Wi-Fi a **Private** network: Settings → Network & internet → Wi-Fi (or Ethernet) → the network → **Private network**.

11. **Fixed address.** Ask whoever manages the factory router to give the server PC a fixed address (a "DHCP reservation"). Write the address down, for example `192.168.1.50`.

12. **Phones.** Because the `certs` folder came from the old PC, phones that were set up before still trust the server PC. They only need the new address:
    - On the server PC, **Settings → Phones** shows a QR code. On each phone (on the factory Wi-Fi), scan it, **skip** the certificate step, tap **Open Sunrise app**, log in, and **Add to Home screen**. Remove the old icon.
    - A new phone does all the steps on that page, including the certificate. See the Phones part of the [README](README.md#phones).

13. **Office PCs** open `https://<server address>:5443`, for example `https://192.168.1.50:5443`. If a PC shows a certificate warning, open `http://<server address>:5080/phone` on it, download the certificate, double-click it → Install Certificate → Local Machine → **Trusted Root Certification Authorities**.

---

## Part 4. Cloudflare: use the app from outside the factory

Skip this part if everyone uses the app only on the factory Wi-Fi.

- **First time:** follow [CLOUDFLARE.md](CLOUDFLARE.md) on the server PC.
- **Already set up on the old PC:** the tunnel moves with one command.
  1. On the **old PC**, in PowerShell as administrator: `cloudflared service uninstall`.
  2. On the **server PC**, in PowerShell as administrator: `winget install --id Cloudflare.cloudflared`.
  3. In the Cloudflare dashboard, Zero Trust → Networks → Tunnels → `sunrise` → **Configure**. Choose Windows and run the `cloudflared.exe service install ...` command it shows, on the server PC.
  4. The public hostname (`localhost:5443`, No TLS Verify on) stays as it was.
  5. Check that `PUBLIC_URL` is in `C:\Sunrise\.env` (it came with the file), then restart the app:

     ```powershell
     npm --prefix server run app:autostart -- --restart
     ```

**Check:** on a phone with Wi-Fi off, open the internet address and log in.

---

## Part 5. Tally: send entries to TallyPrime

The full description is in [TALLY.md](TALLY.md). Short version:

**What Tally needs:** a **licensed** TallyPrime. Without a licence (Educational mode), Tally only accepts vouchers dated the 1st, 2nd or 31st of a month; every other entry is refused with *Voucher date is missing*. The server PC needs no Tally.

**Which address the helper uses:**

| Tally PC is | Helper address | Extra |
|---|---|---|
| On the factory Wi-Fi/network | `https://<server address>:5443` | the Sunrise certificate (step 4 below) |
| Somewhere else (another office) | the Cloudflare address from Part 4 | nothing; if Cloudflare Access is on, a service token (see TALLY.md) |

### 5a. In the app (on any PC, as Admin or Manager)

1. **Settings → Tally → Status and settings:**
   - **Company name:** exactly as Tally shows it at the top of Gateway of Tally.
   - **Start date:** the first day from which entries should go to Tally, for example the first day of next month. Older entries are never sent; they must already be in Tally.
   - The ledger names the accountant uses (Purchase, Cash, Bank, CGST/SGST/IGST, ...).
   - Leave **Send entries to Tally** **off** for now.
2. **Connect the Tally PC:** press **Download helper**, then **Make a code**. Copy the two command lines it shows; the code is shown **once**.

### 5b. On the Tally PC

1. In TallyPrime: **F1 (Help) → Settings → Connectivity**: **TallyPrime acts as: Server** (or Both), **Port: 9000**. Restart TallyPrime and open the company.
2. Install Node.js in PowerShell as administrator, then close it:

   ```powershell
   winget install OpenJS.NodeJS.LTS
   ```

3. Make a folder `C:\Sunrise-Tally` and put the downloaded `sunrise-tally-helper.mjs` in it.
4. **Only if the helper uses the factory Wi-Fi address:** in Chrome on the Tally PC open `http://<server address>:5080/sunrise-ca.crt` and save the file into `C:\Sunrise-Tally`.
5. Open a normal PowerShell in that folder:

   ```powershell
   cd C:\Sunrise-Tally
   ```

   Run the **setup** line the app showed. With the factory Wi-Fi address it looks like this (your address and code):

   ```powershell
   node sunrise-tally-helper.mjs setup https://192.168.1.50:5443 sts_xxxxxxxx --ca sunrise-ca.crt
   ```

   With Cloudflare there is no `--ca`. It must end with **Tally: reachable** and **Sunrise app: connected**. If not, the message says what is wrong.
6. Make it start by itself, hidden, whenever someone signs in to this PC:

   ```powershell
   node sunrise-tally-helper.mjs install
   ```

   Its messages go to `C:\Sunrise-Tally\helper.log`.

### 5c. Back in the app: match names, then try it on a test company

1. **Settings → Tally → Names.** Within a minute the app has read Tally's ledgers and stock items. Fix every row marked **Not in Tally**: pick the right Tally name, or create the ledger in Tally and press **Read from Tally again**.
2. **Test on a copy of the company first.** In Tally, back up the company and restore it under a test name. Put the test name in Settings, switch **Send entries to Tally** on, and let the accountant check a purchase bill, a payment, an expense and a cancel, as listed in TALLY.md under *Check on a test company first*.
3. When the accountant is happy: put the **real** company name back, set the start date, and switch **Send entries to Tally** on. Entries sent during the test went only to the test company and count as done. So when you switch, set the **start date** to a day after the last entry sent during the test: earlier entries are never sent, and the accountant enters them in the real company by hand, as today.
4. **Settings → Tally → Entries** shows every entry: *In Tally*, *Waiting*, *On hold* (with the reason) or *Refused by Tally* (with Tally's reason). Fix the cause and press **Retry**.

**Two rules for the accountant:**

- Every voucher's narration starts with the app's number (*PUR-2026-00012 from the Sunrise app ...*). **Do not change that start**; the app uses it to find the voucher again.
- Do not enter in Tally by hand what the app sends. If you had to, press **Done by hand** on that entry so it is never sent.
- A voucher Tally refuses is kept in Tally under **Data → All Exceptions** (Gateway shows *(e) Data exceptions exist*). Fix the reason and press **Retry** in the app; it completes that voucher. Before entering it by hand instead, delete it from that list.

---

## Part 6. Final checks

| Check | How |
|---|---|
| App starts by itself | Restart the server PC, sign in, wait 1 minute, open https://localhost:5443 |
| Phones work on Wi-Fi | Save a stock-out on a phone; it shows on the server PC |
| Internet access | A phone on mobile data opens the Cloudflare address |
| Backups | Settings → Backups: last run OK, USB drive found |
| Tally helper | Settings → Tally: helper *online*, Tally *open* |
| Tally sends | A new expense shows *In Tally* within a minute, and in Tally's Day Book |
| Old PC is stopped | Its https://localhost:5443 no longer opens |

---

## Later: updating the app

When there is a new version, on the server PC in `C:\Sunrise`:

```powershell
git pull
```

```powershell
npm --prefix server install
```

```powershell
npm --prefix client install
```

```powershell
npm --prefix server run db:migrate
```

```powershell
npm --prefix client run build
```

```powershell
npm --prefix server run app:autostart -- --restart
```

If the update changed the Tally helper, `C:\Sunrise-Tally\helper.log` on the Tally PC says *A newer helper is available*. Download it again from **Settings → Tally**, replace the file in `C:\Sunrise-Tally` on the Tally PC, and run `node sunrise-tally-helper.mjs install` there again.

## If something goes wrong

| Problem | Look at |
|---|---|
| App does not open | `C:\Sunrise\server\logs\app.log`. Is MySQL running? Task Scheduler → "Sunrise Multi Steel MySQL" and "Sunrise Multi Steel app" |
| Phones cannot reach it | Firewall rule (Part 3, step 10), Wi-Fi set to Private, phone on the factory Wi-Fi, server address unchanged |
| Data looks old | The restore used an older copy. Repeat Part 1 step 2 on the old PC and Part 3 step 5 |
| Backups fail | Settings → Backups shows why; `C:\Sunrise-Backups\backup-log.txt` |
| Tally problems | The Troubleshooting table in [TALLY.md](TALLY.md) and `C:\Sunrise-Tally\helper.log` |
