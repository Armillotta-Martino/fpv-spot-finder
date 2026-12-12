// Moderator view (profiles.is_admin only): reported items with Put back, Delete, Ban pilot.
import { useCallback, useEffect, useState } from 'react';
import type { ReportedItem } from '../lib/backend/types';
import { t } from '../strings';
import { useApp } from './context';

export function Moderation({ onOpen, onChanged }: { onOpen(lat: number, lon: number): void; onChanged(): void }) {
  const app = useApp();
  const [items, setItems] = useState<ReportedItem[] | null>(null);
  const [err, setErr] = useState(false);
  const load = useCallback(async () => {
    try {
      setItems(await (await app.backend()).reported());
      setErr(false);
    } catch {
      setErr(true);
      setItems([]);
    }
  }, [app]);
  useEffect(() => {
    void load();
  }, [load]);
  const act = async (fn: () => Promise<void>) => {
    try {
      await fn();
      onChanged();
      await load();
    } catch (e) {
      app.toast(app.errorText(e));
    }
  };
  return (
    <div data-testid="moderation">
      <h2>{t.reported}</h2>
      {err && <p className="note">{t.loadFailed}</p>}
      {items === null && <p className="empty">{t.loading}</p>}
      {items?.length === 0 && !err && <p className="empty">{t.noReported}</p>}
      <ul className="list">
        {items?.map((i) => (
          <li key={i.target + i.id}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>{t.targetNames[i.target]}: {i.title || '—'}</strong>
              <span className="chip">{t.reportsCount(i.reports)}</span>
            </div>
            {i.detail && <div className="note">{i.detail}</div>}
            <div className="note">
              {i.author} · {i.status} · {[...new Set(i.reasons)].map((r) => t.reportReasons[r] || r).join(', ')}
            </div>
            <div className="row" style={{ marginTop: 6 }}>
              <button type="button" className="btn small" onClick={() => act(async () => (await app.backend()).putBack(i.target, i.id))}>{t.putBack}</button>
              <button type="button" className="btn small danger" onClick={() => act(async () => (await app.backend()).remove(i.target, i.id))}>{t.del}</button>
              <button type="button" className="btn small danger" onClick={() => act(async () => (await app.backend()).ban(i.userId))}>{t.ban}</button>
              {i.lat != null && i.lon != null && <button type="button" className="btn ghost small" onClick={() => onOpen(i.lat!, i.lon!)}>{t.openOnMap}</button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
