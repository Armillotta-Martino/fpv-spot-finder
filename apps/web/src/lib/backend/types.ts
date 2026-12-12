// What the app needs from its backend. Two implementations: Supabase (the real one) and a mock
// that lives in the browser (used by the end-to-end tests and when working offline).

export interface User {
  id: string;
  /** First name only; never the email or the full name. */
  name: string;
  isAdmin: boolean;
  banned: boolean;
}

/** Any spot a pilot can save, review, photograph or meet at. */
export interface SpotRef {
  key: string; // "osm:way123", "place:42" or "pin:7.85364,98.33024"
  lat: number;
  lon: number;
  name: string;
  kind: string;
}

export interface Place {
  id: number;
  userId: string;
  author: string;
  lat: number;
  lon: number;
  kind: string;
  name: string;
  notes: string;
  rating: number | null;
  status: 'ok' | 'hidden' | 'gone';
  createdAt: string;
}
export interface NewPlace {
  lat: number;
  lon: number;
  kind: string;
  name: string;
  notes: string;
  rating: number | null;
}

export interface Photo {
  id: number;
  spotKey: string;
  userId: string;
  url: string;
  status: 'ok' | 'hidden';
  createdAt: string;
}
export interface Review {
  id: number;
  spotKey: string;
  userId: string;
  author: string;
  stars: number;
  comment: string;
  status: 'ok' | 'hidden';
  createdAt: string;
}
export interface SavedSpot {
  id: number;
  spotKey: string;
  lat: number;
  lon: number;
  name: string;
  kind: string;
  note: string;
  createdAt: string;
}
export interface Flight {
  id: number;
  spotKey: string;
  lat: number;
  lon: number;
  name: string;
  flownOn: string; // YYYY-MM-DD
  createdAt: string;
}
export interface Meetup {
  id: number;
  userId: string;
  organiser: string;
  spotKey: string;
  lat: number;
  lon: number;
  spotName: string;
  startsAt: string; // ISO time
  note: string;
  maxPilots: number | null;
  going: number;
  status: 'ok' | 'hidden' | 'cancelled';
  createdAt: string;
}
export interface NewMeetup {
  spot: SpotRef;
  startsAt: string;
  note: string;
  maxPilots: number | null;
}
export interface Attendee {
  userId: string;
  name: string;
}
export interface Comment {
  id: number;
  meetupId: number;
  userId: string;
  author: string;
  body: string;
  status: 'ok' | 'hidden';
  createdAt: string;
}

export type ReportTarget = 'place' | 'photo' | 'review' | 'meetup' | 'comment';
export type ReportReason = 'wrong' | 'gone' | 'private' | 'danger' | 'spam' | 'other';
export interface ReportedItem {
  target: ReportTarget;
  id: number;
  title: string;
  detail: string;
  userId: string;
  author: string;
  status: string;
  reports: number;
  reasons: string[];
  lat?: number;
  lon?: number;
}

export interface CacheRow {
  tx: number;
  ty: number;
  payload: string;
  writtenAt: string;
}

export interface V1Spot {
  id?: string;
  name?: string;
  notes?: string;
  lat: number;
  lon: number;
  type?: string;
  snap?: { kind?: string; label?: string };
  flights?: { id?: string; d: string }[];
}

export type BackendErrorCode = 'not_ready' | 'banned' | 'rate' | 'auth' | 'duplicate' | 'full' | 'other';
export class BackendError extends Error {
  constructor(
    public code: BackendErrorCode,
    message?: string,
  ) {
    super(message || code);
  }
}

export interface Box {
  s: number;
  w: number;
  n: number;
  e: number;
}

export interface Backend {
  readonly kind: 'supabase' | 'mock';
  // accounts
  user(): Promise<User | null>;
  onUserChange(cb: (u: User | null) => void): () => void;
  /** Starts Google sign-in; the browser comes back to returnTo. */
  signIn(returnTo: string): Promise<void>;
  signOut(): Promise<void>;
  deleteAccount(): Promise<void>;
  loadSettings(): Promise<unknown | null>;
  saveSettings(s: unknown): Promise<void>;
  // shared scan cache
  readTiles(version: number, tiles: { tx: number; ty: number }[]): Promise<CacheRow[]>;
  writeTile(version: number, tx: number, ty: number, payload: string): Promise<void>;
  // community spots
  places(box: Box): Promise<Place[]>;
  place(id: number): Promise<Place | null>;
  addPlace(p: NewPlace): Promise<Place>;
  // photos and reviews (any spot)
  photos(spotKey: string): Promise<Photo[]>;
  addPhotos(spotKey: string, files: Blob[]): Promise<Photo[]>;
  deletePhoto(id: number): Promise<void>;
  reviews(spotKey: string): Promise<Review[]>;
  saveReview(spotKey: string, stars: number, comment: string): Promise<void>;
  deleteReview(id: number): Promise<void>;
  report(target: ReportTarget, id: number, reason: ReportReason, note: string): Promise<void>;
  // my spots
  saved(): Promise<SavedSpot[]>;
  save(spot: SpotRef, note?: string): Promise<void>;
  unsave(spotKey: string): Promise<void>;
  setNote(spotKey: string, note: string): Promise<void>;
  flights(): Promise<Flight[]>;
  addFlight(spot: SpotRef, flownOn: string): Promise<void>;
  deleteFlight(id: number): Promise<void>;
  importV1(items: V1Spot[]): Promise<{ saved: number; flights: number }>;
  // moderation (profiles.is_admin only)
  reported(): Promise<ReportedItem[]>;
  putBack(target: ReportTarget, id: number): Promise<void>;
  remove(target: ReportTarget, id: number): Promise<void>;
  ban(userId: string): Promise<void>;
  // meetups
  meetups(box: Box): Promise<Meetup[]>;
  meetupsAt(spotKey: string): Promise<Meetup[]>;
  meetup(id: number): Promise<Meetup | null>;
  createMeetup(m: NewMeetup): Promise<Meetup>;
  cancelMeetup(id: number): Promise<void>;
  setGoing(id: number, going: boolean): Promise<void>;
  myGoing(): Promise<number[]>;
  attendees(id: number): Promise<Attendee[]>;
  comments(meetupId: number): Promise<Comment[]>;
  addComment(meetupId: number, body: string): Promise<void>;
  deleteComment(id: number): Promise<void>;
}
