// What an OpenStreetMap feature is, for a drone pilot: a kind of spot, a place to avoid, or
// private land. Ported from v1 (index.html, "classification"); SCORING.md explains every rule.

export type Tags = Record<string, string>;

export type Kind =
  | 'closed' | 'bando' | 'ruins' | 'works' | 'site' | 'rail' | 'quarry' | 'dam' | 'view' | 'water'
  | 'cliff' | 'peak' | 'lot' | 'beach' | 'open' | 'meadow' | 'farm' | 'grass' | 'park' | 'reserve'
  | 'pin';

const dis = (t: Tags) => !!((t.disused && t.disused !== 'no') || (t.abandoned && t.abandoned !== 'no'));

// closed hotels, resorts, zoos, water parks, stadiums, malls: the big bandos are often tagged this way, not as a building
const VENUE =
  /^(hotel|resort|motel|hostel|guest_house|chalet|apartments?|attraction|zoo|theme_park|museum|aquarium|camp_site|water_park|amusement_arcade|stadium|sports_centre|sports_hall|ice_rink|bowling_alley|horse_riding|track|park|garden|golf_course|yes)$/;

export const closedVenue = (t: Tags) =>
  t.landuse !== 'construction' &&
  ([t['abandoned:tourism'], t['disused:tourism'], t['abandoned:leisure'], t['disused:leisure']].some((v) => VENUE.test(v || '')) ||
    (dis(t) && (VENUE.test(t.tourism || '') || VENUE.test(t.leisure || ''))) ||
    /^(mall|department_store|supermarket)$/.test(t['abandoned:shop'] || t['disused:shop'] || ''));

// names that say "abandoned": Thai ร้าง (but not สร้าง, "to build"), Italian "ex …", "rudere", "dismesso", and others
export const NAME_ABAND =
  /(?<!ส)ร้าง|abbandonat|dismess|\bruder[ei]\b|diroccat|fatiscent|\babandoned\b|\bderelict\b|\bdisused\b|verlassen|abandonn|abandonad/i;

export function nameBando(t: Tags) {
  const n = [t.name, t['name:en'], t['name:it'], t['name:th']].filter(Boolean).join(' ');
  if (!n) return false;
  if (t.highway || t.route || t.place || t.boundary || t.public_transport || t.waterway || t.admin_level ||
    (t.railway && !/^(abandoned|disused)$/.test(t.railway)))
    return false;
  if (NAME_ABAND.test(n)) return true;
  // "Ex Fornace", "Ex Cava": only when nothing says it is an active business today
  return /^ex[ -]\S/i.test(t.name || '') && !t.shop && !t.amenity && !t.office && !t.tourism && !t.craft &&
    !t.healthcare && !t.club && !t.leisure && !t.sport;
}

/** [test, label, kind, point-like (kept even when smaller than the minimum area)] — first match wins */
export const TYPES: [(t: Tags) => unknown, string, Kind, boolean][] = [
  // a shop or bar marked closed, with no abandoned building: usually the building is reused, so not a bando
  [(t) => (t['disused:amenity'] || t['disused:shop']) && !t['abandoned:building'] && !t['disused:building'] &&
    !(t.building && dis(t)) && !/^(ruins|abandoned)$/.test(t.building || '') && !t['abandoned:amenity'] &&
    !(t.building && closedVenue(t)), 'Closed business (rarely a bando)', 'closed', true],
  [(t) => t['abandoned:building'] || t['disused:building'] || (t.building && dis(t)) ||
    /^(ruins|abandoned)$/.test(t.building || '') || t['abandoned:amenity'] || t['disused:amenity'],
    'Abandoned building (bando)', 'bando', true],
  [closedVenue, 'Abandoned hotel, park or attraction', 'bando', true],
  [(t) => t.historic === 'ruins' || t.ruins === 'yes', 'Ruins', 'ruins', true],
  [(t) => t['abandoned:man_made'] || t['disused:man_made'] || t['abandoned:landuse'] || t['disused:landuse'] ||
    ((t.landuse === 'industrial' || t.man_made === 'works') && dis(t)), 'Disused industrial site', 'works', true],
  [(t) => t.landuse === 'construction' || t.building === 'construction', 'Construction site (may be stalled)', 'site', true],
  [(t) => /^(abandoned|disused)$/.test(t.railway || ''), 'Abandoned railway', 'rail', true],
  [(t) => t.landuse === 'quarry', 'Quarry', 'quarry', true],
  [(t) => t.waterway === 'dam' || t.man_made === 'dam', 'Dam', 'dam', true],
  [(t) => t.tourism === 'viewpoint', 'Viewpoint', 'view', true],
  [(t) => t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin', 'Lake / reservoir', 'water', false],
  [(t) => t.natural === 'cliff', 'Cliff / ridge', 'cliff', true],
  [(t) => t.natural === 'peak', 'Hilltop / peak', 'peak', true],
  [(t) => t.landuse === 'brownfield' || t.landuse === 'landfill', 'Brownfield / empty lot', 'lot', true],
  [nameBando, 'Likely abandoned (from its name)', 'bando', true],
  [(t) => t.natural === 'beach' || t.natural === 'sand', 'Beach / sand', 'beach', false],
  [(t) => /^(heath|grassland|scrub|bare_rock)$/.test(t.natural || ''), 'Open heath / grassland', 'open', false],
  [(t) => /^(meadow|greenfield|village_green)$/.test(t.landuse || '') || t.leisure === 'common', 'Meadow / open field', 'meadow', false],
  [(t) => t.landuse === 'farmland', 'Farmland', 'farm', false],
  [(t) => t.landuse === 'grass', 'Grass area', 'grass', false],
  [(t) => t.leisure === 'park', 'Park', 'park', false],
  [(t) => t.leisure === 'nature_reserve', 'Nature reserve', 'reserve', false],
];

export const typeOf = (t: Tags) => TYPES.find(([f]) => f(t));

/** The first label of each kind, e.g. bando → "Abandoned building (bando)". */
export const KIND_LABEL: Record<string, string> = Object.fromEntries([...TYPES].reverse().map((t) => [t[2], t[1]]));
KIND_LABEL.pin = 'Pinned place';

/** Short names for the spot card. */
export const KIND_SHORT: Record<Kind, string> = {
  closed: 'Closed business', bando: 'Bando', ruins: 'Ruins', works: 'Old industrial site', site: 'Building site',
  rail: 'Old railway', quarry: 'Quarry', dam: 'Dam', view: 'Viewpoint', water: 'Lake', cliff: 'Cliff',
  peak: 'Hilltop', lot: 'Empty lot', beach: 'Beach', open: 'Open land', meadow: 'Field', farm: 'Farmland',
  grass: 'Grass', park: 'Park', reserve: 'Nature reserve', pin: 'Place',
};

/** Places to avoid: [test, label, no-fly within (m), warn within (m), score penalty]. Rough distances, not official zones. */
export type Avoid = [(t: Tags) => boolean, string, number, number, number];
export const AVOID: Avoid[] = [
  [(t) => t.historic === 'palace' || t.building === 'palace' || /royal palace|พระราชวัง|พระตำหนัก/i.test(t.name || ''), 'Royal palace', 1000, 2000, 20],
  [(t) => t.amenity === 'prison', 'Prison', 500, 800, 15],
  [(t) => t.office === 'diplomatic' || t.amenity === 'embassy', 'Embassy', 150, 300, 15],
  [(t) => t.office === 'government' || t.amenity === 'townhall' || t.amenity === 'courthouse', 'Government building', 100, 300, 10],
  [(t) => t.power === 'plant' || t.power === 'substation', 'Power station', 100, 250, 10],
  [(t) => t.amenity === 'hospital', 'Hospital', 0, 300, 15],
  [(t) => t.amenity === 'school' || t.amenity === 'kindergarten', 'School', 0, 300, 15],
  [(t) => t.amenity === 'police', 'Police station', 0, 200, 6],
  [(t) => t.leisure === 'stadium', 'Stadium (crowds on event days)', 0, 300, 8],
  [(t) => t.landuse === 'port' || t.industrial === 'port', 'Port', 0, 300, 6],
];
export const avoidIndex = (t: Tags) => AVOID.findIndex(([f]) => f(t));

// land that is private or not for flying even if it looks open from above
const PRIV_AM: Tags = {
  school: 'School grounds', kindergarten: 'School grounds', university: 'University grounds',
  college: 'College grounds', hospital: 'Hospital grounds', grave_yard: 'Cemetery',
};
export const privOf = (t: Tags): string | null =>
  t.leisure === 'golf_course' || t.golf ? 'Golf course'
    : t.leisure === 'resort' || /^(resort|hotel|camp_site|theme_park)$/.test(t.tourism || '') ? 'Resort / hotel grounds'
      : t.landuse === 'cemetery' ? 'Cemetery'
        : PRIV_AM[t.amenity] || (/^(private|no)$/.test(t.access || '') && (t.landuse || t.leisure) ? 'Private land' : null);

/** Kinds that are in towns by nature (bandos, ruins, works, building sites). */
export const URBAN = new Set<Kind>(['bando', 'ruins', 'works', 'site']);
