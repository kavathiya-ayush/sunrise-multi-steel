import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Pencil, UserPlus } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useFeedback } from '../components/feedback';
import { Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui';
import { showServerError } from '../utils/forms';
import { ROLE_LABEL, date } from '../utils/format';

const ROLE_HELP = {
  ADMIN: 'Owner. Everything, including users and settings',
  MANAGER: 'Runs the plant: stock, suppliers, payments, expenses and all reports. Approves adjustments and cancels wrong entries',
  WORKER: 'Store and gate: goods received, stock out, returns, adjustments and expenses',
};

function UserForm({ user, onClose, onSaved }) {
  const { toast } = useFeedback();
  const editing = Boolean(user?.id);
  const schema = z.object({
    name: z.string().trim().min(2, 'Enter the full name'),
    username: z.string().trim().min(3, 'Username needs at least 3 characters').regex(/^[a-zA-Z0-9._-]+$/, 'Use letters, numbers, dot, dash or underscore'),
    role: z.enum(['ADMIN', 'MANAGER', 'WORKER']),
    password: editing ? z.string().refine((v) => !v || v.length >= 8, 'Password needs at least 8 characters') : z.string().min(8, 'Password needs at least 8 characters'),
    is_active: z.boolean(),
  });
  const form = useForm({ resolver: zodResolver(schema), defaultValues: editing ? { ...user, password: '', is_active: Boolean(user.is_active) } : { name: '', username: '', role: 'WORKER', password: '', is_active: true } });
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = form;
  const role = watch('role');

  const submit = handleSubmit(async (v) => {
    try {
      if (editing) await api.put(`/users/${user.id}`, v); else await api.post('/users', v);
      toast(editing ? 'User updated' : `User ${v.username} created`);
      onSaved();
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open onClose={onClose} title={editing ? `Edit ${user.name}` : 'Add user'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={isSubmitting} onClick={submit}>{editing ? 'Save changes' : 'Create user'}</Button></>}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Full name" required error={errors.name?.message}><Input autoFocus {...register('name')} /></Field>
        <Field label="Username" required error={errors.username?.message}><Input autoComplete="off" {...register('username')} /></Field>
        <Field label="Role" required hint={ROLE_HELP[role]}>
          <Select {...register('role')}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label={editing ? 'New password' : 'Password'} required={!editing} error={errors.password?.message} hint={editing ? 'Leave empty to keep the current password' : 'At least 8 characters'}>
          <Input type="password" autoComplete="new-password" {...register('password')} />
        </Field>
        {editing && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[#f39200]" {...register('is_active')} />Active (inactive users cannot log in)</label>}
      </form>
    </Modal>
  );
}

export function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [editing, setEditing] = useState(null);
  const load = useCallback(() => api.get('/users').then(setUsers), []);
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <PageHeader title="Users" subtitle="Who can log in and what each role may do"
        actions={<Button variant="primary" icon={UserPlus} onClick={() => setEditing({})}>Add user</Button>} />
      <Card pad={false}>
        {!users ? <Spinner /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="border-b border-line bg-raised/60 text-left text-[13px] text-ink-2">
              <th className="h-10 px-5 font-medium">Name</th><th className="px-3 font-medium">Username</th><th className="px-3 font-medium">Role</th>
              <th className="px-3 font-medium">Status</th><th className="px-3 font-medium">Created</th><th className="px-5" />
            </tr></thead>
            <tbody>{users.map((u) => (
              <tr key={u.id} className="border-b border-line last:border-0">
                <td className="h-12 px-5 font-medium">{u.name}{u.id === me.id && <span className="ml-2 text-[12px] font-normal text-ink-3">You</span>}</td>
                <td className="px-3 font-mono text-[13px]">{u.username}</td>
                <td className="px-3">{ROLE_LABEL[u.role]}</td>
                <td className="px-3">{u.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</td>
                <td className="px-3">{date(u.created_at)}</td>
                <td className="px-5 text-right"><Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(u)}>Edit</Button></td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </Card>
      {editing && <UserForm user={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </>
  );
}
