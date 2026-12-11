import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '../services/api';
import { Button, Field, Input, Modal } from '../components/ui';
import { useFeedback } from '../components/feedback';
import { showServerError } from '../utils/forms';

const schema = z.object({
  current_password: z.string().min(1, 'Enter your current password'),
  new_password: z.string().min(8, 'New password needs at least 8 characters'),
  confirm: z.string(),
}).refine((v) => v.new_password === v.confirm, { message: 'The two new passwords do not match', path: ['confirm'] });

export function ChangePasswordModal({ open, onClose }) {
  const { toast } = useFeedback();
  const form = useForm({ resolver: zodResolver(schema) });
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = form;
  const close = () => { reset(); onClose(); };

  const submit = handleSubmit(async ({ current_password, new_password }) => {
    try {
      await api.post('/auth/change-password', { current_password, new_password });
      toast('Password changed');
      close();
    } catch (e) { showServerError(e, form, toast); }
  });

  return (
    <Modal open={open} onClose={close} title="Change password"
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" loading={isSubmitting} onClick={submit}>Save password</Button></>}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Current password" error={errors.current_password?.message}><Input type="password" autoComplete="current-password" {...register('current_password')} /></Field>
        <Field label="New password" error={errors.new_password?.message}><Input type="password" autoComplete="new-password" {...register('new_password')} /></Field>
        <Field label="Repeat new password" error={errors.confirm?.message}><Input type="password" autoComplete="new-password" {...register('confirm')} /></Field>
      </form>
    </Modal>
  );
}
