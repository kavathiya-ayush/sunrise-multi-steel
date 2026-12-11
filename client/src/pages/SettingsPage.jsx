import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { X } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useSettings, useSettingsReload } from '../hooks/useSettings';
import { useFeedback } from '../components/feedback';
import { Button, Card, Field, Input, PageHeader, Spinner, Textarea } from '../components/ui';
import { showServerError } from '../utils/forms';

/** Editable list of short labels (payment modes, departments...). */
function LabelList({ label, hint, value, onChange, disabled }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft('');
  };
  return (
    <Field label={label} hint={hint}>
      <div className="flex flex-wrap gap-1.5 rounded-lg border border-line-strong bg-card p-2">
        {value.map((v) => (
          <span key={v} className="inline-flex h-7 items-center gap-1 rounded-md bg-raised pr-1 pl-2.5 text-[13px]">
            {v}
            {!disabled && <button type="button" onClick={() => onChange(value.filter((x) => x !== v))} className="rounded p-0.5 text-ink-3 hover:text-ink" aria-label={`Remove ${v}`}><X size={13} /></button>}
          </span>
        ))}
        {!disabled && (
          <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
            onBlur={add} placeholder="Type and press Enter" className="h-7 min-w-40 flex-1 bg-transparent px-1 text-[13px] outline-none" />
        )}
      </div>
    </Field>
  );
}

export function SettingsPage() {
  const { can } = useAuth();
  const settings = useSettings();
  const reload = useSettingsReload();
  const { toast, confirm } = useFeedback();
  const editable = can('settings.manage');
  const form = useForm();
  const { register, handleSubmit, reset, watch, setValue, formState: { isSubmitting, isDirty } } = form;
  useEffect(() => { if (settings) reset(settings); }, [settings, reset]);

  if (!settings) return <Spinner />;
  const lists = watch(['payment_modes', 'payment_accounts', 'departments', 'locations', 'expense_types']);

  const submit = handleSubmit(async (v) => {
    if (v.allow_negative_stock && !settings.allow_negative_stock) {
      const ok = await confirm({ title: 'Allow negative stock?', danger: true, confirmLabel: 'Allow it',
        message: 'Outward entries will be saved even when the store shows too little stock. Balances can go below zero until corrected. Only turn this on if your process needs it.' });
      if (!ok) return;
    }
    try { await api.put('/settings', v); await reload(); toast('Settings saved'); } catch (e) { showServerError(e, form, toast); }
  });

  const setList = (k) => (val) => setValue(k, val, { shouldDirty: true });

  return (
    <form onSubmit={submit}>
      <PageHeader title="Company settings" subtitle={editable ? 'Company details and the lists used in forms' : 'Only an admin can change these'}
        actions={editable && <Button type="submit" variant="primary" loading={isSubmitting} disabled={!isDirty}>Save settings</Button>} />
      <fieldset disabled={!editable} className="grid gap-4 xl:grid-cols-2">
        <Card title="Company">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Company name" required className="sm:col-span-2"><Input {...register('company_name', { required: true })} /></Field>
            <Field label="Address" className="sm:col-span-2"><Textarea rows={3} {...register('address')} /></Field>
            <Field label="Phone"><Input {...register('phone')} /></Field>
            <Field label="Email"><Input type="email" {...register('email')} /></Field>
            <Field label="GST number"><Input className="font-mono uppercase" {...register('gst_number')} /></Field>
          </div>
          <p className="mt-4 text-[13px] text-ink-3">Printed on purchase records, payment receipts and PDF reports.</p>
        </Card>
        <Card title="Lists and rules">
          <div className="space-y-4">
            <LabelList label="Payment modes" value={lists[0] || []} onChange={setList('payment_modes')} disabled={!editable} hint="Choosing Cheque asks for the cheque number" />
            <LabelList label="Bank and cash accounts" value={lists[1] || []} onChange={setList('payment_accounts')} disabled={!editable} />
            <LabelList label="Departments for stock issue" value={lists[2] || []} onChange={setList('departments')} disabled={!editable} />
            <LabelList label="Store locations" value={lists[3] || []} onChange={setList('locations')} disabled={!editable} hint="Leave empty if you have one store. Adding any shows a location field on stock forms" />
            <LabelList label="Expense types" value={lists[4] || []} onChange={setList('expense_types')} disabled={!editable} hint="Shown on the expense form. Other expense is always offered as well, with a note" />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-[#f39200]" {...register('allow_negative_stock')} />
              <span>Allow negative stock<span className="block text-[13px] text-ink-3">Off by default. When off, an outward entry larger than the stock is refused</span></span>
            </label>
          </div>
        </Card>
      </fieldset>
    </form>
  );
}
