// My spots: saved spots with a note, flights newest first, and the one-time import from v1.
import { useRef, useState } from 'react';
import type { Flight, SavedSpot } from '../lib/backend/types';
import { parseV1File } from '../lib/backend/v1import';
import { store } from '../lib/store';
import { t } from '../strings';
import { useApp } from './context';
import { fmtDay } from './time';

interface Props {
  saved: SavedSpot[];
  flights: Flight[];
  onChanged(): void;
  onOpen(s: { spotKey: string; lat: number; lon: number; name: string }): void;
}

export function MySpots({ saved, flights, onChanged, onOpen }: Props) {
  const app = useApp();
  const [tab, setTab] = useState<'saved' | 'flown'>('saved');
  const [edit, setEdit] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const importedKey = `fpv2.imported.${app.user?.id}`;
  const [imported, setImported] = useState(() => store.get(importedKey, false));

  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
      onChanged();
    } catch (e) {
      app.toast(app.errorText(e));
    }
  };
  const doImport = async (f: File | undefined) => {
    if (!f) return;
    try {
      const items = parseV1File(await f.text());
      const r = await (await app.backend()).importV1(items);
      store.set(importedKey, true);
      setImported(true);
      app.toast(t.importDone(r.saved, r.flights));
      onChanged();
    } catch (e) {
      app.toast(e instanceof SyntaxError || (e as Error).message === 'not a list' || (e as Error).message === 'no spots' ? t.importBad : app.errorText(e));
    } finally {
      if (file.current) file.current.value = '';
    }
  };

  return (
    <div data-testid="my-spots">
      <h2>{t.mySpots}</h2>
      <div className="seg tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'saved'} aria-pressed={tab === 'saved'} onClick={() => setTab('saved')}>{t.savedTab} ({saved.length})</button>
        <button type="button" role="tab" aria-selected={tab === 'flown'} aria-pressed={tab === 'flown'} onClick={() => setTab('flown')}>{t.flownTab} ({flights.length})</button>
      </div>
      {tab === 'saved' && (
        <ul className="list">
          {saved.length === 0 && <li className="empty">{t.noSaved}</li>}
          {saved.map((s) => (
            <li key={s.id}>
              <button type="button" className="btn ghost block" style={{ justifyContent: 'flex-start', padding: 0 }} onClick={() => onOpen(s)}>
                <strong>{s.name}</strong>
              </button>
              {edit === s.spotKey ? (
                <form onSubmit={(e) => (e.preventDefault(), run(async () => (await (await app.backend()).setNote(s.spotKey, note.trim().slice(0, 500)), setEdit(null))))}>
                  <label className="field">
                    {t.note}
                    <textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
                  </label>
                  <div className="row" style={{ marginTop: 6 }}>
                    <button className="btn primary small">{t.noteSave}</button>
                    <button type="button" className="btn ghost small" onClick={() => setEdit(null)}>{t.cancel}</button>
                  </div>
                </form>
              ) : (
                <>
                  {s.note && <div className="note">{s.note}</div>}
                  <div className="row">
                    <button type="button" className="btn ghost small" onClick={() => (setEdit(s.spotKey), setNote(s.note))}>{t.note}</button>
                    <button type="button" className="btn ghost small danger" onClick={() => run(async () => (await app.backend()).unsave(s.spotKey))}>{t.remove}</button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {tab === 'flown' && (
        <ul className="list">
          {flights.length === 0 && <li className="empty">{t.noFlown}</li>}
          {flights.map((f) => (
            <li key={f.id} className="row" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn ghost" style={{ padding: 0 }} onClick={() => onOpen(f)}>
                <span><strong>{f.name}</strong> <span className="note">· {fmtDay(f.flownOn)}</span></span>
              </button>
              <button type="button" className="btn ghost small danger" onClick={() => run(async () => (await app.backend()).deleteFlight(f.id))}>{t.remove}</button>
            </li>
          ))}
        </ul>
      )}
      {!imported && (
        <div className="section">
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => doImport(e.target.files?.[0])} data-testid="import-input" />
          <button type="button" className="btn block" onClick={() => file.current?.click()}>{t.importOld}</button>
          <p className="note">{t.importOldNote}</p>
        </div>
      )}
    </div>
  );
}
