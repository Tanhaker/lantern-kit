export type Route =
  | { kind: 'list' }
  | { kind: 'new' }
  | { kind: 'observation'; id: string };

const OBSERVATION_RE = /^#\/observation\/(.+)$/;

/** Parses `location.hash`. Anything unrecognised or malformed falls back to the list route. */
export function parseHashRoute(hash: string): Route {
  if (hash === '#/new') return { kind: 'new' };
  const match = OBSERVATION_RE.exec(hash);
  if (match !== null) {
    try {
      const id = decodeURIComponent(match[1] as string);
      if (id !== '') return { kind: 'observation', id };
    } catch {
      // Malformed percent-encoding: fall through to the list route.
    }
  }
  return { kind: 'list' };
}

export function routeToHash(route: Route): string {
  switch (route.kind) {
    case 'list':
      return '#/';
    case 'new':
      return '#/new';
    case 'observation':
      return `#/observation/${encodeURIComponent(route.id)}`;
  }
}

/** "ABCDEFGHIJKLMNOP" -> "ABCD EFGH IJKL MNOP". The final group may be short; no trailing space. */
export function groupSpaceCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1 ');
}
