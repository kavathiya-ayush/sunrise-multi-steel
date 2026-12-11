import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuth } from '../hooks/useAuth';
import { Button, Field, Input } from '../components/ui';

const schema = z.object({
  username: z.string().trim().min(1, 'Enter your username'),
  password: z.string().min(1, 'Enter your password'),
});

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState(params.get('expired') ? 'Your session expired. Please log in again' : '');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(schema) });

  if (user) return <Navigate to="/" replace />;

  const onSubmit = async ({ username, password }) => {
    setError('');
    try {
      await login(username, password);
      navigate('/', { replace: true });
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-page px-4 py-12">
      <div className="w-full max-w-sm">
        <img src="/logo.png" alt="Sunrise Multi Steel Pvt. Ltd." className="mx-auto mb-6 w-40" />
        <div className="rounded-xl border border-line bg-card p-6 shadow-[0_4px_16px_rgb(11_18_32/0.06)]">
          <h1 className="text-center text-[19px] font-medium">Stock, purchases and payments</h1>
          <p className="mt-1 text-center text-sm text-ink-2">Log in with the username the admin gave you</p>
          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
            <Field label="Username" error={errors.username?.message}>
              <Input autoFocus autoComplete="username" {...register('username')} />
            </Field>
            <Field label="Password" error={errors.password?.message}>
              <Input type="password" autoComplete="current-password" {...register('password')} />
            </Field>
            {error && <p className="rounded-lg bg-bad-soft px-3 py-2.5 text-sm text-bad" role="alert">{error}</p>}
            <Button type="submit" variant="primary" loading={isSubmitting} className="w-full">Log in</Button>
          </form>
        </div>
      </div>
    </div>
  );
}
