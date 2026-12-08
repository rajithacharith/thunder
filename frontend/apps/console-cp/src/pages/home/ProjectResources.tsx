// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

import {useQueries} from '@tanstack/react-query';
import {useProjectSelection} from '@thunderid/configure-projects';
import {useRoutes} from '@thunderid/contexts';
import {ButtonBase, Stack, Typography} from '@wso2/oxygen-ui';
import {
  Bot,
  Building,
  Group,
  ListChecks,
  LayoutGrid,
  Server,
  ShieldCheck,
  UsersRound,
  Workflow,
} from '@wso2/oxygen-ui-icons-react';
import type {JSX, ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {useNavigate} from 'react-router';
import type {RouteConfig} from '../../configs/RouteConfig';
import {useCountReader} from '../../hooks/useProjectCounts';

/** One kind of resource a project holds, where it is listed on the gateway and where its page is. */
interface ResourceKind {
  id: string;
  /** Where the gateway lists it. */
  path: string;
  icon: ReactNode;
  label: string;
  /** The page that lists them, inside the project. */
  page: string;
}

/**
 * What the project holds already, by kind, read from the selected gateway where the resources are. Each kind opens
 * its own list.
 */
export default function ProjectResources(): JSX.Element {
  const {t} = useTranslation();
  const navigate = useNavigate();
  const paths = useRoutes<RouteConfig>();
  const {selectedProject: project} = useProjectSelection();
  const {read, status, key} = useCountReader();

  const kinds: ResourceKind[] = [
    {
      id: 'applications',
      path: '/applications',
      icon: <LayoutGrid size={18} />,
      label: t('navigation:pages.applications', 'Applications'),
      page: paths.applications.list(),
    },
    {
      id: 'agents',
      path: '/agents',
      icon: <Bot size={18} />,
      label: t('navigation:pages.agents', 'Agents'),
      page: paths.agents.list(),
    },
    {
      id: 'resource-servers',
      path: '/resource-servers',
      icon: <Server size={18} />,
      label: t('navigation:pages.resourceServers', 'Resource servers'),
      page: paths.resourceServers.list(),
    },
    {
      id: 'authorization-detail-types',
      path: '/authorization-detail-types',
      icon: <ListChecks size={18} />,
      label: t('navigation:pages.authorizationDetailTypes', 'Intents'),
      page: paths.authorizationDetailTypes.list(),
    },
    {
      id: 'roles',
      path: '/roles',
      icon: <ShieldCheck size={18} />,
      label: t('navigation:pages.roles', 'Roles'),
      page: paths.roles.list(),
    },
    {
      id: 'flows',
      path: '/flows',
      icon: <Workflow size={18} />,
      label: t('navigation:pages.flows', 'Flows'),
      page: paths.flows.list(),
    },
    {
      id: 'users',
      path: '/users',
      icon: <UsersRound size={18} />,
      label: t('navigation:pages.users', 'Users'),
      page: paths.users.list(),
    },
    {
      id: 'groups',
      path: '/groups',
      icon: <Group size={18} />,
      label: t('navigation:pages.groups', 'Groups'),
      page: paths.groups.list(),
    },
    {
      id: 'organization-units',
      path: '/organization-units',
      icon: <Building size={18} />,
      label: t('navigation:pages.organizationUnits', 'Organization units'),
      page: paths.organizationUnits.list(),
    },
  ];
  const counts = useQueries({
    queries: kinds.map((kind: ResourceKind) => ({
      queryKey: ['project-resource-count', key, project?.id, kind.id],
      queryFn: () => read(`${kind.path}?projectId=${encodeURIComponent(project?.id ?? '')}`),
      enabled: status === 'ready' && project !== undefined,
      retry: false,
      staleTime: 30_000,
    })),
  });

  return (
    <Stack
      component="section"
      aria-label={t('home:project.resources.title', 'Resources in this project')}
      spacing={1.75}
      sx={{
        p: '20px 22px 22px',
        borderRadius: '12px',
        bgcolor: 'background.paper',
        border: 1,
        borderColor: 'divider',
      }}
      data-testid="project-resources"
    >
      <Typography component="h2" sx={{fontSize: 20, fontWeight: 600}}>
        {t('home:project.resources.title', 'Resources in this project')}
      </Typography>
      {status === 'unavailable' ? (
        <Typography variant="body2" color="text.secondary" data-testid="project-resources-unavailable">
          {t(
            'home:project.resources.unavailable',
            'Resources are read from the selected runtime. Register a runtime to see them here.',
          )}
        </Typography>
      ) : (
        <Stack
          sx={{
            display: 'grid',
            gridTemplateColumns: {xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(3, 1fr)'},
            gap: '10px',
          }}
        >
          {kinds.map((kind: ResourceKind, index: number) => (
            <ButtonBase
              key={kind.id}
              onClick={() => void navigate(kind.page)}
              sx={{
                display: 'flex',
                justifyContent: 'flex-start',
                gap: 1.5,
                px: 2,
                py: 1.5,
                textAlign: 'left',
                border: 1,
                borderColor: 'divider',
                borderRadius: 1,
                '&:hover': {bgcolor: 'action.hover'},
              }}
              data-testid={`project-resources-${kind.id}`}
            >
              {kind.icon}
              <Typography variant="body2" fontWeight={500} sx={{flex: 1, minWidth: 0}} noWrap>
                {kind.label}
              </Typography>
              <Typography variant="body2" color="text.secondary" data-testid={`project-resources-${kind.id}-count`}>
                {counts[index].data ?? '-'}
              </Typography>
            </ButtonBase>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
