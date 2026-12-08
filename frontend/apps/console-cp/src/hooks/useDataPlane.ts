// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

import {useGetGateways} from '@thunderid/configure-gateways';
import {useConfig} from '@thunderid/contexts';
import {useCallback, useMemo, useSyncExternalStore} from 'react';
import {useLocation} from 'react-router';
import {getSelectedGatewayId, setSelectedGatewayId, subscribeToSelectedGateway} from './selectedGateway';
import {ROUTE_SEGMENTS} from '../configs/RouteConfig';

/**
 * The first path segment of each page that works on what the selected gateway owns: its applications, users,
 * flows and the rest. What only this deployment holds (projects, gateways, deployment) is not among them.
 */
const DATA_PLANE_SEGMENTS: ReadonlySet<string> = new Set([
  ROUTE_SEGMENTS.applications,
  ROUTE_SEGMENTS.agents,
  ROUTE_SEGMENTS.agentTypes,
  ROUTE_SEGMENTS.userTypes,
  ROUTE_SEGMENTS.users,
  ROUTE_SEGMENTS.groups,
  ROUTE_SEGMENTS.roles,
  ROUTE_SEGMENTS.flows,
  ROUTE_SEGMENTS.connections,
  ROUTE_SEGMENTS.trustedIssuers,
  ROUTE_SEGMENTS.resourceServers,
  ROUTE_SEGMENTS.authorizationDetailTypes,
  ROUTE_SEGMENTS.organizationUnits,
  ROUTE_SEGMENTS.notificationTemplates,
  ROUTE_SEGMENTS.translations,
  ROUTE_SEGMENTS.design,
  ROUTE_SEGMENTS.verifiableCredentials,
  ROUTE_SEGMENTS.verifiablePresentations,
  ROUTE_SEGMENTS.settings,
]);

/**
 * Reports whether a page works on what the selected gateway owns, at the organization or in a project.
 */
export function isDataPlanePath(path: string): boolean {
  const segments = path.split('/').filter(Boolean);
  const inPage = segments[0] === ROUTE_SEGMENTS.project ? segments.slice(2) : segments;

  return inPage.length > 0 && DATA_PLANE_SEGMENTS.has(inPage[0]);
}

/** Whether the selected gateway is known yet, and whether there is one. */
export type DataPlaneStatus = 'loading' | 'ready' | 'unavailable';

/**
 * The selected gateway, which the pages that work on what a gateway owns run against.
 */
export interface DataPlane {
  /** Whether the open page is one of those pages. */
  active: boolean;
  status: DataPlaneStatus;
  gatewayId?: string;
  /** What the gateway is called. */
  name?: string;
  /** Where the gateway's own endpoints are reached by an application. */
  baseUrl?: string;
  /** Where the gateway's management API is reached: at the gateway's own address, or where `gateways.url_template` says. */
  serverUrl?: string;
  /** Every registered gateway, for choosing between them. */
  gateways: {id: string; name: string}[];
  /** Chooses the gateway the pages work on. */
  select: (gatewayId: string) => void;
}

/**
 * Resolves the gateway the pages work on, and whether the open page is one of them. With one gateway, that is the
 * gateway. With several, it is the one the admin chose, else the one marked default, else the first.
 */
export default function useDataPlane(): DataPlane {
  const {pathname} = useLocation();
  const {config} = useConfig();
  const {data: registered, isPending, isError} = useGetGateways();
  const selectedId = useSyncExternalStore(subscribeToSelectedGateway, getSelectedGatewayId);
  const urlTemplate = config.gateways?.url_template;
  const select = useCallback((gatewayId: string) => setSelectedGatewayId(gatewayId), []);
  const gateway =
    registered?.find((candidate) => candidate.id === selectedId) ??
    registered?.find((candidate) => candidate.isDefault) ??
    registered?.[0];
  const gateways = useMemo(
    () => (registered ?? []).map((candidate) => ({id: candidate.id, name: candidate.name})),
    [registered],
  );

  return useMemo((): DataPlane => {
    const active = isDataPlanePath(pathname);

    if (isPending) {
      return {active, status: 'loading', gateways: [], select};
    }
    if (isError || !gateway) {
      return {active, status: 'unavailable', gateways, select};
    }

    return {
      active,
      status: 'ready',
      gatewayId: gateway.id,
      name: gateway.name,
      baseUrl: gateway.baseUrl,
      serverUrl: (urlTemplate ? urlTemplate.replace('{id}', encodeURIComponent(gateway.id)) : gateway.baseUrl).replace(
        /\/+$/,
        '',
      ),
      gateways,
      select,
    };
  }, [pathname, isPending, isError, gateway, gateways, select, urlTemplate]);
}
