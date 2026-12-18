import { z } from 'zod';
import { UNITS } from '../utils/units.js';

// Numbers arrive as strings or numbers and stay strings, so no float ever touches them.
const decimal = (places, label = 'This value') =>
  z.union([z.string(), z.number()]).transform((v) => String(v).trim())
    .pipe(z.string().regex(new RegExp(`^\\d+(\\.\\d{1,${places}})?$`), `${label} must be a number with up to ${places} decimals`));
const positive = (places, label) => decimal(places, label).refine((v) => Number(v) > 0, `${label} must be more than zero`);
const percent = decimal(2, 'Percent').refine((v) => Number(v) <= 100, 'Percent cannot be more than 100');

// A real calendar date: 2026-02-30 is refused here instead of failing inside MySQL.
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid date')
  .refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'Choose a valid date');
const text = (max) => z.string().trim().max(max, `Keep this under ${max} characters`);
const optText = (max) => text(max).optional().nullable().transform((v) => v || null);
const id = z.coerce.number().int().positive('Please choose one');
const requestId = z.string().uuid().optional();
const unit = z.enum(UNITS, { message: 'Choose a unit' });

export const loginSchema = z.object({
  username: text(50).min(1, 'Enter your username'),
  password: z.string().min(1, 'Enter your password'),
});

export const userSchema = z.object({
  name: text(100).min(2, 'Enter the full name'),
  username: text(50).min(3, 'Username needs at least 3 characters').regex(/^[a-zA-Z0-9._-]+$/, 'Use letters, numbers, dot, dash or underscore'),
  role: z.enum(['ADMIN', 'MANAGER', 'WORKER']),
  password: z.string().min(8, 'Password needs at least 8 characters').optional().or(z.literal('')),
  is_active: z.boolean().optional(),
});

export const changePasswordSchema = z.object({
  current_password: z.string().min(1, 'Enter your current password'),
  new_password: z.string().min(8, 'New password needs at least 8 characters'),
});

export const categorySchema = z.object({ name: text(80).min(2, 'Enter a category name'), is_active: z.boolean().optional() });

export const materialSchema = z.object({
  code: optText(30),
  name: text(120).min(2, 'Enter the material name'),
  category_id: id,
  description: optText(500),
  base_unit: unit,
  opening_stock: decimal(3, 'Opening stock').default('0'),
  opening_date: date.optional().nullable(),
  min_stock: decimal(3, 'Minimum stock').default('0'),
  default_rate: decimal(2, 'Default rate').default('0'),
  is_active: z.boolean().optional(),
});

// Return to store: unused material coming back from a department. Goods from a supplier are
// entered only as a purchase bill, so they can never be counted twice.
export const inwardSchema = z.object({
  txn_date: date,
  material_id: id,
  quantity: positive(3, 'Quantity'),
  unit,
  returned_from: z.string().trim().min(1, 'Choose the department returning the material').max(100),
  reference_no: optText(50),
  location: optText(80),
  remarks: optText(500),
  request_id: requestId,
});

export const outwardSchema = z.object({
  txn_date: date,
  material_id: id,
  quantity: positive(3, 'Quantity'),
  unit,
  issued_to: text(100).min(1, 'Choose who the material is issued to'),
  purpose: optText(200),
  reference_no: optText(50),
  location: optText(80),
  remarks: optText(500),
  request_id: requestId,
});

export const adjustmentSchema = z.object({
  adj_date: date,
  material_id: id,
  physical_stock: decimal(3, 'Physical stock'),
  reason: text(300).min(5, 'Explain the reason in a few words'),
  approved_by: id,
  request_id: requestId,
});

export const cancelSchema = z.object({ reason: text(300).min(5, 'Explain why this is being cancelled') });

export const supplierSchema = z.object({
  code: optText(30),
  name: text(150).min(2, 'Enter the supplier name'),
  contact_person: optText(100),
  phone: optText(30),
  email: z.string().trim().email('Enter a valid email').optional().or(z.literal('')).nullable().transform((v) => v || null),
  address: optText(500),
  gst_number: optText(20),
  payment_terms: optText(100),
  notes: optText(500),
  is_active: z.boolean().optional(),
  opening_balance: decimal(2, 'Opening balance').optional().nullable(),
  opening_date: date.optional().nullable(),
});

export const purchaseSchema = z.object({
  purchase_date: date,
  supplier_id: id,
  supplier_invoice_no: text(50).min(1, 'Enter the supplier invoice number'),
  other_charges: decimal(2, 'Other charges').default('0'),
  notes: optText(500),
  request_id: requestId,
  items: z.array(z.object({
    material_id: id,
    quantity: positive(3, 'Quantity'),
    unit,
    rate: decimal(2, 'Rate'),
    discount_percent: percent.default('0'),
    gst_percent: percent.default('0'),
  })).min(1, 'Add at least one material'),
});

export const paymentSchema = z.object({
  payment_date: date,
  supplier_id: id,
  payment_mode: text(40).min(1, 'Choose a payment mode'),
  account: optText(80),
  reference_no: optText(80),
  cheque_no: optText(30),
  notes: optText(500),
  request_id: requestId,
  allocations: z.array(z.object({
    purchase_id: id.optional().nullable(),
    opening_balance: z.boolean().optional(),
    amount: positive(2, 'Payment amount'),
  }).refine((a) => Boolean(a.purchase_id) !== Boolean(a.opening_balance), 'Each amount must be for one invoice or the opening balance'))
    .min(1, 'Enter an amount against at least one invoice'),
}).refine((p) => p.payment_mode !== 'Cheque' || p.cheque_no, { message: 'Enter the cheque number', path: ['cheque_no'] });

const labelList = z.array(text(80).min(1)).max(50);
export const expenseTypeSchema = z.object({ name: text(80).min(2, 'Enter the type name'), is_active: z.boolean().optional() });

export const expenseSchema = z.object({
  expense_date: date,
  expense_type: text(80).min(1, 'Choose the expense type'),
  amount: positive(2, 'Amount'),
  paid_to: optText(150),
  payment_mode: text(40).min(1, 'Choose how it was paid'),
  reference_no: optText(80),
  notes: optText(500),
  request_id: requestId,
});

const pieces = z.coerce.number({ message: 'Enter the number of pieces' }).int('Pieces must be a whole number').positive('Pieces must be more than zero').max(10000000);

export const billetSizeSchema = z.object({
  name: text(40).min(2, 'Enter the size, for example 100 x 100 mm'),
  opening_weight_mt: decimal(3, 'Weight').optional().or(z.literal('')).transform((v) => v || null),
  opening_pieces: z.union([z.literal(''), z.null(), pieces]).optional().transform((v) => v || null),
  opening_entry_date: date.optional(),
  is_active: z.boolean().optional(),
}).refine((d) => !(d.opening_weight_mt || d.opening_pieces) || d.opening_entry_date, { message: 'Choose the date of the count', path: ['opening_entry_date'] });

export const billetEntrySchema = z.object({
  entry_type: z.enum(['MADE', 'OUT'], { message: 'Choose made or out' }),
  entry_date: date,
  size_id: id,
  weight_mt: positive(3, 'Weight'),
  pieces,
  note: optText(300),
  request_id: requestId,
});

export const labourerSchema = z.object({
  name: text(100).min(2, 'Enter the name'),
  phone: optText(30),
  work: optText(80),
  pay_type: z.enum(['DAILY', 'MONTHLY'], { message: 'Choose daily wage or monthly salary' }),
  rate: positive(2, 'Rate'),
  is_active: z.boolean().optional(),
});

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose the month');
export const advanceSchema = z.object({
  labourer_id: id,
  pay_date: date,
  amount: positive(2, 'Amount'),
  payment_mode: text(40).min(1, 'Choose how it was paid'),
  notes: optText(500),
  request_id: requestId,
});

export const salarySchema = z.object({
  labourer_id: id,
  pay_date: date,
  salary_month: month,
  days_worked: positive(1, 'Days worked'),
  extra: decimal(2, 'Extra').optional().nullable(),
  advance_cut: decimal(2, 'Advance cut').optional().nullable(),
  payment_mode: text(40).min(1, 'Choose how it was paid'),
  notes: optText(500),
  request_id: requestId,
});

export const settingsSchema = z.object({
  company_name: text(150).min(2, 'Enter the company name'),
  address: optText(500),
  phone: optText(30),
  email: optText(100),
  gst_number: optText(20),
  allow_negative_stock: z.boolean(),
  payment_modes: labelList.min(1, 'Keep at least one payment mode'),
  payment_accounts: labelList,
  departments: labelList.min(1, 'Keep at least one department'),
  locations: labelList,
});

const ledgerName = z.string().trim().max(150, 'Use 150 letters or fewer');
export const tallySettingsSchema = z.object({
  enabled: z.boolean(),
  company_name: z.string().trim().max(150).optional().nullable(),
  start_date: date.optional().nullable(),
  purchase_mode: z.enum(['items', 'accounts']),
  config: z.object({
    purchase_ledger: ledgerName, cgst_ledger: ledgerName, sgst_ledger: ledgerName, igst_ledger: ledgerName,
    gst_default: z.enum(['local', 'interstate']), other_charges_ledger: ledgerName,
    cash_ledger: ledgerName, bank_ledger: ledgerName, salary_ledger: ledgerName, advance_ledger: ledgerName,
    godown: ledgerName, bill_wise: z.boolean(),
    purchase_vch: ledgerName, payment_vch: ledgerName, journal_vch: ledgerName,
    units: z.object({ KG: ledgerName, MT: ledgerName, Litre: ledgerName, Nos: ledgerName }).partial(),
  }).partial(),
}).refine((d) => !d.enabled || d.company_name, { path: ['company_name'], message: 'Enter the company name exactly as it shows in Tally' });

export const tallyNameSchema = z.object({
  kind: z.enum(['supplier', 'material', 'expense_type', 'payment_mode', 'account', 'labourer']),
  ref: z.union([z.string(), z.number()]).transform(String),
  tally_name: z.string().trim().max(150, 'Use 150 letters or fewer'),
});

export const tallyEntrySchema = z.object({
  doc_type: z.enum(['purchase', 'payment', 'expense', 'labour']),
  doc_id: z.coerce.number().int().positive(),
  action: z.enum(['create', 'cancel']),
});

/** The one-time pass from the other unit (see services/linkService.js). */
export const linkLoginSchema = z.object({ pass: z.string().min(20).max(2000) });
