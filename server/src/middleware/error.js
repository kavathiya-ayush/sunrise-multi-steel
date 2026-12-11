import { ZodError } from 'zod';
import { HttpError } from '../utils/http.js';

const DUPLICATE_MESSAGES = [
  [/request_id/, 'This entry was already saved. Refresh the page to see it'],
  [/uq_supplier_invoice/, 'This supplier invoice number is already posted for this supplier'],
  [/materials\.code|'code'/, 'This code is already used'],
  [/materials\.name|'name'/, 'This name is already used'],
  [/username/, 'This username is already taken'],
  [/uq_labourers_name/, 'A labourer with this name already exists. Add a surname or village to tell them apart'],
];

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err instanceof ZodError) {
    const fields = {};
    for (const issue of err.issues) fields[issue.path.join('.')] ??= issue.message;
    return res.status(400).json({ message: Object.values(fields)[0] || 'Please check the form', fields });
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({ message: err.message, details: err.details });
  }
  if (err.code === 'ER_DUP_ENTRY') {
    const hit = DUPLICATE_MESSAGES.find(([re]) => re.test(err.message));
    return res.status(409).json({ message: hit ? hit[1] : 'This record already exists' });
  }
  if (err.code === 'ER_ROW_IS_REFERENCED_2') {
    return res.status(409).json({ message: 'This record is used by other entries and cannot be removed' });
  }
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'The file is too big. The limit is 10 MB' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid request body' });
  console.error(err);
  res.status(500).json({ message: 'Something went wrong on the server. Please try again' });
}
