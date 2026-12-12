// Share a spot with the community: name, type, short note, stars and up to 4 photos.
import { useState } from 'react';
import type { Place, SpotRef } from '../lib/backend/types';
import { shrinkPhoto } from '../lib/photo';
import { t } from '../strings';
import { useApp } from './context';
import { StarPick } from './forms';

const KINDS = ['bando', 'ruins', 'works', 'site', 'lot', 'open', 'quarry', 'beach'];

export function ShareSpotForm({ spot, onDone, onCancel }: { spot: SpotRef; onDone(p: Place): void; onCancel(): void }) {
  const app = useApp();
  const [name, setName] = useState(spot.name && spot.name !== t.pinHere ? spot.name : '');
  const [kind, setKind] = useState(KINDS.includes(spot.kind) ? spot.kind : 'bando');
  const [notes, setNotes] = useState('');
  const [rating, setRating] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return;
    setBusy(true);
    try {
      const be = await app.backend();
      const p = await be.addPlace({ lat: spot.lat, lon: spot.lon, kind, name: name.trim().slice(0, 80), notes: notes.trim().slice(0, 1000), rating: rating || null });
      if (files.length) {
        const small = await Promise.all(files.slice(0, 4).map((f) => shrinkPhoto(f)));
        await be.addPhotos('place:' + p.id, small).catch(() => app.toast(t.error));
      }
      onDone(p);
    } catch (err) {
      app.toast(app.errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} data-testid="share-form">
      <h2>{t.shareTitle}</h2>
      <p className="note">{spot.lat.toFixed(5)}, {spot.lon.toFixed(5)}</p>
      <label className="field">
        {t.name}
        <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} />
      </label>
      <label className="field">
        {t.kind}
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          {KINDS.map((k) => <option key={k} value={k}>{t.kinds[k]}</option>)}
        </select>
      </label>
      <label className="field">
        {t.shortNote}
        <textarea value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="field">
        {t.yourRating}
        <StarPick value={rating} onChange={setRating} label={t.yourRating} />
      </div>
      <label className="field">
        {t.upTo4Photos}
        <input type="file" accept="image/*" multiple onChange={(e) => setFiles([...(e.target.files || [])].slice(0, 4))} />
      </label>
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn primary" disabled={busy || name.trim().length < 2}>{busy ? t.loading : t.shareSend}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>{t.cancel}</button>
      </div>
    </form>
  );
}
