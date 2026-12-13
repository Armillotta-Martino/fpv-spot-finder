// Unit tests never use the network: they run on recorded answers in packages/scoring/fixtures.
// A real request (to Overpass above all, which bans busy addresses) fails the test straight away.
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  throw new Error(`Unit tests must not use the network (tried ${url}). Use a recorded fixture or a mock.`);
};
