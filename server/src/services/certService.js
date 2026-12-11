// HTTPS on the plant network without buying anything.
// Phones only allow the camera on secure (https) pages. A public certificate can't name a private
// address like 192.168.1.10, so the app makes its own:
//   - "Sunrise Multi Steel local CA": made once, kept in CERT_DIR. Each phone trusts it ONE time.
//   - A server certificate signed by it for this computer's current addresses. It is reissued by
//     itself when the Wi-Fi address changes or it gets old, and phones keep trusting it, because
//     they trust the CA, not the server certificate.
// The CA's private key never leaves this computer and is not in git (server/certs is ignored).
import { generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';

export const certDir = process.env.CERT_DIR || fileURLToPath(new URL('../../certs', import.meta.url));
const files = {
  caKey: path.join(certDir, 'sunrise-ca.key.pem'),
  caCert: path.join(certDir, 'sunrise-ca.crt.pem'),
  key: path.join(certDir, 'server.key.pem'),
  cert: path.join(certDir, 'server.crt.pem'),
};
const DAY = 86400000;

/** This computer's IPv4 addresses on the network (not loopback, not the 169.254 "no network" kind). */
export function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
    }
  }
  return [...new Set(out)];
}

const newKeys = () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKey: forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs8', format: 'pem' })),
    publicKey: forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' })),
  };
};

function baseCert(publicKey, days) {
  const c = forge.pki.createCertificate();
  c.publicKey = publicKey;
  c.serialNumber = `01${randomBytes(15).toString('hex')}`; // positive, random
  c.validity.notBefore = new Date(Date.now() - DAY); // a phone with a slightly wrong clock still accepts it
  c.validity.notAfter = new Date(Date.now() + days * DAY);
  return c;
}

async function ensureCa() {
  if (existsSync(files.caKey) && existsSync(files.caCert)) {
    return { key: forge.pki.privateKeyFromPem(await readFile(files.caKey, 'utf8')), cert: forge.pki.certificateFromPem(await readFile(files.caCert, 'utf8')) };
  }
  await mkdir(certDir, { recursive: true });
  const keys = newKeys();
  const c = baseCert(keys.publicKey, 3650);
  const subject = [{ name: 'commonName', value: `Sunrise Multi Steel local CA (${os.hostname()})` }, { name: 'organizationName', value: 'Sunrise Multi Steel' }];
  c.setSubject(subject);
  c.setIssuer(subject);
  c.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  c.sign(keys.privateKey, forge.md.sha256.create());
  await writeFile(files.caKey, forge.pki.privateKeyToPem(keys.privateKey), { mode: 0o600 });
  await writeFile(files.caCert, forge.pki.certificateToPem(c));
  return { key: keys.privateKey, cert: c };
}

/** Does the current server certificate cover these addresses for at least 30 more days? */
async function serverCertOk(ips, names) {
  if (!existsSync(files.cert) || !existsSync(files.key)) return false;
  const x = new X509Certificate(await readFile(files.cert));
  if (new Date(x.validTo).getTime() - Date.now() < 30 * DAY) return false;
  const san = x.subjectAltName || '';
  return ips.every((ip) => san.includes(`IP Address:${ip}`)) && names.every((n) => san.includes(`DNS:${n}`));
}

/**
 * Key and certificate chain for the HTTPS server, made or renewed when needed.
 * Returns { key, cert, ca, ips, renewed }.
 */
export async function ensureCertificates() {
  const ca = await ensureCa();
  const ips = ['127.0.0.1', ...lanAddresses()];
  const host = os.hostname().toLowerCase().replace(/[^a-z0-9-]/g, '');
  const names = ['localhost', ...(host ? [host] : [])];
  let renewed = false;
  if (!(await serverCertOk(ips, names))) {
    const keys = newKeys();
    const c = baseCert(keys.publicKey, 397); // the longest browsers accept for a server certificate
    c.setSubject([{ name: 'commonName', value: ips[1] || 'localhost' }, { name: 'organizationName', value: 'Sunrise Multi Steel' }]);
    c.setIssuer(ca.cert.subject.attributes);
    c.setExtensions([
      { name: 'basicConstraints', cA: false, critical: true },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [...names.map((value) => ({ type: 2, value })), ...ips.map((ip) => ({ type: 7, ip }))] },
      { name: 'subjectKeyIdentifier' },
      { name: 'authorityKeyIdentifier', keyIdentifier: ca.cert.generateSubjectKeyIdentifier().getBytes() },
    ]);
    c.sign(ca.key, forge.md.sha256.create());
    await writeFile(files.key, forge.pki.privateKeyToPem(keys.privateKey), { mode: 0o600 });
    await writeFile(files.cert, forge.pki.certificateToPem(c));
    renewed = true;
  }
  const caPem = await readFile(files.caCert, 'utf8');
  return { key: await readFile(files.key, 'utf8'), cert: `${await readFile(files.cert, 'utf8')}${caPem}`, ca: caPem, ips: ips.slice(1), renewed };
}

/** The CA certificate in DER form, the format Android's "Install a certificate" reads best. */
export async function caDer() {
  const pem = await readFile(files.caCert, 'utf8');
  return Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(forge.pki.certificateFromPem(pem))).getBytes(), 'binary');
}

/** Short fingerprint people can compare on the phone (Settings shows SHA-256 of the CA). */
export async function caFingerprint() {
  return new X509Certificate(await readFile(files.caCert)).fingerprint256;
}
