// What a guest sees when they tap something that needs an account.
import { t } from '../strings';
import { Icon } from './Icon';

export function GoogleButton({ onClick, busy }: { onClick(): void; busy?: boolean }) {
  return (
    <button type="button" className="btn primary block" onClick={onClick} disabled={busy} data-testid="google-signin">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path fill="#fff" d="M21.8 10.2H12v3.9h5.6c-.5 2.5-2.7 4.1-5.6 4.1a6.2 6.2 0 1 1 4-10.9l2.9-2.8A10.2 10.2 0 1 0 12 22.2c5.9 0 9.9-4.1 9.9-10 0-.7 0-1.3-.1-2z" />
      </svg>
      {t.signInGoogle}
    </button>
  );
}

export function SignInPrompt({ onSignIn, onCancel, busy }: { onSignIn(): void; onCancel(): void; busy?: boolean }) {
  return (
    <div data-testid="signin-prompt">
      <h2>{t.signInTitle}</h2>
      <ul className="reasons good" style={{ margin: '12px 0 16px' }}>
        {t.signInWhy.map((x) => <li key={x}>{x}</li>)}
      </ul>
      <GoogleButton onClick={onSignIn} busy={busy} />
      <p className="note" style={{ textAlign: 'center' }}>{t.signInFree}</p>
      <button type="button" className="btn ghost block" onClick={onCancel}>
        <Icon name="close" size={16} /> {t.notNow}
      </button>
    </div>
  );
}
