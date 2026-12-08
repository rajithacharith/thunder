// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

import {useQuery} from '@tanstack/react-query';
import {useHiddenResources} from '@thunderid/contexts';
import {useThunderID} from '@thunderid/react';
import {useTranslation} from 'react-i18next';
import useDataPlane, {type DataPlaneStatus} from './useDataPlane';

/** How many of a listed resource are read to tell which are hidden: more than a project is meant to hold. */
const LISTED_PAGE = 100;

/** The part of a list's answer that a count reads. */
interface CountedList {
  totalResults?: number;
  applications?: {id?: string; clientId?: string}[];
  resourceServers?: {id?: string; identifier?: string}[];
}

/** What a count reads, and from where. */
interface CountReader {
  /** Reads how many of a listed resource, at a path of the gateway, there are. */
  read: (path: string) => Promise<number>;
  /** Whether the selected gateway is known, and so whether a count can be read yet. */
  status: DataPlaneStatus;
  /** Tells one gateway's counts from another's in a cache. */
  key: string;
}

/**
 * Reads how many of a listed resource the selected gateway holds, which is where the resources are. The
 * applications and resource servers the console keeps from view are not counted, so a count is what the list
 * beneath it shows.
 */
export function useCountReader(): CountReader {
  const {http} = useThunderID();
  const {status, serverUrl = ''} = useDataPlane();
  const {isHiddenApplication, isHiddenResourceServer, isHiddenResource} = useHiddenResources();

  const read = async (path: string): Promise<number> => {
    const kind = path.split(/[/?]/)[1];
    const separator = path.includes('?') ? '&' : '?';
    // These two are counted from their list, to leave the hidden ones out; the rest need only their total.
    const listed = kind === 'applications' || kind === 'resource-servers';
    const response = (await http.request({
      url: `${serverUrl}${path}${separator}limit=${listed ? LISTED_PAGE : 1}&offset=0`,
      method: 'GET',
    } as unknown as Parameters<typeof http.request>[0])) as {data: CountedList};
    const {totalResults = 0, applications = [], resourceServers = []} = response.data;

    if (kind === 'applications') {
      const hidden = applications.filter(
        (application) => isHiddenApplication(application.clientId) || isHiddenResource('application', application.id),
      );
      return totalResults - hidden.length;
    }
    if (kind === 'resource-servers') {
      const hidden = resourceServers.filter(
        (server) => isHiddenResourceServer(server.identifier) || isHiddenResource('resource_server', server.id),
      );
      return totalResults - hidden.length;
    }
    return totalResults;
  };

  return {read, status, key: serverUrl};
}

/** How many of a listed resource there are, once a path is known. */
function useCount(path: string | undefined): number | undefined {
  const {read, status, key} = useCountReader();
  return useQuery<number>({
    queryKey: ['organization-home-count', key, path],
    queryFn: () => read(path ?? ''),
    enabled: path !== undefined && status === 'ready',
    retry: false,
    staleTime: 60_000,
  }).data;
}

export const applicationsPath = (projectId: string): string =>
  `/applications?projectId=${encodeURIComponent(projectId)}`;
export const agentsPath = (projectId: string): string => `/agents?projectId=${encodeURIComponent(projectId)}`;

/** How many applications and agents a project holds, as a person reads it; empty until they are read. */
export default function useProjectCounts(projectId: string | undefined): string {
  const {t} = useTranslation();
  const applications = useCount(projectId ? applicationsPath(projectId) : undefined);
  const agents = useCount(projectId ? agentsPath(projectId) : undefined);
  const countOf = (count: number | undefined, key: string, one: string, other: string, none: string): string => {
    if (count === undefined) return '';
    if (count === 0) return t(`home:organization.${key}None`, none);
    return t(`home:organization.${key}`, {count, defaultValue_one: one, defaultValue_other: other});
  };
  return [
    countOf(applications, 'applications', '{{count}} application', '{{count}} applications', 'No applications'),
    countOf(agents, 'agents', '{{count}} agent', '{{count}} agents', 'No agents'),
  ]
    .filter(Boolean)
    .join(' · ');
}
