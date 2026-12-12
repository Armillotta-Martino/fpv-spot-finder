// Small forms used on the spot card and elsewhere: stars, review, report, photos.
import { useRef, useState } from 'react';
import type { ReportReason, ReportTarget, Review, SpotRef } from '../lib/backend/types';
import { shrinkPhoto } from '../lib/photo';
import { t } from '../strings';
import { useApp } from './context';
import { Icon } from './Icon';

export function StarPick({ value, onChange, label }: { value: number; onChange(n: number): void; label: string }) {
  return (
    <div className="starpick" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={t.stars(n)} className={n <= value ? 'on' : ''} onClick={() => onChange(n)}>
          ★
        </button>
      ))}
    </div>
  );
}

export function ReviewForm({ spot, mine, onDone, onCancel }: { spot: SpotRef; mine: Review | null; onDone(): void; onCancel(): void }) {
  const app = useApp();
  const [stars, setStars] = useState(mine?.stars || 0);
  const [comment, setComment] = useState(mine?.comment || '');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stars) return;
    setBusy(true);
    try {
      await (await app.backend()).saveReview(spot.key, stars, comment.trim().slice(0, 500));
      onDone();
    } catch (err) {
      app.toast(app.errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const del = async () => {
    if (!mine) return;
    setBusy(true);
    try {
      await (await app.backend()).deleteReview(mine.id);
      onDone();
    } catch (err) {
      app.toast(app.errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} data-testid="review-form">
      <StarPick value={stars} onChange={setStars} label={t.yourRating} />
      <label className="field">
        {t.reviewComment}
        <textarea value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} />
      </label>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" disabled={!stars || busy}>{t.reviewSave}</button>
        {mine && <button type="button" className="btn danger" onClick={del} disabled={busy}>{t.deleteReview}</button>}
        <button type="button" className="btn ghost" onClick={onCancel}>{t.cancel}</button>
      </div>
    </form>
  );
}

export function ReportForm({ target, id, onDone }: { target: ReportTarget; id: number; onDone(): void }) {
  const app = useApp();
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) return;
    setBusy(true);
    try {
      await (await app.backend()).report(target, id, reason, note.trim().slice(0, 300));
      app.toast(t.reportDone);
      onDone();
    } catch (err) {
      app.toast((err as { code?: string }).code === 'duplicate' ? t.reportAgain : app.errorText(err));
      onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="section" data-testid="report-form">
      <h3>{t.reportTitle}: {t.targetNames[target]}</h3>
      <label className="field">
        {t.reportTitle}
        <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)} required>
          <option value="">…</option>
          {Object.entries(t.reportReasons).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label className="field">
        {t.reportNote}
        <textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" disabled={!reason || busy}>{t.reportSend}</button>
        <button type="button" className="btn ghost" onClick={onDone}>{t.cancel}</button>
      </div>
    </form>
  );
}

/** "Add photos" for any spot: shrinks in the browser, then uploads. */
export function PhotoPicker({ spot, onDone }: { spot: SpotRef; onDone(): void }) {
  const app = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const small = await Promise.all([...files].slice(0, 4).map((f) => shrinkPhoto(f)));
      await (await app.backend()).addPhotos(spot.key, small);
      onDone();
    } catch (err) {
      app.toast(app.errorText(err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => pick(e.target.files)} data-testid="photo-input" />
      <button type="button" className="btn block" style={{ marginTop: 8 }} disabled={busy} onClick={() => app.needUser({ action: 'photos', spot }, () => input.current?.click())}>
        <Icon name="satellite" /> {busy ? t.loading : t.addPhotos}
      </button>
    </>
  );
}
