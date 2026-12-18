import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

// One .env at the project root serves the server and the setup scripts.
dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

const required = ['DB_HOST', 'DB_USER', 'DB_NAME', 'JWT_SECRET'];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) throw new Error(`Missing in .env: ${missing.join(', ')} (copy .env.example to .env)`);
if (process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');

export const env = {
  port: Number(process.env.PORT || 5000),
  // npm start: the app over https for PCs and phones, and the phone setup page over http.
  httpsPort: Number(process.env.HTTPS_PORT || 5443),
  httpPort: Number(process.env.HTTP_PORT || 5080),
  db: {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
  },
  jwtSecret: process.env.JWT_SECRET,
  jwtExpires: process.env.JWT_EXPIRES || '10h',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  // The internet address through a Cloudflare Tunnel, if there is one (see CLOUDFLARE.md).
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/+$/, '') || null,
  // Bill photos and PDFs. Back this folder up together with the database.
  uploadDir: process.env.UPLOAD_DIR || fileURLToPath(new URL('../../uploads', import.meta.url)),
  // Which unit this app is, and the link to the other unit for the owner (see services/linkService.js
  // and SERVER-SETUP.md, "Link the two units"). Without LINK_SECRET and LINK_URL nothing changes.
  unit: { name: process.env.UNIT_NAME || 'Unit 1', label: process.env.UNIT_LABEL || 'Melt shop' },
  link: {
    secret: process.env.LINK_SECRET || '',
    url: (process.env.LINK_URL || '').replace(/\/+$/, ''),
    name: process.env.LINK_NAME || 'Unit 2',
    label: process.env.LINK_LABEL || 'Rolling mill',
    ca: process.env.LINK_CA || '',
    cfId: process.env.LINK_CF_ID || '',
    cfSecret: process.env.LINK_CF_SECRET || '',
  },
};
if (env.link.secret && env.link.secret.length < 32) throw new Error('LINK_SECRET must be at least 32 characters, and the same in both units');
