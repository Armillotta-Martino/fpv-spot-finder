// The real backend: Supabase (Postgres with row-level security, Google sign-in, photo storage).
// Security lives in the database (supabase/migrations); this file only talks to it.
import { config } from '../../config';
import { createClient, type SupabaseClient, type User as AuthUser } from '@supabase/supabase-js';
import {
  BackendError, type Attendee, type Backend, type Box, type CacheRow, type Comment, type Flight, type Meetup, type NewMeetup,
  type NewPlace, type Photo, type Place, type ReportedItem, type ReportReason, type ReportTarget, type Review, type SavedSpot,
  type SpotRef, type User, type V1Spot,
} from './types';
import { importItems } from './v1import';

const BUCKET = 'place-photos';

type Row = Record<string, any>;

/** Turn a Supabase/Postgres error into one the app understands. */
function fail(e: { code?: string; message?: string; status?: number } | null): never {
  const code = e?.code || '';
  const msg = e?.message || '';
  if (code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || /does not exist|schema cache/i.test(msg)) throw new BackendError('not_ready', msg);
  if (code === '23505') throw new BackendError('duplicate', msg);
  if (/banned/i.test(msg)) throw new BackendError('banned', msg);
  if (/meetup is full/i.test(msg)) throw new BackendError('full', msg);
  if (code === '42501' || /row-level security/i.test(msg)) throw new BackendError('rate', msg);
  if (code === 'PGRST301' || e?.status === 401) throw new BackendError('auth', msg);
  throw new BackendError('other', msg);
}
const ok = <T>(r: { data: T | null; error: any }): T => {
  if (r.error) fail(r.error);
  return r.data as T;
};

const authorOf = (r: Row) => (r.profiles?.name as string | undefined) || 'Pilot';

export class SupabaseBackend implements Backend {
  readonly kind = 'supabase' as const;
  private sb: SupabaseClient;
  private me: User | null = null;
  private meFor: string | null = null;

  constructor(url: string, key: string) {
    this.sb = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' } });
  }

  private async profile(u: AuthUser | null): Promise<User | null> {
    if (!u) return (this.me = null);
    if (this.me && this.meFor === u.id) return this.me;
    const r = await this.sb.rpc('my_profile').maybeSingle();
    const p = r.data as Row | null;
    this.meFor = u.id;
    this.me = { id: u.id, name: p?.name || 'Pilot', isAdmin: !!p?.is_admin, banned: !!p?.banned };
    return this.me;
  }
  private async uid(): Promise<string> {
    const { data } = await this.sb.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw new BackendError('auth');
    return id;
  }

  async user() {
    const { data } = await this.sb.auth.getSession();
    return this.profile(data.session?.user ?? null);
  }
  onUserChange(cb: (u: User | null) => void) {
    const { data } = this.sb.auth.onAuthStateChange((_ev, session) => {
      // never await Supabase calls inside this callback (it can deadlock the client)
      setTimeout(() => void this.profile(session?.user ?? null).then(cb), 0);
    });
    return () => data.subscription.unsubscribe();
  }
  async signIn(returnTo: string) {
    const { error } = await this.sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnTo } });
    if (error) fail(error);
  }
  async signOut() {
    await this.sb.auth.signOut();
    this.me = null;
    this.meFor = null;
  }
  async deleteAccount() {
    const uid = await this.uid();
    // files first (the database cannot delete files from storage), then everything else in one go
    // stop if a step fails: deleting the account first would leave its photos public with no owner
    const list = await this.sb.storage.from(BUCKET).list(uid, { limit: 1000 });
    if (list.error) fail(list.error);
    const paths = (list.data || []).map((f) => `${uid}/${f.name}`);
    if (paths.length) {
      const rm = await this.sb.storage.from(BUCKET).remove(paths);
      if (rm.error) fail(rm.error);
    }
    ok(await this.sb.rpc('delete_my_account'));
    await this.signOut();
  }
  async loadSettings() {
    const uid = await this.uid();
    const r = ok(await this.sb.from('profile_settings').select('settings').eq('user_id', uid).maybeSingle()) as Row | null;
    return r?.settings ?? null;
  }
  async saveSettings(s: unknown) {
    const uid = await this.uid();
    ok(await this.sb.from('profile_settings').upsert({ user_id: uid, settings: s, updated_at: new Date().toISOString() }));
  }

  async readTiles(version: number, tiles: { tx: number; ty: number }[]): Promise<CacheRow[]> {
    if (!tiles.length) return [];
    const txs = [...new Set(tiles.map((t) => t.tx))],
      tys = [...new Set(tiles.map((t) => t.ty))];
    // only rows young enough to use: old ones would be downloaded just to be thrown away
    const since = new Date(Date.now() - config.cacheDays * 86400e3).toISOString();
    const rows = ok(await this.sb.from('scan_tiles').select('tx,ty,payload,written_at').eq('v', version).in('tx', txs).in('ty', tys).gt('written_at', since)) as Row[];
    const want = new Set(tiles.map((t) => `${t.tx}:${t.ty}`));
    return rows.filter((r) => want.has(`${r.tx}:${r.ty}`)).map((r) => ({ tx: r.tx, ty: r.ty, payload: r.payload, writtenAt: r.written_at }));
  }
  async writeTile(version: number, tx: number, ty: number, payload: string) {
    const uid = await this.uid();
    ok(await this.sb.from('scan_tiles').upsert({ v: version, tx, ty, payload, written_by: uid, written_at: new Date().toISOString() }));
  }

  private toPlace(r: Row): Place {
    return { id: r.id, userId: r.user_id, author: authorOf(r), lat: r.lat, lon: r.lon, kind: r.kind, name: r.name, notes: r.notes || '', rating: r.rating, status: r.status, createdAt: r.created_at };
  }
  async places(b: Box) {
    const rows = ok(
      await this.sb.from('places').select('*,profiles(name)').gte('lat', b.s).lte('lat', b.n).gte('lon', b.w).lte('lon', b.e).limit(500),
    ) as Row[];
    return rows.map((r) => this.toPlace(r));
  }
  async place(id: number) {
    const r = ok(await this.sb.from('places').select('*,profiles(name)').eq('id', id).maybeSingle()) as Row | null;
    return r ? this.toPlace(r) : null;
  }
  async addPlace(p: NewPlace) {
    const uid = await this.uid();
    const r = ok(await this.sb.from('places').insert({ ...p, user_id: uid }).select('*,profiles(name)').single()) as Row;
    return this.toPlace(r);
  }

  private photo(r: Row): Photo {
    return { id: r.id, spotKey: r.spot_key, userId: r.user_id, url: this.sb.storage.from(BUCKET).getPublicUrl(r.path).data.publicUrl, status: r.status, createdAt: r.created_at };
  }
  async photos(spotKey: string) {
    const rows = ok(await this.sb.from('place_photos').select('*').eq('spot_key', spotKey).order('created_at', { ascending: false }).limit(24)) as Row[];
    return rows.map((r) => this.photo(r));
  }
  async addPhotos(spotKey: string, files: Blob[]) {
    const uid = await this.uid();
    const out: Photo[] = [];
    for (const f of files.slice(0, 4)) {
      const path = `${uid}/${crypto.randomUUID()}.jpg`;
      const up = await this.sb.storage.from(BUCKET).upload(path, f, { contentType: 'image/jpeg', upsert: false });
      if (up.error) fail({ message: up.error.message });
      const r = await this.sb.from('place_photos').insert({ spot_key: spotKey, user_id: uid, path }).select('*').single();
      if (r.error) {
        await this.sb.storage.from(BUCKET).remove([path]);
        fail(r.error);
      }
      out.push(this.photo(r.data as Row));
    }
    return out;
  }
  async deletePhoto(id: number) {
    const r = ok(await this.sb.from('place_photos').select('path').eq('id', id).maybeSingle()) as Row | null;
    if (!r) return;
    await this.sb.storage.from(BUCKET).remove([r.path]);
    ok(await this.sb.from('place_photos').delete().eq('id', id));
  }

  async reviews(spotKey: string): Promise<Review[]> {
    const rows = ok(await this.sb.from('reviews').select('*,profiles(name)').eq('spot_key', spotKey).order('created_at', { ascending: false }).limit(100)) as Row[];
    return rows.map((r) => ({ id: r.id, spotKey: r.spot_key, userId: r.user_id, author: authorOf(r), stars: r.stars, comment: r.comment || '', status: r.status, createdAt: r.created_at }));
  }
  async saveReview(spotKey: string, stars: number, comment: string) {
    const uid = await this.uid();
    ok(await this.sb.from('reviews').upsert({ spot_key: spotKey, user_id: uid, stars, comment: comment || null }, { onConflict: 'spot_key,user_id' }));
  }
  async deleteReview(id: number) {
    ok(await this.sb.from('reviews').delete().eq('id', id));
  }
  async report(target: ReportTarget, id: number, reason: ReportReason, note: string) {
    const uid = await this.uid();
    ok(await this.sb.from('reports').insert({ target, target_id: id, user_id: uid, reason, note: note || null }));
  }

  async saved(): Promise<SavedSpot[]> {
    const rows = ok(await this.sb.from('saved_spots').select('*').order('created_at', { ascending: false }).range(0, 1999)) as Row[];
    return rows.map((r) => ({ id: r.id, spotKey: r.spot_key, lat: r.lat, lon: r.lon, name: r.name, kind: r.kind, note: r.note || '', createdAt: r.created_at }));
  }
  async save(s: SpotRef, note = '') {
    const uid = await this.uid();
    ok(await this.sb.from('saved_spots').upsert({ user_id: uid, spot_key: s.key, lat: s.lat, lon: s.lon, name: s.name.slice(0, 80) || 'Spot', kind: s.kind, note: note || null }, { onConflict: 'user_id,spot_key', ignoreDuplicates: true }));
  }
  async unsave(spotKey: string) {
    const uid = await this.uid();
    ok(await this.sb.from('saved_spots').delete().eq('user_id', uid).eq('spot_key', spotKey));
  }
  async setNote(spotKey: string, note: string) {
    const uid = await this.uid();
    ok(await this.sb.from('saved_spots').update({ note: note || null }).eq('user_id', uid).eq('spot_key', spotKey));
  }
  async flights(): Promise<Flight[]> {
    const rows = ok(await this.sb.from('flights').select('*').order('flown_on', { ascending: false }).order('created_at', { ascending: false }).range(0, 4999)) as Row[];
    return rows.map((r) => ({ id: r.id, spotKey: r.spot_key, lat: r.lat, lon: r.lon, name: r.name, flownOn: r.flown_on, createdAt: r.created_at }));
  }
  async addFlight(s: SpotRef, flownOn: string) {
    const uid = await this.uid();
    ok(await this.sb.from('flights').insert({ user_id: uid, spot_key: s.key, lat: s.lat, lon: s.lon, name: s.name.slice(0, 80) || 'Spot', flown_on: flownOn }));
  }
  async deleteFlight(id: number) {
    ok(await this.sb.from('flights').delete().eq('id', id));
  }
  async importV1(items: V1Spot[]) {
    const uid = await this.uid();
    const { saved, flights } = importItems(items);
    const before = (await this.saved()).length;
    for (let i = 0; i < saved.length; i += 200) {
      const rows = saved.slice(i, i + 200).map(({ spot, note }) => ({ user_id: uid, spot_key: spot.key, lat: spot.lat, lon: spot.lon, name: spot.name, kind: spot.kind, note: note || null }));
      ok(await this.sb.from('saved_spots').upsert(rows, { onConflict: 'user_id,spot_key', ignoreDuplicates: true }));
    }
    for (let i = 0; i < flights.length; i += 200) {
      const rows = flights.slice(i, i + 200).map(({ spot, flownOn }) => ({ user_id: uid, spot_key: spot.key, lat: spot.lat, lon: spot.lon, name: spot.name, flown_on: flownOn }));
      ok(await this.sb.from('flights').insert(rows));
    }
    return { saved: (await this.saved()).length - before, flights: flights.length };
  }

  async reported(): Promise<ReportedItem[]> {
    const rows = ok(await this.sb.rpc('reported_items')) as Row[];
    return rows.map((r) => ({
      target: r.target, id: r.id, title: r.title || '', detail: r.detail || '', userId: r.user_id, author: r.author || 'Pilot', status: r.status,
      reports: r.reports, reasons: r.reasons || [], lat: r.lat ?? undefined, lon: r.lon ?? undefined,
    }));
  }
  async putBack(target: ReportTarget, id: number) {
    ok(await this.sb.rpc('mod_put_back', { p_target: target, p_id: id }));
  }
  async remove(target: ReportTarget, id: number) {
    if (target === 'photo') {
      const r = (await this.sb.from('place_photos').select('path').eq('id', id).maybeSingle()).data as Row | null;
      if (r) await this.sb.storage.from(BUCKET).remove([r.path]);
    }
    ok(await this.sb.rpc('mod_remove', { p_target: target, p_id: id }));
  }
  async ban(userId: string) {
    ok(await this.sb.rpc('mod_ban', { p_user: userId }));
  }

  private meetupRow(r: Row): Meetup {
    return {
      id: r.id, userId: r.user_id, organiser: authorOf(r), spotKey: r.spot_key, lat: r.lat, lon: r.lon, spotName: r.spot_name, startsAt: r.starts_at,
      note: r.note || '', maxPilots: r.max_pilots, going: r.going, status: r.status, createdAt: r.created_at,
    };
  }
  async meetups(b: Box) {
    const rows = ok(
      await this.sb.from('meetups').select('*,profiles(name)').gte('lat', b.s).lte('lat', b.n).gte('lon', b.w).lte('lon', b.e).order('starts_at').limit(200),
    ) as Row[];
    return rows.map((r) => this.meetupRow(r));
  }
  async meetupsAt(spotKey: string) {
    const rows = ok(await this.sb.from('meetups').select('*,profiles(name)').eq('spot_key', spotKey).order('starts_at').limit(20)) as Row[];
    return rows.map((r) => this.meetupRow(r));
  }
  async meetup(id: number) {
    const r = ok(await this.sb.from('meetups').select('*,profiles(name)').eq('id', id).maybeSingle()) as Row | null;
    return r ? this.meetupRow(r) : null;
  }
  async createMeetup(m: NewMeetup) {
    const uid = await this.uid();
    const r = ok(
      await this.sb
        .from('meetups')
        .insert({ user_id: uid, spot_key: m.spot.key, lat: m.spot.lat, lon: m.spot.lon, spot_name: m.spot.name.slice(0, 80) || 'Spot', starts_at: m.startsAt, note: m.note || null, max_pilots: m.maxPilots })
        .select('*,profiles(name)')
        .single(),
    ) as Row;
    return this.meetupRow(r);
  }
  async cancelMeetup(id: number) {
    ok(await this.sb.rpc('cancel_meetup', { p_id: id }));
  }
  async setGoing(id: number, going: boolean) {
    const uid = await this.uid();
    if (going) {
      const r = await this.sb.from('meetup_attendees').insert({ meetup_id: id, user_id: uid });
      if (r.error && r.error.code !== '23505') fail(r.error);
    } else ok(await this.sb.from('meetup_attendees').delete().eq('meetup_id', id).eq('user_id', uid));
  }
  async myGoing() {
    const { data } = await this.sb.auth.getSession();
    const uid = data.session?.user.id;
    if (!uid) return [];
    const rows = ok(await this.sb.from('meetup_attendees').select('meetup_id').eq('user_id', uid)) as Row[];
    return rows.map((r) => r.meetup_id as number);
  }
  async attendees(id: number): Promise<Attendee[]> {
    const rows = ok(await this.sb.from('meetup_attendees').select('user_id,profiles(name)').eq('meetup_id', id).order('created_at')) as Row[];
    return rows.map((r) => ({ userId: r.user_id, name: authorOf(r) }));
  }
  async comments(meetupId: number): Promise<Comment[]> {
    const rows = ok(await this.sb.from('meetup_comments').select('*,profiles(name)').eq('meetup_id', meetupId).order('created_at').limit(200)) as Row[];
    return rows.map((r) => ({ id: r.id, meetupId: r.meetup_id, userId: r.user_id, author: authorOf(r), body: r.body, status: r.status, createdAt: r.created_at }));
  }
  async addComment(meetupId: number, body: string) {
    const uid = await this.uid();
    ok(await this.sb.from('meetup_comments').insert({ meetup_id: meetupId, user_id: uid, body }));
  }
  async deleteComment(id: number) {
    ok(await this.sb.from('meetup_comments').delete().eq('id', id));
  }
}
