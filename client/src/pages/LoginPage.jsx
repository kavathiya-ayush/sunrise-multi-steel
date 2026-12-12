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
    <div className="grid min-h-screen bg-page lg:grid-cols-[minmax(0,1.1fr)_minmax(420px,0.9fr)]">
      {/* The yard: billet ends, a few still hot from the caster. Decoration only. */}
      <div className="relative flex flex-col justify-between overflow-hidden bg-navy px-6 pt-8 pb-6 text-navy-text sm:px-10 lg:min-h-screen lg:py-12">
        <div className="flex items-center gap-3">
          <img src="/logo-mark.png" alt="" className="size-11" />
          <div><p className="display text-[24px] leading-none text-white">Sunrise</p><p className="mt-1 text-[13px] text-navy-muted">Multi Steel Pvt. Ltd.</p></div>
        </div>
        <div aria-hidden className="my-8 max-w-[560px] lg:my-0">
          <div className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-[4px] lg:gap-[6px]">
            {YARD.map((kind, i) => <span key={i} className={kind === 2 ? 'billet billet-hot' : kind === 1 ? 'billet' : ''} style={{ '--i': i % 24 }} />)}
          </div>
          <div className="mt-[6px] h-[3px] rounded-sm bg-white/12" />
        </div>
        <p className="hidden max-w-sm text-[15px] text-navy-muted lg:block">Stock, billets, purchases and payments for the plant, on the office PC and on phones over the plant Wi-Fi.</p>
      </div>

      <div className="flex items-start justify-center px-5 py-10 sm:items-center lg:px-12">
        <div className="w-full max-w-sm">
          <h1 className="text-[34px] leading-none">Log in</h1>
          <p className="mt-2 text-sm text-ink-2">Use the username the admin gave you.</p>
          <form onSubmit={handleSubmit(onSubmit)} className="mt-7 space-y-4" noValidate>
            <Field label="Username" error={errors.username?.message}>
              <Input autoFocus autoComplete="username" autoCapitalize="none" className="h-12 text-base" {...register('username')} />
            </Field>
            <Field label="Password" error={errors.password?.message}>
              <Input type="password" autoComplete="current-password" className="h-12 text-base" {...register('password')} />
            </Field>
            {error && <p className="rounded-lg bg-bad-soft px-3 py-2.5 text-sm text-bad" role="alert">{error}</p>}
            <Button type="submit" variant="primary" size="lg" loading={isSubmitting} className="w-full">Log in</Button>
          </form>
        </div>
      </div>
    </div>
  );
}

// 16 x 7 yard, built once: 0 empty ground, 1 cold billet, 2 hot billet. Stacks rise from the ground.
const YARD = (() => {
  const heights = [3, 5, 6, 6, 4, 0, 2, 4, 5, 7, 7, 5, 0, 3, 4, 2];
  const hot = new Set([2, 3, 9, 10]);
  const rows = 7, out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < 16; c++) {
      const h = heights[c], level = rows - r; // 1 = ground
      out.push(level > h ? 0 : hot.has(c) && level > h - 2 ? 2 : 1);
    }
  }
  return out;
})();
