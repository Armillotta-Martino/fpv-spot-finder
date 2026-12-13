// The spot card: collapsed it shows what a pilot needs at a glance; dragged up it explains the
// score and shows what other pilots shared about the spot.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clamp, fmtArea, fmtDist, type Flag, type Scored, type Spot } from '@fpv/scoring';
import type { Meetup, Photo, Place, Review, SpotRef } from '../lib/backend/types';
import { directionsUrl, satImageUrl, shareLink } from '../lib/links';
import { t } from '../strings';
import { useApp, type Pending } from './context';
import { Icon } from './Icon';
import { ReportForm, ReviewForm, PhotoPicker } from './forms';
import { fmtDay, fmtWhen } from './time';

export interface CardData {
  ref: SpotRef;
  source: 'osm' | 'community' | 'pin' | 'saved';
  title: string;
  typeText: string;
  scored?: Scored;
  spot?: Spot;
  place?: Place;
  /** No-fly check for spots that are not from the scan (community, saved, pins); null when the area is not scanned. */
  safety?: { restricted: boolean; flags: Flag[] } | null;
  checking?: boolean;
  checkFailed?: boolean;
}

interface Props {
  card: CardData;
  expanded: boolean;
  saved: boolean;
  flownOn: string | null;
  refreshKey: number;
  onPeek(px: number): void;
  onExpand(): void;
  onToggleSave(): void;
  onFlew(): void;
  onPlanMeetup(): void;
  onOpenMeetup(id: number): void;
  onShareHere(): void;
  /** Something the pilot started before signing in, to finish now. */
  autoAction?: Pending['action'];
}

const badgeClass = (s?: Scored) => (!s ? 'plain' : s.restricted ? 'bad' : s.score >= 70 ? 'good' : s.score >= 45 ? 'ok' : 'meh');

export function SpotCard({ card, expanded, saved, flownOn, refreshKey, onPeek, onExpand, onToggleSave, onFlew, onPlanMeetup, onOpenMeetup, onShareHere, autoAction }: Props) {
  const app = useApp();
  const peekEnd = useRef<HTMLDivElement>(null);
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [meetups, setMeetups] = useState<Meetup[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [form, setForm] = useState<null | 'review' | 'report' | { report: 'photo' | 'review'; id: number }>(() =>
    autoAction === 'review' ? 'review' : autoAction === 'report' && card.place ? 'report' : null,
  );
  const [tick, setTick] = useState(0);
  const key = card.ref.key;

  useLayoutEffect(() => {
    // the collapsed sheet must reach just past the end of the short card, safe area included.
    // Measured only while collapsed: the expanded card lays the top out differently.
    if (expanded) return;
    const el = peekEnd.current;
    const sheet = el?.closest('.sheet');
    const body = el?.closest('.body') as HTMLElement | null;
    if (el && sheet && body) onPeek(Math.ceil(el.getBoundingClientRect().top - sheet.getBoundingClientRect().top + body.scrollTop + parseFloat(getComputedStyle(body).paddingBottom) + 4));
  });

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    (async () => {
      try {
        const be = await app.backend();
        const [r, p, m] = await Promise.all([be.reviews(key), be.photos(key), be.meetupsAt(key)]);
        if (!live) return;
        setReviews(r);
        setPhotos(p);
        setMeetups(m.filter((x) => x.status !== 'hidden'));
      } catch {
        if (!live) return;
        setLoadErr(true);
        setReviews([]);
        setPhotos([]);
        setMeetups([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [key, tick, refreshKey, app]);

  const s = card.scored;
  const restricted = s ? s.restricted : card.safety ? card.safety.restricted : null;
  const flags = s ? s.flags : card.safety?.flags || [];
  const noFly = flags.filter((f) => f[0] === 'no').map((f) => f[1]);
  const warn = flags.filter((f) => f[0] === 'warn').map((f) => f[1]);
  const good = s ? s.why : [];
  const okReviews = (reviews || []).filter((r) => r.status === 'ok');
  const avg = okReviews.length ? okReviews.reduce((a, r) => a + r.stars, 0) / okReviews.length : null;
  const mine = reviews?.find((r) => r.userId === app.user?.id) || null;
  const half = clamp(Math.sqrt(card.spot?.area || 0) * 0.7, 120, 700);
  const acc = s?.access || (card.source === 'osm' ? 'unknown' : null);
  const isOsm = card.source === 'osm';
  const osmUrl = isOsm ? `https://www.openstreetmap.org/${card.ref.key.replace(/^osm:(node|way|relation)(\d+)$/, '$1/$2')}` : '';

  const share = async () => {
    const r = await shareLink(card.ref);
    if (r === 'copied') app.toast(t.shareCopied);
    else if (r === 'failed') app.toast(t.error);
  };
  const reload = () => setTick((x) => x + 1);

  return (
    <article className="spotcard" data-testid="spot-card" data-key={key}>
      <div className="card-head">
        <div className={`badge ${badgeClass(s)}`} aria-label={s ? (s.restricted ? t.noFly : `${t.score} ${s.score} ${t.outOf100}`) : undefined}>
          {s ? s.restricted ? t.noFly : <span>{s.score}<small>/100</small></span> : <Icon name={card.source === 'community' ? 'flag' : 'star'} size={26} />}
        </div>
        <div style={{ minWidth: 0 }}>
          <h2>{card.title}</h2>
          <div className="sub">
            {card.typeText}
            {card.spot?.area ? ` · ${fmtArea(card.spot.area)}` : ''}
          </div>
          {restricted === true && <div className="flag no" data-testid="flag">✕ {t.noFly}</div>}
          {restricted === true && noFly[0] && <div className="note" style={{ color: 'var(--bad-ink)', marginTop: 4 }}>{noFly[0]}</div>}
          {restricted === false && <div className="flag yes" data-testid="flag">✓ {t.okToFly}</div>}
          {restricted === null && <div className="flag unknown" data-testid="flag">{t.scan}…</div>}
        </div>
      </div>
      <img className="satimg" src={satImageUrl(card.ref.lat, card.ref.lon, half)} alt={t.satellitePhoto} loading="lazy" width={640} height={280} />
      <div className="row" style={{ marginTop: 6, justifyContent: 'space-between', flexWrap: 'nowrap' }}>
        <span>
          {avg != null ? (
            <>
              <span className="stars" aria-hidden="true">★</span> {t.rating(avg.toFixed(1), okReviews.length)}
            </>
          ) : (
            <span className="note">{reviews ? t.noRating : t.loading}</span>
          )}
        </span>
        {!expanded && (
          <button type="button" className="btn ghost small" onClick={onExpand}>
            {s ? t.whyScore : t.moreInfo} ›
          </button>
        )}
      </div>
      <div className="actions">
        <button type="button" className="btn" onClick={onToggleSave} aria-pressed={saved}>
          <Icon name={saved ? 'star' : 'starOutline'} /> {saved ? t.saved : t.save}
        </button>
        <a className="btn" href={directionsUrl(card.ref.lat, card.ref.lon)} target="_blank" rel="noopener noreferrer">
          <Icon name="directions" /> {t.directions}
        </a>
        <button type="button" className="btn" onClick={share}>
          <Icon name="share" /> {t.share}
        </button>
      </div>
      <div ref={peekEnd} />

      <div hidden={!expanded}>
        {(noFly.length > 0 || good.length > 0 || warn.length > 0) && (
          <div className="section">
            <h3>{s ? t.whyScore : t.watchOut}</h3>
            {noFly.length > 0 && (
              <>
                <div className="note">{t.whyNoFly}</div>
                <ul className="reasons no">{noFly.map((x) => <li key={x}>{x}</li>)}</ul>
              </>
            )}
            {good.length > 0 && <ul className="reasons good" aria-label={t.good}>{good.map((x) => <li key={x}>{x}</li>)}</ul>}
            {warn.length > 0 && <ul className="reasons warn" aria-label={t.watchOut} style={{ marginTop: 6 }}>{warn.map((x) => <li key={x}>{x}</li>)}</ul>}
          </div>
        )}
        {isOsm && (
          <p className="note" data-testid="check-state">
            {card.checking ? t.checkingSpot : card.checkFailed ? t.checkFailed : s?.checked ? t.checkedSpot : t.notChecked}
          </p>
        )}
        {acc && (
          <div className="section">
            <h3>{t.access}</h3>
            <span className="chip">{t.accessLabels[acc]?.[0]}</span>
            <p className="note" style={{ margin: '4px 0 0' }}>{t.accessLabels[acc]?.[1]}</p>
            {s?.park && s.park.d <= 2000 && <p className="note" style={{ margin: '4px 0 0' }}>{t.parking(fmtDist(s.park.d))}</p>}
          </div>
        )}
        {card.place && (
          <div className="section">
            <h3>{t.sharedBy(card.place.author)}</h3>
            {card.place.notes && <p style={{ margin: 0 }}>{card.place.notes}</p>}
          </div>
        )}

        <div className="section">
          <h3>{t.photos}</h3>
          {photos === null ? <p className="empty">{t.loading}</p> : photos.length === 0 ? <p className="empty">{t.noPhotos}</p> : (
            <div className="photos">
              {photos.map((p) => (
                <figure key={p.id} style={{ margin: 0, position: 'relative' }}>
                  <a href={p.url} target="_blank" rel="noopener noreferrer"><img src={p.url} alt="" loading="lazy" /></a>
                  <button type="button" className="btn ghost small" style={{ position: 'absolute', right: 0, bottom: 0, color: '#fff', textShadow: '0 1px 2px #000' }}
                    aria-label={t.report} onClick={() => app.needUser({ action: 'report', spot: card.ref }, () => setForm({ report: 'photo', id: p.id }))}>
                    <Icon name="flag" size={16} />
                  </button>
                </figure>
              ))}
            </div>
          )}
          <PhotoPicker spot={card.ref} onDone={reload} />
        </div>

        <div className="section">
          <h3>{t.reviews}</h3>
          {loadErr && <p className="note">{t.loadFailed}</p>}
          {reviews && okReviews.length === 0 && !mine && <p className="empty">{t.noReviews}</p>}
          <ul className="list">
            {(reviews || []).map((r) => (
              <li key={r.id}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>{r.author}</strong>
                  <span className="stars" aria-label={t.stars(r.stars)}>{'★'.repeat(r.stars)}{'☆'.repeat(5 - r.stars)}</span>
                </div>
                {r.comment && <div>{r.comment}</div>}
                {r.userId !== app.user?.id && (
                  <button type="button" className="btn ghost small" onClick={() => app.needUser({ action: 'report', spot: card.ref }, () => setForm({ report: 'review', id: r.id }))}>
                    {t.report}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {form === 'review' ? (
            <ReviewForm spot={card.ref} mine={mine} onDone={() => { setForm(null); reload(); }} onCancel={() => setForm(null)} />
          ) : (
            <button type="button" className="btn block" onClick={() => app.needUser({ action: 'review', spot: card.ref }, () => setForm('review'))}>
              <Icon name="star" /> {mine ? t.editReview : t.writeReview}
            </button>
          )}
        </div>

        <div className="section">
          <h3>{t.meetupsHere}</h3>
          {meetups && meetups.length === 0 && <p className="empty">{t.noMeetups}</p>}
          <ul className="list">
            {(meetups || []).map((m) => (
              <li key={m.id}>
                <button type="button" className="btn ghost block" style={{ justifyContent: 'space-between' }} onClick={() => onOpenMeetup(m.id)}>
                  <span>{fmtWhen(m.startsAt)}</span>
                  <span className="note">{m.status === 'cancelled' ? t.cancelled : t.goingCount(m.going)}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn block" onClick={onPlanMeetup}>
            <Icon name="calendar" /> {t.planMeetup}
          </button>
        </div>

        <div className="section row">
          <button type="button" className="btn" onClick={onFlew}>
            <Icon name="check" /> {t.flewHere}
          </button>
          {(card.source === 'pin' || card.source === 'osm') && (
            <button type="button" className="btn" onClick={onShareHere}>
              <Icon name="flag" /> {t.shareSpot}
            </button>
          )}
          {card.source === 'community' && card.place ? (
            <button type="button" className="btn ghost" onClick={() => app.needUser({ action: 'report', spot: card.ref }, () => setForm('report'))}>
              <Icon name="flag" /> {t.report}
            </button>
          ) : isOsm ? (
            <a className="btn ghost" href={osmUrl} target="_blank" rel="noopener noreferrer">{t.report}: OpenStreetMap</a>
          ) : null}
        </div>
        {flownOn && <p className="note">{t.flewHereDone(fmtDay(flownOn))}</p>}
        {form === 'report' && card.place && <ReportForm target="place" id={card.place.id} onDone={() => setForm(null)} />}
        {form && typeof form === 'object' && <ReportForm target={form.report} id={form.id} onDone={() => setForm(null)} />}
        <p className="note" style={{ marginTop: 18 }}>{t.rulesNote}</p>
        <p className="note">{t.satelliteCredit}</p>
      </div>
    </article>
  );
}
