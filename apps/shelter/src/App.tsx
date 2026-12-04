import { useEffect, useRef, useState, type Ref } from 'react';
import type { SpaceManager } from '@lantern-kit/core';
import { LanternProvider } from '@lantern-kit/ui';

import { AppShell } from './AppShell.js';
import { parseHashRoute, type Route } from './route.js';
import { guestSchema } from './lantern.schema.js';
import { CheckInScreen } from './screens/CheckInScreen.js';
import { GuestDetailScreen } from './screens/GuestDetailScreen.js';
import { GuestListScreen } from './screens/GuestListScreen.js';

export interface ShelterAppProps {
  /** Default '' (same-origin /api/sync/<space>). */
  serverUrl?: string;
  spaceManager?: SpaceManager;
  initialAirplaneMode?: boolean;
}

export interface ScreenProps {
  headingRef: Ref<HTMLHeadingElement>;
}

function renderScreen(route: Route, headingRef: Ref<HTMLHeadingElement>): JSX.Element {
  switch (route.kind) {
    case 'list':
      return <GuestListScreen headingRef={headingRef} />;
    case 'check-in':
      return <CheckInScreen headingRef={headingRef} />;
    case 'guest':
      return <GuestDetailScreen headingRef={headingRef} id={route.id} />;
  }
}

/** Mounted only once a space is open (inside LanternProvider). */
export function ShelterShellAndRoutes(): JSX.Element {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHashChange = (): void => setHash(window.location.hash);
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const route = parseHashRoute(hash);
  const routeId = route.kind === 'guest' ? route.id : '';
  const headingRef = useRef<HTMLHeadingElement>(null);
  const routeKey = `${route.kind}:${routeId}`;
  const lastRouteKey = useRef(routeKey);

  useEffect(() => {
    // Compare with the key seen on mount, so the first render (and StrictMode's
    // double effect run) does not steal focus on a deep link.
    if (lastRouteKey.current === routeKey) return;
    lastRouteKey.current = routeKey;
    headingRef.current?.focus();
  }, [routeKey]);

  return (
    <>
      <AppShell />
      <main>{renderScreen(route, headingRef)}</main>
    </>
  );
}

export function ShelterApp(props: ShelterAppProps): JSX.Element {
  return (
    <LanternProvider
      schema={guestSchema}
      serverUrl={props.serverUrl ?? ''}
      {...(props.spaceManager !== undefined ? { spaceManager: props.spaceManager } : {})}
      {...(props.initialAirplaneMode !== undefined
        ? { initialAirplaneMode: props.initialAirplaneMode }
        : {})}
    >
      <ShelterShellAndRoutes />
    </LanternProvider>
  );
}
