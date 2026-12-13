// Meetups: pilots plan a time at a spot, say they are going, and talk in a simple thread.
// No real-time chat and no push notifications (they cost money or add a lot of complexity).
import { useCallback, useEffect, useState } from 'react';
import { growBox, metres, fmtDist } from '@fpv/scoring';
import type { Attendee, Box, Comment, Meetup, SpotRef } from '../lib/backend/types';
import { t } from '../strings';
import { useApp } from './context';
import { ReportForm } from './forms';
import { Icon } from './Icon';
import { fmtWhen, today } from './time';

export function MeetupList({ box, centre, onOpen }: { box: Box | null; centre: { lat: number; lon: number } | null; onOpen(m: Meetup): void }) {
  const app = useApp();
  const [list, setList] = useState<Meetup[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (!box) return setList([]);
    let live = true;
    (async () => {
      try {
        // "near you": what is on screen, and up to 50 km around it
        const all = await (await app.backend()).meetups(growBox(box, 50000));
        if (live) setList(all.filter((m) => m.status !== 'hidden').sort((a, b) => a.startsAt.localeCompare(b.startsAt)));
      } catch {
        if (live) {
          setErr(true);
          setList([]);
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [box?.s, box?.w, box?.n, box?.e, app]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div data-testid="meetup-list">
      <h2>{t.meetups}</h2>
      {err && <p className="note">{t.loadFailed}</p>}
      {list === null && <p className="empty">{t.loading}</p>}
      {list?.length === 0 && !err && <p className="empty">{t.noMeetups}</p>}
      <ul className="list">
        {list?.map((m) => (
          <li key={m.id}>
            <button type="button" className="btn ghost block" style={{ flexDirection: 'column', alignItems: 'flex-start', height: 'auto', padding: '6px 0' }} onClick={() => onOpen(m)}>
              <strong>{m.spotName}</strong>
              <span className="note">
                {fmtWhen(m.startsAt)} · {m.status === 'cancelled' ? t.cancelled : t.goingCount(m.going)}
                {centre ? ` · ${fmtDist(metres(centre, m))}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MeetupView({ id, refreshKey = 0, onSpot, onChanged }: { id: number; refreshKey?: number; onSpot(m: Meetup): void; onChanged(): void }) {
  const app = useApp();
  const [m, setM] = useState<Meetup | null | undefined>(undefined);
  const [who, setWho] = useState<Attendee[] | null>(null);
  const [mine, setMine] = useState(false);
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{ target: 'meetup' | 'comment'; id: number } | null>(null);
  const user = app.user;

  const load = useCallback(async () => {
    try {
      const be = await app.backend();
      const [mm, cc, my] = await Promise.all([be.meetup(id), be.comments(id), be.myGoing()]);
      setM(mm);
      setComments(cc);
      setMine(my.includes(id));
      setWho(user ? await be.attendees(id) : null);
    } catch {
      setM(null);
    }
  }, [app, id, user]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await load();
      onChanged();
    } catch (e) {
      app.toast(app.errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (m === undefined) return <p className="empty">{t.loading}</p>;
  if (m === null) return <p className="empty">{t.loadFailed}</p>;
  const cancelled = m.status === 'cancelled';
  const isFull = !!m.maxPilots && m.going >= m.maxPilots && !mine;
  return (
    <div data-testid="meetup-view">
      <h2>{m.spotName}</h2>
      <div className="sub">{fmtWhen(m.startsAt)}</div>
      {user && <div className="sub">{t.organiser(m.organiser)}</div>}
      {cancelled && <div className="flag no">{t.cancelled}</div>}
      {m.note && <p>{m.note}</p>}
      <div className="row" style={{ marginTop: 8 }}>
        <span className="chip" data-testid="going-count">{t.goingCount(m.going)}{m.maxPilots ? ` / ${m.maxPilots}` : ''}</span>
        <button type="button" className="btn ghost small" onClick={() => onSpot(m)}><Icon name="directions" size={16} /> {t.openOnMap}</button>
      </div>
      {!cancelled && (
        <div className="row" style={{ marginTop: 10 }}>
          {mine ? (
            <>
              <span className="chip">✓ {t.youreGoing}</span>
              <button type="button" className="btn" disabled={busy} onClick={() => act(async () => (await app.backend()).setGoing(id, false))}>{t.notGoing}</button>
            </>
          ) : (
            <button type="button" className="btn primary" disabled={busy || isFull}
              onClick={() => app.needUser({ action: 'going', extra: { meetup: id } }, () => act(async () => (await app.backend()).setGoing(id, true)))}>
              {isFull ? t.full : t.going}
            </button>
          )}
        </div>
      )}
      <div className="section">
        <h3>{t.whoIsGoing}</h3>
        {user ? (
          <ul className="row" style={{ listStyle: 'none', padding: 0, margin: 0 }} data-testid="attendees">
            {(who || []).map((a) => (
              <li key={a.userId} className="chip"><span aria-hidden="true" style={{ fontWeight: 700 }}>{a.name.slice(0, 1).toUpperCase()}</span> {a.name}</li>
            ))}
          </ul>
        ) : (
          <p className="note">{t.signInToSee}</p>
        )}
      </div>
      <div className="section">
        <h3>{t.comments}</h3>
        {comments?.length === 0 && <p className="empty">{t.noComments}</p>}
        <ul className="list">
          {comments?.map((c) => (
            <li key={c.id}>
              <strong>{c.author}</strong> <span className="note">· {fmtWhen(c.createdAt)}</span>
              <div>{c.body}</div>
              {c.userId === user?.id || user?.isAdmin ? (
                <button type="button" className="btn ghost small danger" onClick={() => act(async () => (await app.backend()).deleteComment(c.id))}>{t.del}</button>
              ) : (
                <button type="button" className="btn ghost small" onClick={() => app.needUser({ action: 'comment', extra: { meetup: id } }, () => setReport({ target: 'comment', id: c.id }))}>{t.report}</button>
              )}
            </li>
          ))}
        </ul>
        {!cancelled && (
          <form
            className="row"
            style={{ marginTop: 8, flexWrap: 'nowrap' }}
            onSubmit={(e) => {
              e.preventDefault();
              const text = body.trim();
              if (!text) return;
              app.needUser({ action: 'comment', extra: { meetup: id } }, () => act(async () => (await (await app.backend()).addComment(id, text.slice(0, 500)), setBody(''))));
            }}
          >
            <label className="sr" htmlFor="cbody">{t.addComment}</label>
            <input id="cbody" className="field" style={{ flex: 1, margin: 0, minHeight: 44, padding: '0 12px', border: '1px solid var(--line)', borderRadius: 10, background: 'var(--soft)' }}
              value={body} maxLength={500} placeholder={t.addComment} onChange={(e) => setBody(e.target.value)} />
            <button className="btn primary" disabled={busy || !body.trim()}>{t.send}</button>
          </form>
        )}
      </div>
      <div className="section row">
        {user && (m.userId === user.id || user.isAdmin) && !cancelled && (
          <button type="button" className="btn danger" onClick={async () => (await app.confirm(t.cancelMeetupConfirm, t.cancelMeetup)) && act(async () => (await app.backend()).cancelMeetup(id))}>
            {t.cancelMeetup}
          </button>
        )}
        {m.userId !== user?.id && (
          <button type="button" className="btn ghost" onClick={() => app.needUser({ action: 'comment', extra: { meetup: id } }, () => setReport({ target: 'meetup', id }))}>
            <Icon name="flag" size={16} /> {t.report}
          </button>
        )}
      </div>
      {report && <ReportForm target={report.target} id={report.id} onDone={() => setReport(null)} />}
    </div>
  );
}

/** YYYY-MM-DD n days from now (the database takes meetups up to 90 days ahead). */
const inDays = (n: number) => {
  const d = new Date(Date.now() + n * 86400e3);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function MeetupForm({ spot, onDone, onCancel }: { spot: SpotRef; onDone(m: Meetup): void; onCancel(): void }) {
  const app = useApp();
  const [date, setDate] = useState(today());
  const [time, setTime] = useState('17:00');
  const [note, setNote] = useState('');
  const [max, setMax] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const start = new Date(`${date}T${time}`);
    if (!(start.getTime() > Date.now())) return app.toast(t.meetupPast);
    setBusy(true);
    try {
      const n = parseInt(max, 10);
      const m = await (await app.backend()).createMeetup({ spot, startsAt: start.toISOString(), note: note.trim().slice(0, 300), maxPilots: n >= 2 && n <= 100 ? n : null });
      onDone(m);
    } catch (err) {
      app.toast(app.errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} data-testid="meetup-form">
      <h2>{t.createMeetup}</h2>
      <p className="sub">{spot.name}</p>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <label className="field" style={{ flex: 1, minWidth: 0 }}>
          {t.date}
          <input type="date" value={date} min={today()} max={inDays(90)} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label className="field" style={{ flex: 1, minWidth: 0 }}>
          {t.time}
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
        </label>
      </div>
      <label className="field">
        {t.meetupNote}
        <textarea value={note} maxLength={300} placeholder={t.meetupNotePlaceholder} onChange={(e) => setNote(e.target.value)} />
      </label>
      <label className="field">
        {t.maxPilots}
        <input type="number" inputMode="numeric" min={2} max={100} value={max} onChange={(e) => setMax(e.target.value)} />
      </label>
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn primary" disabled={busy}>{t.createMeetupSend}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>{t.cancel}</button>
      </div>
    </form>
  );
}
