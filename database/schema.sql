-- Steel Plant Stock & Payment Management System
-- MySQL 8 / MariaDB 10.4+. All money and quantities are DECIMAL.
-- Run: mysql -u root -p < database/schema.sql

CREATE DATABASE IF NOT EXISTS steel_plant CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE steel_plant;

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS link_status, link_passes, tally_sync, tally_names, tally_settings, billet_entries, billet_sizes, backup_runs, audit_logs, purchase_files, labour_payments, labourers, expenses, expense_types, payment_allocations, payments, supplier_opening_balances,
  stock_adjustments, stock_transactions, purchase_items, purchases, suppliers, materials,
  material_categories, doc_sequences, company_settings, users;
SET FOREIGN_KEY_CHECKS = 1;

-- Roles are a fixed list; what each role may do lives in server/src/config/permissions.js
CREATE TABLE users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  role          ENUM('ADMIN','MANAGER','WORKER') NOT NULL,
  is_active     TINYINT(1) NOT NULL DEFAULT 1,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE company_settings (
  id                   TINYINT PRIMARY KEY DEFAULT 1,
  company_name         VARCHAR(150) NOT NULL DEFAULT 'Sunrise Multi Steel Pvt. Ltd.',
  address              VARCHAR(500) NULL,
  phone                VARCHAR(30)  NULL,
  email                VARCHAR(100) NULL,
  gst_number           VARCHAR(20)  NULL,
  allow_negative_stock TINYINT(1) NOT NULL DEFAULT 0,
  payment_modes        TEXT NOT NULL,   -- JSON array of labels
  payment_accounts     TEXT NOT NULL,   -- JSON array of bank/cash account labels
  departments          TEXT NOT NULL,   -- JSON array of issue-to labels
  locations            TEXT NOT NULL,   -- JSON array; empty array = locations off
  updated_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CHECK (id = 1)
);

-- Gap-free document numbers per prefix and year, taken under a row lock
CREATE TABLE doc_sequences (
  prefix   VARCHAR(10) NOT NULL,
  year     SMALLINT    NOT NULL,
  next_val INT         NOT NULL DEFAULT 1,
  PRIMARY KEY (prefix, year)
);

CREATE TABLE material_categories (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(80) NOT NULL UNIQUE,
  is_active  TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- current_stock / stock_value / avg_cost are a cache of stock_transactions,
-- updated in the same DB transaction as every ledger row.
CREATE TABLE materials (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  code              VARCHAR(30)  NOT NULL UNIQUE,
  name              VARCHAR(120) NOT NULL UNIQUE,
  category_id       INT NOT NULL,
  description       VARCHAR(500) NULL,
  base_unit         ENUM('KG','MT','Litre','Nos') NOT NULL,
  opening_stock     DECIMAL(18,4) NOT NULL DEFAULT 0,
  opening_date      DATE NOT NULL,                 -- date the opening stock was counted
  min_stock         DECIMAL(18,4) NOT NULL DEFAULT 0,
  default_rate      DECIMAL(14,2) NOT NULL DEFAULT 0,
  current_stock     DECIMAL(18,4) NOT NULL DEFAULT 0,
  stock_value       DECIMAL(16,2) NOT NULL DEFAULT 0,
  avg_cost          DECIMAL(16,4) NOT NULL DEFAULT 0,
  is_active         TINYINT(1) NOT NULL DEFAULT 1,
  created_by        INT NOT NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CHECK (opening_stock >= 0 AND min_stock >= 0 AND default_rate >= 0),
  FOREIGN KEY (category_id) REFERENCES material_categories(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  INDEX idx_materials_category (category_id)
);

CREATE TABLE suppliers (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  code           VARCHAR(30)  NOT NULL UNIQUE,
  name           VARCHAR(150) NOT NULL,
  contact_person VARCHAR(100) NULL,
  phone          VARCHAR(30)  NULL,
  email          VARCHAR(100) NULL,
  address        VARCHAR(500) NULL,
  gst_number     VARCHAR(20)  NULL,
  payment_terms  VARCHAR(100) NULL,
  notes          VARCHAR(500) NULL,
  is_active      TINYINT(1) NOT NULL DEFAULT 1,
  created_by     INT NOT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by) REFERENCES users(id),
  INDEX idx_suppliers_name (name)
);

-- Opening payable is kept apart from purchases so it is never counted as a purchase.
CREATE TABLE supplier_opening_balances (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  supplier_id INT NOT NULL UNIQUE,
  amount      DECIMAL(16,2) NOT NULL,
  paid_amount DECIMAL(16,2) NOT NULL DEFAULT 0,
  as_of_date  DATE NOT NULL,
  created_by  INT NOT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (amount >= 0 AND paid_amount >= 0 AND paid_amount <= amount),
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE purchases (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  purchase_no         VARCHAR(30) NOT NULL UNIQUE,
  purchase_date       DATE NOT NULL,
  supplier_id         INT NOT NULL,
  supplier_invoice_no VARCHAR(50) NOT NULL,
  subtotal            DECIMAL(16,2) NOT NULL,   -- sum of line amounts before discount
  discount_amount     DECIMAL(16,2) NOT NULL DEFAULT 0,
  gst_amount          DECIMAL(16,2) NOT NULL DEFAULT 0,
  other_charges       DECIMAL(16,2) NOT NULL DEFAULT 0,
  grand_total         DECIMAL(16,2) NOT NULL,
  amount_paid         DECIMAL(16,2) NOT NULL DEFAULT 0,  -- cache of active allocations
  status              ENUM('UNPAID','PARTIAL','PAID','CANCELLED') NOT NULL DEFAULT 'UNPAID',
  notes               VARCHAR(500) NULL,
  request_id          CHAR(36) NULL UNIQUE,     -- blocks double submission
  created_by          INT NOT NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_by        INT NULL,
  cancelled_at        DATETIME NULL,
  cancel_reason       VARCHAR(300) NULL,
  -- The invoice number while the purchase counts; NULL once cancelled, so a cancelled bill can be entered again correctly.
  active_invoice_no   VARCHAR(50) AS (CASE WHEN status <> 'CANCELLED' THEN supplier_invoice_no END) PERSISTENT,
  CHECK (grand_total >= 0 AND amount_paid >= 0 AND amount_paid <= grand_total),
  UNIQUE KEY uq_supplier_invoice (supplier_id, active_invoice_no),
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (cancelled_by) REFERENCES users(id),
  INDEX idx_purchases_date (purchase_date),
  INDEX idx_purchases_status (status)
);

CREATE TABLE purchase_items (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  purchase_id      INT NOT NULL,
  material_id      INT NOT NULL,
  quantity         DECIMAL(18,3) NOT NULL,   -- as entered
  unit             ENUM('KG','MT','Litre','Nos') NOT NULL,
  rate             DECIMAL(14,2) NOT NULL,   -- per entered unit
  discount_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
  gst_percent      DECIMAL(5,2) NOT NULL DEFAULT 0,
  amount           DECIMAL(16,2) NOT NULL,   -- quantity x rate
  discount_amount  DECIMAL(16,2) NOT NULL DEFAULT 0,
  taxable_amount   DECIMAL(16,2) NOT NULL,   -- goes into stock value
  gst_amount       DECIMAL(16,2) NOT NULL DEFAULT 0,
  line_total       DECIMAL(16,2) NOT NULL,
  CHECK (quantity > 0 AND rate >= 0),
  FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  INDEX idx_pitems_material (material_id)
);

-- The stock ledger: the single source of truth for quantities and value.
-- Every row stores quantities in the material's base unit plus what the user entered.
CREATE TABLE stock_transactions (
  id               BIGINT AUTO_INCREMENT PRIMARY KEY,
  txn_no           VARCHAR(30) NOT NULL UNIQUE,
  txn_date         DATE NOT NULL,
  txn_type         ENUM('OPENING','INWARD','PURCHASE','OUTWARD','ADJUSTMENT','REVERSAL') NOT NULL,
  material_id      INT NOT NULL,
  entry_qty        DECIMAL(18,3) NOT NULL,
  entry_unit       ENUM('KG','MT','Litre','Nos') NOT NULL,
  entry_rate       DECIMAL(14,2) NULL,
  qty_in           DECIMAL(18,4) NOT NULL DEFAULT 0,
  qty_out          DECIMAL(18,4) NOT NULL DEFAULT 0,
  value_in         DECIMAL(16,2) NOT NULL DEFAULT 0,
  value_out        DECIMAL(16,2) NOT NULL DEFAULT 0,
  balance_qty      DECIMAL(18,4) NOT NULL,
  balance_value    DECIMAL(16,2) NOT NULL,
  supplier_id      INT NULL,
  purchase_id      INT NULL,
  adjustment_id    INT NULL,
  reversal_of      BIGINT NULL,
  reference_no     VARCHAR(50) NULL,   -- supplier invoice no / issue slip no
  issued_to        VARCHAR(100) NULL,
  purpose          VARCHAR(200) NULL,
  location         VARCHAR(80) NULL,
  remarks          VARCHAR(500) NULL,
  status           ENUM('ACTIVE','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  request_id       CHAR(36) NULL UNIQUE,
  created_by       INT NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (qty_in >= 0 AND qty_out >= 0 AND value_in >= 0 AND value_out >= 0),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  FOREIGN KEY (reversal_of) REFERENCES stock_transactions(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  INDEX idx_st_material_date (material_id, txn_date, id),
  INDEX idx_st_date (txn_date),
  INDEX idx_st_type (txn_type)
);

CREATE TABLE stock_adjustments (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  adjustment_no  VARCHAR(30) NOT NULL UNIQUE,
  adj_date       DATE NOT NULL,
  material_id    INT NOT NULL,
  system_stock   DECIMAL(18,4) NOT NULL,   -- balance before the correction
  physical_stock DECIMAL(18,4) NOT NULL,
  difference     DECIMAL(18,4) NOT NULL,   -- physical - system
  value_change   DECIMAL(16,2) NOT NULL,   -- signed
  reason         VARCHAR(300) NOT NULL,
  approved_by    INT NOT NULL,
  request_id     CHAR(36) NULL UNIQUE,
  created_by     INT NOT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (physical_stock >= 0),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (approved_by) REFERENCES users(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

ALTER TABLE stock_transactions
  ADD CONSTRAINT fk_st_adjustment FOREIGN KEY (adjustment_id) REFERENCES stock_adjustments(id);

CREATE TABLE payments (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  payment_no     VARCHAR(30) NOT NULL UNIQUE,
  payment_date   DATE NOT NULL,
  supplier_id    INT NOT NULL,
  amount         DECIMAL(16,2) NOT NULL,   -- always equals the sum of its allocations
  payment_mode   VARCHAR(40) NOT NULL,
  account        VARCHAR(80) NULL,
  reference_no   VARCHAR(80) NULL,
  cheque_no      VARCHAR(30) NULL,
  notes          VARCHAR(500) NULL,
  status         ENUM('ACTIVE','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  request_id     CHAR(36) NULL UNIQUE,
  created_by     INT NOT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_by   INT NULL,
  cancelled_at   DATETIME NULL,
  cancel_reason  VARCHAR(300) NULL,
  CHECK (amount > 0),
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (cancelled_by) REFERENCES users(id),
  INDEX idx_payments_date (payment_date),
  INDEX idx_payments_supplier (supplier_id)
);

-- Each allocation applies part of a payment to one invoice or to the opening balance.
-- Allocations are never deleted; a cancelled payment's allocations stop counting.
CREATE TABLE payment_allocations (
  id                 INT AUTO_INCREMENT PRIMARY KEY,
  payment_id         INT NOT NULL,
  purchase_id        INT NULL,
  opening_balance_id INT NULL,
  amount             DECIMAL(16,2) NOT NULL,
  CHECK (amount > 0),
  CHECK ((purchase_id IS NULL) <> (opening_balance_id IS NULL)),
  FOREIGN KEY (payment_id) REFERENCES payments(id),
  FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  FOREIGN KEY (opening_balance_id) REFERENCES supplier_opening_balances(id),
  INDEX idx_alloc_purchase (purchase_id)
);

-- Billets: the plant's finished product, kept per size in MT and pieces.
CREATE TABLE billet_sizes (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(40) NOT NULL UNIQUE,   -- e.g. 100 x 100 mm
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Every billet movement. Stock of a size = OPENING + MADE - OUT, counting ACTIVE rows only.
CREATE TABLE billet_entries (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  entry_no       VARCHAR(30) NOT NULL UNIQUE,
  entry_type     ENUM('OPENING','MADE','OUT') NOT NULL,
  entry_date     DATE NOT NULL,
  size_id        INT NOT NULL,
  weight_mt      DECIMAL(14,3) NOT NULL,
  pieces         INT NOT NULL,
  note           VARCHAR(300) NULL,
  status         ENUM('ACTIVE','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  request_id     CHAR(36) NULL UNIQUE,
  created_by     INT NOT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_by   INT NULL,
  cancelled_at   DATETIME NULL,
  cancel_reason  VARCHAR(300) NULL,
  CHECK (weight_mt > 0 AND pieces > 0),
  FOREIGN KEY (size_id) REFERENCES billet_sizes(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (cancelled_by) REFERENCES users(id),
  INDEX idx_billet_entries_date (entry_date),
  INDEX idx_billet_entries_size (size_id, status)
);

-- One row per backup run (npm run backup). Shown in Settings > Backups.
CREATE TABLE backup_runs (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  started_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at   DATETIME NULL,
  status        ENUM('RUNNING','OK','WARNING','FAILED') NOT NULL,
  db_file       VARCHAR(255) NULL,
  db_bytes      BIGINT NULL,
  files_copied  INT NOT NULL DEFAULT 0,
  usb_path      VARCHAR(255) NULL,           -- NULL when the USB drive was not plugged in
  message       VARCHAR(500) NOT NULL,
  INDEX idx_backup_runs_started (started_at)
);

-- Photos or PDFs of a supplier's bill. The file itself is kept on the server disk (UPLOAD_DIR);
-- this table records which purchase it belongs to.
CREATE TABLE purchase_files (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  purchase_id  INT NOT NULL,
  file_name    VARCHAR(150) NOT NULL,       -- name shown to people
  stored_name  VARCHAR(80)  NOT NULL UNIQUE, -- random name on disk
  mime_type    VARCHAR(40)  NOT NULL,
  size_bytes   INT NOT NULL,
  uploaded_by  INT NOT NULL,
  uploaded_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  FOREIGN KEY (uploaded_by) REFERENCES users(id),
  INDEX idx_purchase_files (purchase_id)
);

-- What money is spent on. Anyone who enters expenses may add a type; Admin or Manager deactivate old ones.
-- "Other expense" is always allowed as well and needs a note.
CREATE TABLE expense_types (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(80) NOT NULL UNIQUE,
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Plant running costs that never become stock: electricity, fuel, repairs... Stock materials are
-- never expenses: they come in through Goods received, so nothing is counted twice.
CREATE TABLE expenses (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  expense_no     VARCHAR(30) NOT NULL UNIQUE,
  expense_date   DATE NOT NULL,
  expense_type   VARCHAR(80) NOT NULL,
  amount         DECIMAL(16,2) NOT NULL,
  paid_to        VARCHAR(150) NULL,
  payment_mode   VARCHAR(40) NOT NULL,
  reference_no   VARCHAR(80) NULL,      -- bill or voucher number
  notes          VARCHAR(500) NULL,
  status         ENUM('ACTIVE','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  request_id     CHAR(36) NULL UNIQUE,
  created_by     INT NOT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_by   INT NULL,
  cancelled_at   DATETIME NULL,
  cancel_reason  VARCHAR(300) NULL,
  CHECK (amount > 0),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (cancelled_by) REFERENCES users(id),
  INDEX idx_expenses_date (expense_date),
  INDEX idx_expenses_type (expense_type)
);

-- Labour on daily wage (rate per day) or fixed monthly salary (rate per month).
CREATE TABLE labourers (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(100) NOT NULL,
  phone       VARCHAR(30)  NULL,
  work        VARCHAR(80)  NULL,          -- e.g. Furnace helper, Crane operator
  pay_type    ENUM('DAILY','MONTHLY') NOT NULL,
  rate        DECIMAL(12,2) NOT NULL,     -- per day for DAILY, per month for MONTHLY
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (rate > 0),
  UNIQUE KEY uq_labourers_name (name)
);

-- Advances and salary payments in one ledger. Pending advance of a labourer =
-- active advances - advance cut from active salaries; it is never stored, so it cannot drift.
CREATE TABLE labour_payments (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  entry_no       VARCHAR(30) NOT NULL UNIQUE,
  entry_type     ENUM('ADVANCE','SALARY') NOT NULL,
  labourer_id    INT NOT NULL,
  pay_date       DATE NOT NULL,
  salary_month   CHAR(7) NULL,               -- YYYY-MM, salary only
  days_worked    DECIMAL(4,1) NULL,          -- salary only; half days allowed
  rate           DECIMAL(12,2) NULL,         -- rate at the time of payment
  earned         DECIMAL(16,2) NOT NULL DEFAULT 0,
  extra          DECIMAL(16,2) NOT NULL DEFAULT 0,  -- overtime or bonus
  advance_cut    DECIMAL(16,2) NOT NULL DEFAULT 0,
  amount         DECIMAL(16,2) NOT NULL,     -- cash actually handed over
  payment_mode   VARCHAR(40) NOT NULL,
  notes          VARCHAR(500) NULL,
  status         ENUM('ACTIVE','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  request_id     CHAR(36) NULL UNIQUE,
  created_by     INT NOT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_by   INT NULL,
  cancelled_at   DATETIME NULL,
  cancel_reason  VARCHAR(300) NULL,
  CHECK (amount >= 0 AND earned >= 0 AND extra >= 0 AND advance_cut >= 0),
  CHECK (entry_type = 'ADVANCE' OR amount = earned + extra - advance_cut),
  FOREIGN KEY (labourer_id) REFERENCES labourers(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (cancelled_by) REFERENCES users(id),
  INDEX idx_labour_pay_date (pay_date),
  INDEX idx_labour_pay_worker (labourer_id, salary_month)
);

-- Tally link. A helper program on the PC running TallyPrime asks this app for entries to send,
-- posts them to Tally on that PC and reports back. Which entries still need sending is worked out
-- from the entries themselves (they are only ever added or cancelled), so nothing is queued here.
CREATE TABLE tally_settings (
  id                 TINYINT PRIMARY KEY DEFAULT 1,
  enabled            TINYINT(1) NOT NULL DEFAULT 0,
  company_name       VARCHAR(150) NULL,          -- exactly as in Tally
  start_date         DATE NULL,                  -- entries dated before this are never sent
  purchase_mode      ENUM('items','accounts') NOT NULL DEFAULT 'items',
  config             TEXT NOT NULL,              -- JSON: ledger names, voucher types, units, godown
  helper_code_hash   CHAR(64) NULL,              -- sha256 of the helper's code; the code itself is shown once
  helper_seen_at     DATETIME NULL,
  helper_info        TEXT NULL,                  -- JSON: helper version, Tally reachable, last error
  tally_companies    TEXT NULL,                  -- JSON: companies open in Tally, as last seen
  tally_names        MEDIUMTEXT NULL,            -- JSON: ledgers, stock items, units, godowns, voucher types
  names_at           DATETIME NULL,
  names_wanted       TINYINT(1) NOT NULL DEFAULT 1,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CHECK (id = 1)
);

-- What Tally calls our suppliers, materials, expense types, payment modes/accounts and labourers.
-- No row = the same name as in this app (or the default ledger in tally_settings).
CREATE TABLE tally_names (
  kind        ENUM('supplier','material','expense_type','payment_mode','account','labourer') NOT NULL,
  ref         VARCHAR(100) NOT NULL,             -- the id (supplier, material, labourer) or the name
  tally_name  VARCHAR(150) NOT NULL,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (kind, ref)
);

-- One row per entry and action once it has been handed to the helper.
CREATE TABLE tally_sync (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  doc_type      ENUM('purchase','payment','expense','labour') NOT NULL,
  doc_id        INT NOT NULL,
  action        ENUM('create','cancel') NOT NULL,
  state         ENUM('SENDING','SENT','FAILED','BY_HAND') NOT NULL,
  attempts      INT NOT NULL DEFAULT 0,
  lease_until   DATETIME NULL,                   -- SENDING: hand it out again after this
  next_try_at   DATETIME NULL,                   -- FAILED: try again from this time
  last_error    VARCHAR(1000) NULL,
  tally_vch_id  VARCHAR(40) NULL,
  unsure        TINYINT(1) NOT NULL DEFAULT 0,   -- handed to the helper, no clear answer yet: ask Tally before sending again
  tally_no      VARCHAR(60) NULL,                -- Tally's own voucher number, type and date (Tally numbers vouchers itself)
  tally_type    VARCHAR(100) NULL,
  tally_date    DATE NULL,
  request_xml   MEDIUMTEXT NULL,
  response_xml  MEDIUMTEXT NULL,
  sent_at       DATETIME NULL,
  done_by       INT NULL,                        -- BY_HAND: who marked it
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tally_sync (doc_type, doc_id, action),
  FOREIGN KEY (done_by) REFERENCES users(id)
);

-- The link to Unit 2 (rolling mill), for the owner: see server/src/services/linkService.js.
-- Each one-time switch pass, so a copied switch link can't be opened twice.
CREATE TABLE link_passes (
  jti       CHAR(36) PRIMARY KEY,
  used_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- The other unit's summary as last seen, so the owner sees "last seen 10:42" when it can't be reached.
CREATE TABLE link_status (
  id         TINYINT PRIMARY KEY DEFAULT 1,
  summary    MEDIUMTEXT NULL,
  seen_at    DATETIME NULL,
  tried_at   DATETIME NULL,
  error      VARCHAR(300) NULL,
  CHECK (id = 1)
);

CREATE TABLE audit_logs (
  id         BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT NULL,
  action     VARCHAR(50) NOT NULL,
  entity     VARCHAR(50) NOT NULL,
  entity_id  VARCHAR(40) NULL,
  details    TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_audit_entity (entity, entity_id)
);

-- Required base data: settings row and default categories.
INSERT INTO company_settings (id, company_name, payment_modes, payment_accounts, departments, locations)
VALUES (1, 'Sunrise Multi Steel Pvt. Ltd.',
  '["Cash","Bank Transfer","UPI","Cheque"]',
  '["Cash in hand","Main bank account"]',
  '["Melting Shop","CCM","Maintenance","Electrical","Laboratory"]',
  '[]');

INSERT INTO expense_types (name) VALUES
  ('Electricity'),('Furnace & refractory consumption'),('CCM consumption'),('Maintenance & repair'),
  ('Gas & fuel'),('Water'),('Laboratory');

INSERT INTO material_categories (name) VALUES
  ('MS SCRAP RAW MATERIALS'),('OTHER RAW MATERIALS'),('OTHER SCRAP'),
  ('Furnace Consumables'),('Furnace Stores'),('Laboratory Consumables');

INSERT INTO tally_settings (id, config) VALUES (1, '{}');
INSERT INTO link_status (id) VALUES (1);
