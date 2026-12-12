import { createContext, useContext } from 'react';
import type { Backend, SpotRef, User } from '../lib/backend/types';
import type { PilotSettings } from '../lib/settings';

/** Something a guest tried that needs an account; finished after sign-in. */
export interface Pending {
  action: 'save' | 'flew' | 'review' | 'photos' | 'share' | 'report' | 'meetup' | 'going' | 'comment' | 'signin';
  spot?: SpotRef;
  extra?: Record<string, unknown>;
}

export interface Ctx {
  user: User | null;
  settings: PilotSettings;
  backend(): Promise<Backend>;
  toast(msg: string): void;
  /** Runs fn when signed in; otherwise shows the sign-in prompt and remembers what to finish. */
  needUser(p: Pending, fn: () => void): void;
  confirm(text: string, yes: string): Promise<boolean>;
  errorText(e: unknown): string;
}

export const AppCtx = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(AppCtx);
