// A backend that lives in the browser. The end-to-end tests use it (VITE_BACKEND=mock) so they can
// sign in, save, review, share, report and plan meetups without a real Supabase project. It keeps
// the same rules as the database where the app could notice: one review per pilot per spot, three
// reports hide an item, banned pilots cannot post, meetups have a maximum, old meetups disappear.
import {
  BackendError, type Attendee, type Backend, type Box, type CacheRow, type Comment, type Flight, type Meetup, type NewMeetup,
  type NewPlace, type Photo, type Place, type ReportedItem, type ReportReason, type ReportTarget, type Review, type SavedSpot,
  type SpotRef, type User, type V1Spot,
} from './types';
import { importItems } from './v1import';

interface DB {
  seq: number;
  users: Record<string, User>;
  places: Place[];
  photos: Photo[];
  reviews: Review[];
  saved: (SavedSpot & { userId: string })[];
  flights: (Flight & { userId: string })[];
  reports: { target: ReportTarget; id: number; userId: string; reason: string }[];
  meetups: Meetup[];
  going: { meetupId: number; userId: string }[];
  comments: Comment[];
  settings: Record<string, unknown>;
}
const KEY = 'fpv2.mock.db';
const USER_KEY = 'fpv2.mock.user';

const empty = (): DB => ({
  seq: 1, users: {}, places: [], photos: [], reviews: [], saved: [], flights: [], reports: [], meetups: [], going: [], comments: [], settings: {},
});
const now = () => new Date().toISOString();
const inBox = (b: Box, lat: number, lon: number) => lat >= b.s && lat <= b.n && lon >= b.w && lon <= b.e;
const upcoming = (m: Meetup) => new Date(m.startsAt).getTime() > Date.now() - 24 * 3600e3;

export class MockBackend implements Backend {
  readonly kind = 'mock' as const;
  private tiles = new Map<string, CacheRow>();
  private listeners = new Set<(u: User | null) => void>();

  private load(): DB {
    try {
      return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch {
      return empty();
    }
  }
  private write(db: DB) {
    localStorage.setItem(KEY, JSON.stringify(db));
  }
  private change<T>(fn: (db: DB) => T): T {
    const db = this.load();
    const r = fn(db);
    this.write(db);
    return r;
  }
  private me(): User | null {
    const id = localStorage.getItem(USER_KEY);
    if (!id) return null;
    const db = this.load();
    return db.users[id] || null;
  }
  private need(): User {
    const u = this.me();
    if (!u) throw new BackendError('auth');
    return u;
  }
  private poster(): User {
    const u = this.need();
    if (u.banned) throw new BackendError('banned');
    return u;
  }
  private name(db: DB, id: string) {
    return db.users[id]?.name || 'Pilot';
  }

  async user() {
    return this.me();
  }
  onUserChange(cb: (u: User | null) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  async signIn(returnTo: string) {
    // the real sign-in leaves the page and comes back; do the same so the "finish what you
    // started" flow is tested
    const id = localStorage.getItem('fpv2.mock.nextUser') || 'pilot-1';
    this.change((db) => {
      if (!db.users[id]) db.users[id] = { id, name: id === 'pilot-1' ? 'Test' : id, isAdmin: id.startsWith('admin'), banned: false };
    });
    localStorage.setItem(USER_KEY, id);
    location.assign(returnTo);
  }
  async signOut() {
    localStorage.removeItem(USER_KEY);
    this.listeners.forEach((f) => f(null));
  }
  async deleteAccount() {
    const u = this.need();
    this.change((db) => {
      delete db.users[u.id];
      db.places = db.places.filter((x) => x.userId !== u.id);
      db.photos = db.photos.filter((x) => x.userId !== u.id);
      db.reviews = db.reviews.filter((x) => x.userId !== u.id);
      db.saved = db.saved.filter((x) => x.userId !== u.id);
      db.flights = db.flights.filter((x) => x.userId !== u.id);
      db.meetups = db.meetups.filter((x) => x.userId !== u.id);
      db.going = db.going.filter((x) => x.userId !== u.id);
      db.comments = db.comments.filter((x) => x.userId !== u.id);
      delete db.settings[u.id];
    });
    await this.signOut();
  }
  async loadSettings() {
    const u = this.need();
    return this.load().settings[u.id] ?? null;
  }
  async saveSettings(s: unknown) {
    const u = this.need();
    this.change((db) => (db.settings[u.id] = s));
  }

  async readTiles(version: number, tiles: { tx: number; ty: number }[]) {
    return tiles.map((t) => this.tiles.get(`${version}:${t.tx}:${t.ty}`)).filter((x): x is CacheRow => !!x);
  }
  async writeTile(version: number, tx: number, ty: number, payload: string) {
    this.need();
    this.tiles.set(`${version}:${tx}:${ty}`, { tx, ty, payload, writtenAt: now() });
  }

  async places(box: Box) {
    const me = this.me();
    return this.load().places.filter((p) => inBox(box, p.lat, p.lon) && (p.status === 'ok' || p.userId === me?.id || me?.isAdmin));
  }
  async place(id: number) {
    return this.load().places.find((p) => p.id === id) || null;
  }
  async addPlace(p: NewPlace) {
    const u = this.poster();
    return this.change((db) => {
      const row: Place = { ...p, id: db.seq++, userId: u.id, author: u.name, status: 'ok', createdAt: now() };
      db.places.push(row);
      return row;
    });
  }

  async photos(spotKey: string) {
    const me = this.me();
    return this.load().photos.filter((p) => p.spotKey === spotKey && (p.status === 'ok' || p.userId === me?.id || me?.isAdmin));
  }
  async addPhotos(spotKey: string, files: Blob[]) {
    const u = this.poster();
    const urls = await Promise.all(
      files.slice(0, 4).map(
        (f) =>
          new Promise<string>((ok) => {
            const r = new FileReader();
            r.onload = () => ok(String(r.result));
            r.readAsDataURL(f);
          }),
      ),
    );
    return this.change((db) =>
      urls.map((url) => {
        const p: Photo = { id: db.seq++, spotKey, userId: u.id, url, status: 'ok', createdAt: now() };
        db.photos.push(p);
        return p;
      }),
    );
  }
  async deletePhoto(id: number) {
    const u = this.need();
    this.change((db) => (db.photos = db.photos.filter((p) => !(p.id === id && (p.userId === u.id || u.isAdmin)))));
  }

  async reviews(spotKey: string) {
    const me = this.me();
    const db = this.load();
    return db.reviews
      .filter((r) => r.spotKey === spotKey && (r.status === 'ok' || r.userId === me?.id || me?.isAdmin))
      .map((r) => ({ ...r, author: this.name(db, r.userId) }));
  }
  async saveReview(spotKey: string, stars: number, comment: string) {
    const u = this.poster();
    if (!(stars >= 1 && stars <= 5)) throw new BackendError('other');
    this.change((db) => {
      const old = db.reviews.find((r) => r.spotKey === spotKey && r.userId === u.id);
      if (old) Object.assign(old, { stars, comment });
      else db.reviews.push({ id: db.seq++, spotKey, userId: u.id, author: u.name, stars, comment, status: 'ok', createdAt: now() });
    });
  }
  async deleteReview(id: number) {
    const u = this.need();
    this.change((db) => (db.reviews = db.reviews.filter((r) => !(r.id === id && (r.userId === u.id || u.isAdmin)))));
  }

  private find(db: DB, target: ReportTarget, id: number): { status: string; userId: string } | undefined {
    const list = { place: db.places, photo: db.photos, review: db.reviews, meetup: db.meetups, comment: db.comments }[target] as { id: number; status: string; userId: string }[];
    return list.find((x) => x.id === id);
  }
  async report(target: ReportTarget, id: number, reason: ReportReason, _note: string) {
    const u = this.need();
    this.change((db) => {
      if (db.reports.some((r) => r.target === target && r.id === id && r.userId === u.id)) throw new BackendError('duplicate');
      db.reports.push({ target, id, userId: u.id, reason });
      const item = this.find(db, target, id);
      if (item && item.status === 'ok' && db.reports.filter((r) => r.target === target && r.id === id).length >= 3) item.status = 'hidden';
    });
  }

  async saved() {
    const u = this.need();
    return this.load().saved.filter((s) => s.userId === u.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async save(spot: SpotRef, note = '') {
    const u = this.need();
    this.change((db) => {
      if (db.saved.some((s) => s.userId === u.id && s.spotKey === spot.key)) return;
      db.saved.push({ id: db.seq++, userId: u.id, spotKey: spot.key, lat: spot.lat, lon: spot.lon, name: spot.name, kind: spot.kind, note, createdAt: now() });
    });
  }
  async unsave(spotKey: string) {
    const u = this.need();
    this.change((db) => (db.saved = db.saved.filter((s) => !(s.userId === u.id && s.spotKey === spotKey))));
  }
  async setNote(spotKey: string, note: string) {
    const u = this.need();
    this.change((db) => {
      const s = db.saved.find((x) => x.userId === u.id && x.spotKey === spotKey);
      if (s) s.note = note;
    });
  }
  async flights() {
    const u = this.need();
    return this.load().flights.filter((s) => s.userId === u.id).sort((a, b) => b.flownOn.localeCompare(a.flownOn) || b.createdAt.localeCompare(a.createdAt));
  }
  async addFlight(spot: SpotRef, flownOn: string) {
    const u = this.need();
    this.change((db) => {
      db.flights.push({ id: db.seq++, userId: u.id, spotKey: spot.key, lat: spot.lat, lon: spot.lon, name: spot.name, flownOn, createdAt: now() });
    });
  }
  async deleteFlight(id: number) {
    const u = this.need();
    this.change((db) => (db.flights = db.flights.filter((f) => !(f.id === id && f.userId === u.id))));
  }
  async importV1(items: V1Spot[]) {
    const { saved, flights } = importItems(items);
    let ns = 0;
    for (const s of saved) {
      const before = (await this.saved()).length;
      await this.save(s.spot, s.note);
      if ((await this.saved()).length > before) ns++;
    }
    for (const f of flights) await this.addFlight(f.spot, f.flownOn);
    return { saved: ns, flights: flights.length };
  }

  async reported() {
    const u = this.need();
    if (!u.isAdmin) return [];
    const db = this.load();
    const out: ReportedItem[] = [];
    const seen = new Set<string>();
    for (const r of db.reports) {
      const k = r.target + r.id;
      if (seen.has(k)) continue;
      seen.add(k);
      const item = this.find(db, r.target, r.id) as (Record<string, unknown> & { status: string; userId: string }) | undefined;
      if (!item) continue;
      const rs = db.reports.filter((x) => x.target === r.target && x.id === r.id);
      out.push({
        target: r.target, id: r.id, userId: item.userId, author: this.name(db, item.userId), status: item.status, reports: rs.length,
        reasons: rs.map((x) => x.reason), title: String(item.name || item.spotName || item.comment || item.body || item.url || '').slice(0, 80),
        detail: String(item.notes || item.note || '').slice(0, 200),
      });
    }
    return out;
  }
  private admin() {
    const u = this.need();
    if (!u.isAdmin) throw new BackendError('auth');
  }
  async putBack(target: ReportTarget, id: number) {
    this.admin();
    this.change((db) => {
      const item = this.find(db, target, id);
      if (item) item.status = 'ok';
      db.reports = db.reports.filter((r) => !(r.target === target && r.id === id));
    });
  }
  async remove(target: ReportTarget, id: number) {
    this.admin();
    this.change((db) => {
      const k = { place: 'places', photo: 'photos', review: 'reviews', meetup: 'meetups', comment: 'comments' }[target] as 'places';
      (db[k] as { id: number }[]) = (db[k] as { id: number }[]).filter((x) => x.id !== id);
      db.reports = db.reports.filter((r) => !(r.target === target && r.id === id));
    });
  }
  async ban(userId: string) {
    this.admin();
    this.change((db) => {
      if (db.users[userId]) db.users[userId].banned = true;
    });
  }

  async meetups(box: Box) {
    const me = this.me();
    return this.load().meetups.filter((m) => inBox(box, m.lat, m.lon) && upcoming(m) && (m.status !== 'hidden' || m.userId === me?.id || me?.isAdmin));
  }
  async meetupsAt(spotKey: string) {
    return this.load().meetups.filter((m) => m.spotKey === spotKey && upcoming(m) && m.status !== 'hidden');
  }
  async meetup(id: number) {
    return this.load().meetups.find((m) => m.id === id) || null;
  }
  async createMeetup(m: NewMeetup) {
    const u = this.poster();
    if (new Date(m.startsAt).getTime() < Date.now()) throw new BackendError('other', 'past');
    return this.change((db) => {
      const row: Meetup = {
        id: db.seq++, userId: u.id, organiser: u.name, spotKey: m.spot.key, lat: m.spot.lat, lon: m.spot.lon, spotName: m.spot.name,
        startsAt: m.startsAt, note: m.note, maxPilots: m.maxPilots, going: 1, status: 'ok', createdAt: now(),
      };
      db.meetups.push(row);
      db.going.push({ meetupId: row.id, userId: u.id });
      return row;
    });
  }
  async cancelMeetup(id: number) {
    const u = this.need();
    this.change((db) => {
      const m = db.meetups.find((x) => x.id === id);
      if (m && (m.userId === u.id || u.isAdmin)) m.status = 'cancelled';
    });
  }
  async setGoing(id: number, going: boolean) {
    const u = going ? this.poster() : this.need();
    this.change((db) => {
      const m = db.meetups.find((x) => x.id === id);
      if (!m) return;
      const has = db.going.some((g) => g.meetupId === id && g.userId === u.id);
      if (going && !has) {
        if (m.status !== 'ok') throw new BackendError('other');
        if (m.maxPilots && m.going >= m.maxPilots) throw new BackendError('full');
        db.going.push({ meetupId: id, userId: u.id });
        m.going++;
      } else if (!going && has) {
        db.going = db.going.filter((g) => !(g.meetupId === id && g.userId === u.id));
        m.going--;
      }
    });
  }
  async myGoing() {
    const u = this.me();
    if (!u) return [];
    return this.load().going.filter((g) => g.userId === u.id).map((g) => g.meetupId);
  }
  async attendees(id: number): Promise<Attendee[]> {
    this.need(); // signed-in pilots only
    const db = this.load();
    return db.going.filter((g) => g.meetupId === id).map((g) => ({ userId: g.userId, name: this.name(db, g.userId) }));
  }
  async comments(meetupId: number) {
    const me = this.me();
    const db = this.load();
    return db.comments
      .filter((c) => c.meetupId === meetupId && (c.status === 'ok' || c.userId === me?.id || me?.isAdmin))
      .map((c) => ({ ...c, author: this.name(db, c.userId) }));
  }
  async addComment(meetupId: number, body: string) {
    const u = this.poster();
    this.change((db) => {
      db.comments.push({ id: db.seq++, meetupId, userId: u.id, author: u.name, body, status: 'ok', createdAt: now() });
    });
  }
  async deleteComment(id: number) {
    const u = this.need();
    this.change((db) => (db.comments = db.comments.filter((c) => !(c.id === id && (c.userId === u.id || u.isAdmin)))));
  }
}
