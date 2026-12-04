export type Route =
  | { kind: 'list' }
  | { kind: 'check-in' }
  | { kind: 'guest'; id: string };

const GUEST_RE = /^#\/guest\/(.+)$/;

/** Parses `location.hash`. Anything unrecognised or malformed falls back to the list route. */
export function parseHashRoute(hash: string): Route {
  if (hash === '#/check-in') return { kind: 'check-in' };
  const match = GUEST_RE.exec(hash);
  if (match !== null) {
    try {
      const id = decodeURIComponent(match[1] as string);
      if (id !== '') return { kind: 'guest', id };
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
    case 'check-in':
      return '#/check-in';
    case 'guest':
      return `#/guest/${encodeURIComponent(route.id)}`;
  }
}

/** "ABCDEFGHIJKLMNOP" -> "ABCD EFGH IJKL MNOP". The final group may be short; no trailing space. */
export function groupSpaceCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1 ');
}
