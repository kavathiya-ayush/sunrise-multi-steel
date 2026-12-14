# Tally link

Purchase bills, supplier payments, expenses and labour payments entered in the Sunrise app go into **TallyPrime** by themselves. A cancel in the app cancels the voucher in Tally. Nobody types an entry twice.

## How it works

```
 Factory / office phones and PCs          Office PC (Sunrise app + MySQL)              Tally PC
 ───────────────────────────────          ───────────────────────────────              ───────────────────────────────
 Worker enters a bill  ──────────────▶    Saved in MySQL, as now.
                                          The entry now "waits for Tally".
                                                      ▲    │                            Sunrise Tally helper
                                                      │    │  every 30 s:               (sunrise-tally-helper.mjs)
                                                      │    └─ "anything for Tally?" ◀── asks over HTTPS ─┐
                                                      │       answer: ready-made XML                     │
                                                      │                                       posts it to TallyPrime
                                                      │                                       on http://localhost:9000
                                                      └──── Tally's answer ◀─────────────── reports back ┘
```

- **The helper only makes outgoing calls.** Tally's port 9000 stays inside the Tally PC. Nothing is opened on the router or the firewall. The helper reaches the app at the same address phones use: the Cloudflare internet address, or the office Wi-Fi address.
- **Either PC can be off.** Entries wait in the app until the Tally PC and TallyPrime are both on and the company is open, then go across in date order. Nothing is lost if the internet drops halfway.
- **Tally keeps its own numbers.** TallyPrime numbers vouchers itself (Purchase 1, 2, 3 ...), so every voucher's narration starts with the app's number, for example *PUR-2026-00012 from the Sunrise app. Supplier bill SM/101*. That is how the app finds the voucher again. **Do not change the start of these narrations in Tally.**
- **No duplicates, twice over.** If the answer to a send is lost (the internet drops at the wrong moment), the app first asks Tally whether it has a voucher with that number, and only sends it again if Tally does not. And every voucher carries the app's own ID (`SUNRISE-PURCHASE-12`): Tally updates the voucher it has when the same ID comes again, instead of adding a second.
- **Cancels find Tally's voucher first.** The app looks the voucher up by its narration, then cancels it by Tally's own internal ID (MasterID), which points at exactly one voucher.
- **Never connect a test copy of the app to the real company.** A test copy numbers its entries from 1 again, so its IDs would match, and overwrite, real vouchers. Try things on a copy of the company instead (see below).
- **All Tally knowledge lives in the app.** The helper is a messenger. Changing a ledger name, the GST layout or the voucher type needs no change on the Tally PC.
- **Payments go after their bills.** A supplier payment waits until every bill it pays is in Tally, so Tally can set it against them.
- **Nothing is sent until the names match.** Before sending, the app compares every ledger, stock item, unit, godown and voucher type with the lists it read from Tally. If one is missing, the entry waits with a message such as *Tally has no ledger "Water"*, instead of Tally making a wrong entry or a new ledger.

## What goes to Tally

| In the app | Voucher in Tally | Debit | Credit |
|---|---|---|---|
| Purchase bill | Purchase (item invoice, or accounting invoice if chosen) | Purchase ledger with each item, quantity and rate; CGST + SGST, or IGST; other charges | Supplier, with a new bill reference = supplier's bill no. |
| Supplier payment | Payment | Supplier, against the bills it pays (opening balance: on account) | Cash or bank |
| Expense | Payment | The expense ledger (Electricity, Diesel, ...) | Cash or bank |
| Labour advance | Payment | Labour advance ledger | Cash or bank |
| Labour salary | Payment (Journal when the whole salary was cut from the advance) | Salary ledger: earned + extra | Advance ledger: advance cut; cash or bank: amount paid |
| Cancel of any of these | The same voucher is cancelled (it stays in Tally, marked cancelled) | | |

- **GST:** the first two digits of the two GST numbers (ours in Company settings, the supplier's) decide: same state → CGST + SGST at half the rate each, otherwise IGST. If a GST number is missing, the setting "When a GST number is missing" decides. A ledger name may contain `{rate}`, e.g. `Input CGST {rate}%` becomes `Input CGST 9%`.
- **Quantities** go in the stock item's own unit: 2,500 KG of scrap kept in MT goes as 2.5 MT at the matching rate.
- **Cash or bank:** a payment's account (under Names, "Bank and cash accounts") wins, then its payment mode, then the Cash ledger for modes with "cash" in their name, otherwise the Bank ledger.
- **Only entries from the start date on** are sent. Older ones are assumed to be in Tally already.
- Billets, stock issues and adjustments stay in the app. They are plant records, not accounts.

## Setting it up

**In the app (Settings → Tally, Admin or Manager):**

1. **Settings:** the company name exactly as Tally shows it, the start date (for example the first day of next month), and the ledger names the accountant uses. Leave "Send entries to Tally" off for now.
2. **Connect the Tally PC:** download the helper and make a code. The code is shown once.

**On the Tally PC (once, about 10 minutes):**

1. In TallyPrime press **F1 (Help) → Settings → Connectivity**. Set **TallyPrime acts as** to **Server** (or Both) and the **port** to **9000**. Restart TallyPrime and open the company.
2. Install Node.js, in PowerShell:

   ```powershell
   winget install OpenJS.NodeJS.LTS
   ```

3. Make a folder such as `C:\Sunrise-Tally`, put `sunrise-tally-helper.mjs` in it, open PowerShell in that folder and run the two lines the app shows, for example:

   ```powershell
   node sunrise-tally-helper.mjs setup https://app.your-domain.com sts_xxxxxxxx
   ```

   ```powershell
   node sunrise-tally-helper.mjs install
   ```

   `setup` saves the address and code in `config.json` and checks both the app and Tally. `install` makes it start hidden whenever someone logs in to that PC. Its messages go to `helper.log` in the same folder.

**Back in the app:**

3. **Names:** the app reads Tally's ledgers and stock items within a minute. Fix every row marked *Not in Tally*: pick the Tally name from the list, or create the ledger in Tally and press **Read from Tally again**. Use **Only ones to fix** to see just those.
4. Switch **Send entries to Tally** on.
5. **Entries** shows each entry's state: *Waiting*, *In Tally*, *On hold* (a name is missing in Tally, or a payment waits for its bill), *Refused by Tally* (with Tally's reason). **Retry** sends it again after you fix the cause. **Done by hand** marks one you entered in Tally yourself, so it is never sent (delete Tally's parked copy of a refused one first, see Troubleshooting).

**Other helper settings:**
- `--tally http://localhost:9001` if TallyPrime uses another port.
- On the office Wi-Fi address (`https://192.168.x.x:5443`) instead of Cloudflare: download the certificate from `http://192.168.x.x:5080/sunrise-ca.crt` (the one phones install) into the helper's folder and add `--ca sunrise-ca.crt`.
- If Cloudflare Access (one-time PIN) protects the app: in the Cloudflare dashboard, **Access → Service credentials → Service tokens → Create**, add a policy *Service Auth* for that token on the Sunrise application, then add `--cf-id <Client ID> --cf-secret <Client Secret>` to `setup`. Keep the secret private.
- A new code (Settings → Tally → Make a new code) stops the old one at once. Run `setup` again with the new one; the helper already running picks it up by itself.
- `node sunrise-tally-helper.mjs check` tests the connection once. `uninstall` stops it starting by itself.

## Check on a test company first

The automatic tests run the real app and the real helper against a stand-in Tally that checks every voucher balances, every name exists, and that a lost answer does not make a second voucher. The link was also tried on a real TallyPrime 7.2 (Educational mode): a purchase bill with items and GST, a payment against that bill, an expense, a labour advance and a salary all went in, a missing ledger held its entry, a lost answer was looked up instead of sent twice, two cancels hit exactly the right vouchers, and Tally's own refusals were shown. They cannot prove that your TallyPrime release and company accept every detail. Before switching on for the real company, the accountant should try it on a **copy of the company** (Tally: back up the company, restore it under a test name, and use that name in Settings) and check what follows. Entries sent during the test went only to the test company and count as done. So when you switch, set the **start date** to a day after the last entry sent during the test: earlier entries are never sent, and the accountant enters them in the real company by hand, as today.

Check:

1. **A purchase bill:** items, quantities, rates, GST amounts and the bill reference look as the accountant would enter them. If Tally refuses "inventory" vouchers, choose **Accounting invoice**.
2. **A lost answer:** pick an expense that is In Tally and make the app unsure about it by running this on the office PC (in the MySQL console, with its number from Entries):
   `UPDATE steel_plant.tally_sync SET state = 'FAILED', unsure = 1, next_try_at = NOW() WHERE doc_type = 'expense' AND doc_id = <id> AND action = 'create';`
   Within a minute it shows In Tally again, with the note *Found in Tally*. Tally's Day Book must still show it once.
3. **A cancel:** cancel an expense in the app. In Tally the voucher should show as cancelled, not deleted.
4. **Bill-by-bill:** a supplier payment shows against the right bill in the supplier's outstanding report. If suppliers in Tally do not keep bill-wise balances, switch **Bill-by-bill references** off.
5. **GST:** one supplier in Gujarat and one outside, to see CGST + SGST and IGST.

## Troubleshooting

| You see | Do this |
|---|---|
| Helper "not heard from" | The Tally PC is off, logged out, or offline. Log in; the helper starts by itself. Check `helper.log`. |
| TallyPrime "not open, with its server on" | Open TallyPrime; check F1 → Settings → Connectivity (Server, port 9000). |
| Company "not open in Tally" | Open that company, or fix the name in Settings to match Tally exactly. |
| *On hold* | The reason says what is missing. A name: Settings → Tally → Names, choose the Tally name, or create it in Tally and press Read from Tally again. "Waits for bill ...": that bill goes first; fix the bill and the payment follows. |
| *Refused by Tally* | Read Tally's reason in the Entries list or under Details, fix it in Tally or in Names, then Retry. Tally keeps a refused voucher parked under **Data → All Exceptions → Import** (Gateway of Tally shows *(e) Data exceptions exist*). Retry completes that same parked voucher, so no second copy is made. If you enter the entry in Tally by hand instead, first delete the parked one there (open it in that list, Alt+D), then press **Done by hand**. |
| *Refused*: "Not found in Tally, so it cannot be cancelled there" | Someone deleted the voucher in Tally, or changed the start of its narration. Cancel it in Tally by hand, then press **Done by hand**. |
| *Refused*: "Voucher date is missing" | TallyPrime in **Educational mode** (no licence) only takes vouchers dated the 1st, 2nd or 31st of a month. A licensed Tally takes every date. |
| "its security certificate is not trusted" in `helper.log` | The helper uses the office Wi-Fi address without the certificate. Run `setup` again with `--ca sunrise-ca.crt` (see Other helper settings). |
| "This Tally helper is not connected" in `helper.log` | Someone made a new code. Run `setup` again with it; the running helper picks it up within a minute. |

## For developers

- Server: `server/src/services/tally/xml.js` builds and reads Tally XML (no database). `server/src/services/tallyService.js` holds the queue, names and settings. Routes are under `/api/tally`; the helper uses only `/api/tally/helper/work` and `/api/tally/helper/results`, with its code (only its SHA-256 is stored).
- What still has to go to Tally is worked out from the entries and the `tally_sync` table, which has one row per voucher sent (create or cancel), so nothing can fall out of a queue. A row handed to the helper is reserved for 3 minutes and marked `unsure` until Tally's answer arrives; an unsure row is looked up in Tally (a `find:` request, matched on the narration) before it is sent again. A cancel always looks the voucher up first, stores its MasterID (`tally_vch_id`) with Tally's number, type and date, and cancels by MasterID. On a real TallyPrime 7.2, a cancel by voucher number hit the wrong voucher (it ignored the type), while a MasterID that does not exist is refused. Tally ignores our voucher number and never exports our REMOTEID, but matches the REMOTEID on import (the same voucher again is altered, not added). Before the ledger names have been read from Tally, nothing is sent. `tally-helper/pretend-tally.mjs` is a stand-in Tally for trying the link without TallyPrime: `node tally-helper/pretend-tally.mjs 9090` and open http://localhost:9090 for its Day Book. A refused voucher waits 2, 4, 8 … up to 60 minutes between tries.
- Tables: `tally_settings`, `tally_names`, `tally_sync` (`npm --prefix server run db:migrate` adds them to an existing database).
- Tests: `server/test/tally.test.js`.
