import { useEffect, useRef, useState, type Ref } from 'react';
import type { SpaceManager } from '@lantern-kit/core';
import { LanternProvider, type GetPosition, type PhotoEncoder } from '@lantern-kit/ui';

import { AppShell } from './AppShell.js';
import { parseHashRoute, type Route } from './route.js';
import { observationSchema } from './lantern.schema.js';
import { NewObservationScreen } from './screens/NewObservationScreen.js';
import { ObservationDetailScreen } from './screens/ObservationDetailScreen.js';
import { ObservationListScreen } from './screens/ObservationListScreen.js';

export interface SurveyAppProps {
  /** Default '' (same-origin /api/sync/<space>). */
  serverUrl?: string;
  spaceManager?: SpaceManager;
  initialAirplaneMode?: boolean;
  /** Injectable geolocation source, forwarded to screens with geo fields. */
  getPosition?: GetPosition;
  /** Injectable photo encoder, forwarded to screens with photo fields. */
  encoder?: PhotoEncoder;
}

export interface ScreenProps {
  headingRef: Ref<HTMLHeadingElement>;
}

/** Shared by screens that need the injectable device inputs. */
export interface DeviceInputProps {
  getPosition?: GetPosition | undefined;
  encoder?: PhotoEncoder | undefined;
}

function renderScreen(
  route: Route,
  headingRef: Ref<HTMLHeadingElement>,
  device: DeviceInputProps,
): JSX.Element {
  switch (route.kind) {
    case 'new':
      return (
        <NewObservationScreen
          headingRef={headingRef}
          getPosition={device.getPosition}
          encoder={device.encoder}
        />
      );
    case 'observation':
      return (
        <ObservationDetailScreen
          headingRef={headingRef}
          id={route.id}
          getPosition={device.getPosition}
          encoder={device.encoder}
        />
      );
    case 'list':
      return <ObservationListScreen headingRef={headingRef} />;
  }
}

/** Mounted only once a space is open (inside LanternProvider). */
export function SurveyShellAndRoutes(props: DeviceInputProps = {}): JSX.Element {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHashChange = (): void => setHash(window.location.hash);
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const route = parseHashRoute(hash);
  const routeId = route.kind === 'observation' ? route.id : '';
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
      <main>{renderScreen(route, headingRef, props)}</main>
    </>
  );
}

export function SurveyApp(props: SurveyAppProps): JSX.Element {
  return (
    <LanternProvider
      schema={observationSchema}
      serverUrl={props.serverUrl ?? ''}
      {...(props.spaceManager !== undefined ? { spaceManager: props.spaceManager } : {})}
      {...(props.initialAirplaneMode !== undefined
        ? { initialAirplaneMode: props.initialAirplaneMode }
        : {})}
    >
      <SurveyShellAndRoutes getPosition={props.getPosition} encoder={props.encoder} />
    </LanternProvider>
  );
}
