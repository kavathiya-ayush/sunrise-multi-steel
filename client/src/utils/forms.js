import { z } from 'zod';

// Client-side checks mirror the server's, so mistakes show at once in plain words.
export const decimalStr = (places, label, { positive = false, required = true } = {}) => {
  let s = z.string().trim();
  if (required) s = s.min(1, `Enter ${label.toLowerCase()}`);
  return s
    .refine((v) => !v || new RegExp(`^\\d+(\\.\\d{1,${places}})?$`).test(v), `${label} must be a number with up to ${places} decimals`)
    .refine((v) => !positive || Number(v) > 0, `${label} must be more than zero`);
};

/** Show server-side field errors on the form, and the main message as a toast. */
export function showServerError(err, form, toast) {
  if (err.fields && form) {
    for (const [name, message] of Object.entries(err.fields)) form.setError(name, { message });
  }
  toast(err.message, 'bad');
}

/** A fresh id per form opening; the server ignores a second submit with the same id. */
export const newRequestId = () => crypto.randomUUID();
