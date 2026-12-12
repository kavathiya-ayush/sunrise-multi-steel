import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, FileText, RotateCcw, RotateCw, Upload, X } from 'lucide-react';
import { api, tokenStore } from '../services/api';
import { Button, Modal, Spinner, cx } from './ui';
import { useFeedback } from './feedback';
import { BLURRY, SOFT, applyFix, rotate, sharpness, toCanvas, toJpeg } from '../utils/imageFix';

const MAX_BYTES = 10 * 1024 * 1024;
const FIXES = [
  { key: 'clear', label: 'Clear text', hint: 'Brighter, sharper letters. Keeps colour' },
  { key: 'scan', label: 'Black & white scan', hint: 'Removes shadows. Best for faint or dark photos' },
  { key: 'original', label: 'Original', hint: 'As taken' },
];
const sizeText = (b) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const onPhone = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
const canUseLiveCamera = () => Boolean(window.isSecureContext && navigator.mediaDevices?.getUserMedia);

// ---------- Live camera ----------
function CameraModal({ onCapture, onClose, onNoCamera }) {
  const video = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let stream, stop = false;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (stop) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        video.current.srcObject = s;
        return video.current.play().then(() => setReady(true));
      })
      .catch((e) => setError(e.name === 'NotAllowedError'
        ? 'Camera permission was refused. Allow the camera for this site in the browser, or choose a saved file instead.'
        : 'No camera was found on this device. Choose a saved file instead.'));
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  const capture = () => {
    const v = video.current;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    c.toBlob((b) => b && onCapture(b), 'image/jpeg', 0.95);
  };

  return (
    <Modal open wide onClose={onClose} title="Take a photo of the bill"
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        {error ? <Button variant="primary" icon={Upload} onClick={onNoCamera}>Choose a file instead</Button>
          : <Button variant="primary" icon={Camera} disabled={!ready} onClick={capture}>Capture</Button>}
      </>}>
      {error ? <p className="rounded-lg bg-warn-soft px-4 py-3 text-sm text-warn">{error}</p> : (
        <>
          <div className="relative overflow-hidden rounded-lg bg-black">
            <video ref={video} playsInline muted className="mx-auto max-h-[60vh] w-full object-contain" />
            {!ready && <div className="absolute inset-0 flex items-center justify-center text-sm text-white/80">Starting camera…</div>}
            {/* A frame to line the bill up with */}
            {ready && <div className="pointer-events-none absolute inset-[6%] rounded-md border-2 border-dashed border-white/60" />}
          </div>
          <p className="mt-3 text-[13px] text-ink-2">Lay the bill flat in good light, fill the frame, and hold still while you press Capture.</p>
        </>
      )}
    </Modal>
  );
}

// ---------- Fix the photo before it is saved ----------
function PhotoFixModal({ source, onUse, onRetake, onClose }) {
  const box = useRef(null);
  const [base, setBase] = useState(null);       // upright, resized original
  const [turns, setTurns] = useState(0);
  const [mode, setMode] = useState('clear');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(true);
  const [score, setScore] = useState(null);
  const { toast } = useFeedback();

  useEffect(() => {
    toCanvas(source).then((c) => { setBase(c); setScore(sharpness(c)); })
      .catch(() => { toast('This photo could not be opened. Try another one', 'bad'); onClose(); });
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!base) return;
    setBusy(true);
    // Let the "Working" label paint before the filter runs.
    const t = setTimeout(() => {
      const out = applyFix(rotate(base, turns), mode);
      setResult(out);
      out.className = 'mx-auto block max-h-[55vh] max-w-full rounded-md border border-line bg-white';
      box.current?.replaceChildren(out);
      setBusy(false);
    }, 30);
    return () => clearTimeout(t);
  }, [base, turns, mode]);

  const use = async () => {
    setBusy(true);
    try { onUse(await toJpeg(result)); } catch (e) { toast(e.message, 'bad'); setBusy(false); }
  };

  const blurry = score != null && score < BLURRY;
  const soft = score != null && !blurry && score < SOFT;
  return (
    <Modal open wide onClose={onClose} title="Check the photo"
      footer={<>
        {onRetake && <Button icon={Camera} onClick={onRetake}>Retake</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy && Boolean(result)} disabled={!result} onClick={use}>Use this photo</Button>
      </>}>
      {(blurry || soft) && (
        <p className={cx('mb-3 flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm', blurry ? 'bg-bad-soft text-bad' : 'bg-warn-soft text-warn')}>
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          {blurry ? 'This photo is blurred. Filters cannot bring back text that the camera did not catch. Please retake it, holding the phone still.'
            : 'This photo is a little soft. Clear text or Black & white usually makes it readable; check the numbers below before using it.'}
        </p>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {FIXES.map((f) => (
          <button key={f.key} type="button" onClick={() => setMode(f.key)} title={f.hint}
            className={cx('h-9 rounded-lg border px-3 text-sm', mode === f.key ? 'border-accent bg-accent-soft font-medium' : 'border-line-strong hover:bg-raised')}>
            {f.label}
          </button>
        ))}
        <span className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setTurns((t) => t - 1)} aria-label="Turn left" />
          <Button size="sm" variant="ghost" icon={RotateCw} onClick={() => setTurns((t) => t + 1)} aria-label="Turn right" />
        </span>
      </div>
      <p className="mb-3 text-[13px] text-ink-3">{FIXES.find((f) => f.key === mode).hint}. Make sure the bill number, date and amounts are readable.</p>
      <div className="relative min-h-48">
        <div ref={box} />
        {busy && <div className="absolute inset-0 flex items-center justify-center bg-card/60"><Spinner label="Working" /></div>}
      </div>
    </Modal>
  );
}

/**
 * The two ways to add a bill: a file from the computer, or the camera.
 * Every photo goes through "Check the photo" first; PDFs are added as they are.
 * onAdd({ blob, name }) receives each finished file.
 */
export function AddBillButtons({ onAdd, disabled }) {
  const { toast } = useFeedback();
  const fileInput = useRef(null);
  const phoneCamera = useRef(null);
  const [camera, setCamera] = useState(false);
  const [fixing, setFixing] = useState(null); // { blob, name, fromCamera }
  const queue = useRef([]);

  const next = () => {
    const f = queue.current.shift();
    setFixing(f || null);
  };
  const take = (list, fromCamera = false) => {
    for (const file of list) {
      if (file.size > MAX_BYTES * 3) { toast(`${file.name} is too big`, 'bad'); continue; }
      if (file.type === 'application/pdf') {
        if (file.size > MAX_BYTES) { toast(`${file.name} is bigger than 10 MB`, 'bad'); continue; }
        onAdd({ blob: file, name: file.name });
      } else if (file.type.startsWith('image/')) {
        queue.current.push({ blob: file, name: file.name, fromCamera });
      } else toast(`${file.name}: only photos and PDF files`, 'bad');
    }
    if (!fixing) next();
  };
  const openCamera = () => (canUseLiveCamera() ? setCamera(true) : phoneCamera.current.click());
  const baseName = (name) => `${(name || 'bill photo').replace(/\.[^.]*$/, '')}.jpg`;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {/* A phone has the camera at hand, so it goes first there */}
        {onPhone ? <>
          <Button icon={Camera} disabled={disabled} onClick={openCamera}>Take photo</Button>
          <Button icon={Upload} disabled={disabled} onClick={() => fileInput.current.click()}>Choose from phone</Button>
        </> : <>
          <Button icon={Upload} disabled={disabled} onClick={() => fileInput.current.click()}>Upload from computer</Button>
          <Button icon={Camera} disabled={disabled} onClick={openCamera}>Take photo</Button>
        </>}
      </div>
      <input ref={fileInput} type="file" hidden multiple accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={(e) => { take([...e.target.files]); e.target.value = ''; }} />
      {/* Phones without a secure connection: the browser's own camera screen */}
      <input ref={phoneCamera} type="file" hidden accept="image/*" capture="environment"
        onChange={(e) => { take([...e.target.files], true); e.target.value = ''; }} />
      {camera && <CameraModal onClose={() => setCamera(false)}
        onNoCamera={() => { setCamera(false); fileInput.current.click(); }}
        onCapture={(blob) => { setCamera(false); setFixing({ blob, name: `bill photo ${new Date().toLocaleTimeString('en-IN', { hour12: false })}`, fromCamera: true }); }} />}
      {fixing && <PhotoFixModal source={fixing.blob}
        onClose={next}
        onRetake={fixing.fromCamera ? () => { setFixing(null); openCamera(); } : undefined}
        onUse={(blob) => { onAdd({ blob, name: baseName(fixing.name) }); next(); }} />}
    </>
  );
}

/** Small preview of a local (not yet saved) file. */
function LocalThumb({ file, onRemove }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!file.blob.type.startsWith('image/')) return;
    const u = URL.createObjectURL(file.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file.blob]);
  return (
    <li className="relative w-28">
      <div className="flex h-28 items-center justify-center overflow-hidden rounded-lg border border-line bg-raised">
        {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <FileText size={32} className="text-ink-3" />}
      </div>
      <p className="mt-1 truncate text-[12px] text-ink-2" title={file.name}>{file.name}</p>
      <p className="text-[11px] text-ink-3">{sizeText(file.blob.size)}</p>
      <button type="button" onClick={onRemove} aria-label={`Remove ${file.name}`}
        className="absolute -top-2 -right-2 rounded-full border border-line bg-card p-1 text-ink-2 shadow-sm hover:text-bad"><X size={14} /></button>
    </li>
  );
}

/** Bill files picked on the Goods received form; they are uploaded after the purchase is saved. */
export function PendingBillFiles({ files, setFiles }) {
  return (
    <div>
      <AddBillButtons onAdd={(f) => setFiles((list) => [...list, { ...f, key: crypto.randomUUID() }])} disabled={files.length >= 10} />
      {files.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-4">
          {files.map((f) => <LocalThumb key={f.key} file={f} onRemove={() => setFiles((list) => list.filter((x) => x.key !== f.key))} />)}
        </ul>
      )}
    </div>
  );
}

/** Upload one file to a saved purchase. */
export function uploadBillFile(purchaseId, { blob, name }) {
  return fetch(`/api/purchases/${purchaseId}/files`, {
    method: 'POST',
    body: blob,
    headers: { 'Content-Type': blob.type, 'X-File-Name': encodeURIComponent(name), Authorization: `Bearer ${tokenStore.get()}` },
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'Upload failed');
    return r.json();
  });
}

/** A saved file, fetched with the login token (an <img src> cannot send it). */
function useFileUrl(purchaseId, fileId) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u, gone = false;
    fetch(`/api/purchases/${purchaseId}/files/${fileId}`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b && !gone) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => { gone = true; if (u) URL.revokeObjectURL(u); };
  }, [purchaseId, fileId]);
  return url;
}

function SavedThumb({ purchaseId, file, onOpen, onRemove }) {
  const isImage = file.mime_type.startsWith('image/');
  const url = useFileUrl(purchaseId, file.id);
  return (
    <li className="relative w-32">
      <button type="button" onClick={() => onOpen(url)} disabled={!url}
        className="flex h-32 w-32 items-center justify-center overflow-hidden rounded-lg border border-line bg-raised hover:border-accent">
        {isImage && url ? <img src={url} alt={file.file_name} className="h-full w-full object-cover" /> : <FileText size={36} className="text-ink-3" />}
      </button>
      <p className="mt-1 truncate text-[12px] text-ink-2" title={file.file_name}>{file.file_name}</p>
      <p className="text-[11px] text-ink-3">{sizeText(file.size_bytes)}, added by {file.uploaded_by}</p>
      {onRemove && (
        <button type="button" onClick={() => onRemove(file)} aria-label={`Remove ${file.file_name}`}
          className="absolute -top-2 -right-2 rounded-full border border-line bg-card p-1 text-ink-2 shadow-sm hover:text-bad"><X size={14} /></button>
      )}
    </li>
  );
}

/** Bill photos and PDFs of a saved purchase: view, add more, and (Admin/Manager) remove. */
export function SavedBillFiles({ purchaseId, canAdd, canRemove }) {
  const { toast, confirm } = useFeedback();
  const [files, setFiles] = useState(null);
  const [view, setView] = useState(null); // { url, file }
  const [uploading, setUploading] = useState(0);
  const reload = () => api.get(`/purchases/${purchaseId}/files`).then(setFiles).catch(() => setFiles([]));
  useEffect(() => { reload(); }, [purchaseId]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async (f) => {
    setUploading((n) => n + 1);
    try { await uploadBillFile(purchaseId, f); toast(`${f.name} attached`); await reload(); }
    catch (e) { toast(e.message, 'bad'); } finally { setUploading((n) => n - 1); }
  };
  const remove = async (file) => {
    if (!(await confirm({ title: `Remove ${file.file_name}?`, message: 'The file is deleted from the server. The purchase itself does not change.', confirmLabel: 'Remove', danger: true }))) return;
    try { await api.delete(`/purchases/${purchaseId}/files/${file.id}`); toast('File removed'); reload(); } catch (e) { toast(e.message, 'bad'); }
  };

  if (!files) return <Spinner />;
  return (
    <div>
      {files.length === 0 && <p className="mb-3 text-sm text-ink-3">No bill photo or PDF attached yet.</p>}
      {files.length > 0 && (
        <ul className="mb-4 flex flex-wrap gap-4">
          {files.map((f) => <SavedThumb key={f.id} purchaseId={purchaseId} file={f} onRemove={canRemove ? remove : undefined}
            onOpen={(url) => (f.mime_type === 'application/pdf' ? window.open(url, '_blank', 'noopener') : setView({ url, file: f }))} />)}
        </ul>
      )}
      {canAdd && files.length < 10 && (
        <div className="flex items-center gap-3">
          <AddBillButtons onAdd={add} />
          {uploading > 0 && <span className="text-[13px] text-ink-2">Uploading…</span>}
        </div>
      )}
      {view && (
        <Modal open wide onClose={() => setView(null)} title={view.file.file_name}
          footer={<><a href={view.url} download={view.file.file_name} className="inline-flex h-10 items-center rounded-lg border border-line-strong px-4 text-sm font-medium hover:bg-raised">Download</a>
            <Button variant="primary" onClick={() => setView(null)}>Close</Button></>}>
          <img src={view.url} alt={view.file.file_name} className="mx-auto max-h-[70vh] max-w-full rounded-md" />
        </Modal>
      )}
    </div>
  );
}
