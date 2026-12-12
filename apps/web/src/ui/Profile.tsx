// Profile: the only settings screen. Guests see sign-in on top; pilots see their pages.
import { STYLE_IDS } from '@fpv/scoring';
import { AIRPORT_KM, SCAN_KM, type PilotSettings } from '../lib/settings';
import { t } from '../strings';
import { useApp } from './context';
import { GoogleButton } from './SignInPrompt';

interface Props {
  onSettings(s: PilotSettings): void;
  onSignIn(): void;
  onSignOut(): void;
  onDelete(): void;
  onOpen(view: 'myspots' | 'meetups' | 'moderation'): void;
  signingIn: boolean;
}

const base = import.meta.env.BASE_URL || '/';

export function Profile({ onSettings, onSignIn, onSignOut, onDelete, onOpen, signingIn }: Props) {
  const { user, settings } = useApp();
  const set = (p: Partial<PilotSettings>) => onSettings({ ...settings, ...p });
  return (
    <div data-testid="profile">
      {user ? (
        <>
          <h2>{t.hello(user.name)}</h2>
          {user.banned && <p className="note" style={{ color: 'var(--bad-ink)' }}>{t.bannedNote}</p>}
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn" onClick={() => onOpen('myspots')}>{t.mySpots}</button>
            <button type="button" className="btn" onClick={() => onOpen('meetups')}>{t.meetups}</button>
            {user.isAdmin && <button type="button" className="btn" onClick={() => onOpen('moderation')}>{t.moderation}</button>}
          </div>
        </>
      ) : (
        <>
          <h2>{t.guestTitle}</h2>
          <ul className="reasons good" style={{ margin: '10px 0 14px' }}>
            {t.signInWhy.map((x) => <li key={x}>{x}</li>)}
          </ul>
          <GoogleButton onClick={onSignIn} busy={signingIn} />
          <p className="note" style={{ textAlign: 'center' }}>{t.signInFree}</p>
          <button type="button" className="btn block" onClick={() => onOpen('meetups')}>{t.meetups}</button>
        </>
      )}

      <h3 className="section">{t.settingsTitle}</h3>
      <label className="field">
        {t.style}
        <select value={settings.style} onChange={(e) => set({ style: e.target.value as PilotSettings['style'] })}>
          {STYLE_IDS.map((s) => <option key={s} value={s}>{t.styles[s]}</option>)}
        </select>
      </label>
      <div className="field" role="group" aria-label={t.airportKeepOut}>
        {t.airportKeepOut}
        <div className="seg">
          {AIRPORT_KM.map((k) => (
            <button key={k} type="button" aria-pressed={settings.airportKm === k} onClick={() => set({ airportKm: k })}>{t.airportKm(k)}</button>
          ))}
        </div>
        <small>{t.airportKeepOutNote}</small>
      </div>
      <div className="field" role="group" aria-label={t.scanSize}>
        {t.scanSize}
        <div className="seg">
          {SCAN_KM.map((k) => (
            <button key={k} type="button" aria-pressed={settings.scanKm === k} onClick={() => set({ scanKm: k })}>{t.scanKm(k)}</button>
          ))}
        </div>
        <small>{t.scanSizeNote}</small>
      </div>
      <div className="field" role="group" aria-label={t.mapStyle}>
        {t.mapStyle}
        <div className="seg">
          <button type="button" aria-pressed={settings.map === 'street'} onClick={() => set({ map: 'street' })}>{t.mapStreet}</button>
          <button type="button" aria-pressed={settings.map === 'satellite'} onClick={() => set({ map: 'satellite' })}>{t.mapSatellite}</button>
        </div>
      </div>

      {user && (
        <div className="section" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button type="button" className="btn block" onClick={onSignOut}>{t.signOut}</button>
          <button type="button" className="btn danger block" onClick={onDelete}>{t.deleteAccount}</button>
        </div>
      )}
      <p className="section row" style={{ justifyContent: 'center', gap: 16 }}>
        <a href={`${base}privacy/`}>{t.privacy}</a>
        <a href={`${base}terms/`}>{t.terms}</a>
      </p>
      <p className="note" style={{ textAlign: 'center' }}>{t.appName} · {t.version} {__APP_VERSION__}</p>
    </div>
  );
}
