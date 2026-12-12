// Made-up detail-check results (terrain, buildings, fences, roads), assigned by spot order, so the
// v1 reference and the new tests exercise every detail branch of the score in the same way.
// Which made-up result a spot gets depends only on its OpenStreetMap id.
export function syntheticDetails(s) {
  let h = 0;
  for (const ch of String(s.id)) h = (h * 31 + ch.charCodeAt(0)) % 1000003;
  const k = h % 9;
  const D = Math.min(300, Math.max(60, Math.sqrt(s.area || 0) / 2)) + 100;
  const bld = [
    { n: 0, inside: 0, D }, { n: 2, inside: 0, D }, { n: 12, inside: 1, D }, { n: 40, inside: 5, D },
    { n: 400, inside: 0, D }, null, { n: 1, inside: 0, D }, { n: 25, inside: 2, D }, { n: 0, inside: 0, D },
  ][k];
  const acc = [
    { fence: 'none', road: 'public', gate: false, pubD: 20 }, { fence: 'full', road: 'public', gate: false, pubD: 0 },
    { fence: 'none', road: 'private', gate: false, pubD: null }, { fence: 'part', road: 'none', gate: false, pubD: null },
    { fence: 'none', road: 'none', gate: true, pubD: null }, null, { fence: 'none', road: 'none', gate: false, pubD: null },
    { fence: 'none', road: 'public', gate: false, pubD: 80 }, { fence: 'part', road: 'public', gate: false, pubD: 5 },
  ][k];
  const relief = [0, 12, 35, 80, null, 5, 61, 3, 20][k];
  const out = { relief };
  if (bld) out.bld = bld;
  else out.bldNone = true;
  if (acc) out.acc = acc;
  return out;
}
