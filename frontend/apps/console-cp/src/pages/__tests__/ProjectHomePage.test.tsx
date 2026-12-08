// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

import {HiddenResourcesProvider, RoutesProvider} from '@thunderid/contexts';
import {render, screen, userEvent, waitFor} from '@thunderid/test-utils';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {projectRouteConfig} from '../../configs/RouteConfig';
import ProjectHomePage from '../ProjectHomePage';

const navigate = vi.fn();
const request = vi.fn();
// The default gateway, where the project's resources are.
const dataPlane = vi.hoisted(() => ({status: 'ready' as 'loading' | 'ready' | 'unavailable'}));
vi.mock('../../hooks/useDataPlane', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useDataPlane')>()),
  default: () => ({
    active: false,
    status: dataPlane.status,
    gatewayId: 'gw-1',
    serverUrl: 'https://cp.test/gateways/gw-1/proxy',
  }),
}));
vi.mock('@thunderid/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@thunderid/react')>()),
  useThunderID: () => ({http: {request}}),
}));
vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useNavigate: () => navigate,
}));

/** The home as the project's route renders it: every link it makes stays in the project. */
function renderInShop(): void {
  render(
    <HiddenResourcesProvider hidden={{applicationClientIds: ['ADMIN_CONSOLE']}}>
      <RoutesProvider paths={projectRouteConfig('shop')}>
        <ProjectHomePage />
      </RoutesProvider>
    </HiddenResourcesProvider>,
  );
}

vi.mock('@thunderid/configure-projects', () => ({
  useProjectSelection: () => ({selectedProject: {id: 'p-shop', handle: 'shop', displayName: 'Shop'}}),
}));

vi.mock('@thunderid/configure-gateways', async (importOriginal) => ({
  gatewayColor: (await importOriginal<typeof import('@thunderid/configure-gateways')>()).gatewayColor,
}));

/** What the runtime lists for each kind of resource, with the applications and resource servers it holds. */
const listed: Record<string, unknown> = {
  applications: {
    totalResults: 3,
    applications: [
      {id: 'a1', clientId: 'SHOP'},
      {id: 'a2', clientId: 'ADMIN_CONSOLE'},
      {id: 'a3', clientId: 'APP'},
    ],
  },
  agents: {totalResults: 1},
  'resource-servers': {
    totalResults: 2,
    resourceServers: [
      {id: 'r1', identifier: 'orders'},
      {id: 'r2', identifier: 'x'},
    ],
  },
  roles: {totalResults: 4},
  flows: {totalResults: 7},
  users: {totalResults: 0},
};

describe('ProjectHomePage', () => {
  beforeEach(() => {
    dataPlane.status = 'ready';
    request.mockReset();
    request.mockImplementation((call: {url: string}) => {
      const kind = call.url.replace('https://cp.test/gateways/gw-1/proxy/', '').split('?')[0];
      return Promise.resolve({data: listed[kind] ?? {totalResults: 0}});
    });
  });

  it('is the overview of the project the route names, with no mention of deploying', () => {
    renderInShop();

    expect(screen.getByText('SHOP')).toBeInTheDocument();
    expect(screen.queryByText(/deploy|promote|pipeline/i)).not.toBeInTheDocument();
  });

  it('offers four kinds of resource at once, in one row, by their names alone', () => {
    renderInShop();

    const onboard = screen.getByTestId('project-onboard');
    expect(onboard.querySelectorAll('[data-testid^="project-onboard-"]')).toHaveLength(4);
    expect(screen.getByText('Web application')).toBeInTheDocument();
    expect(screen.queryByText('Sign users in with OpenID Connect')).not.toBeInTheDocument();
  });

  it("opens a kind's setup inside the project", async () => {
    renderInShop();

    await userEvent.click(screen.getByText('Web application'));

    expect(navigate).toHaveBeenCalledWith('/project/shop/applications/types?type=FULL_STACK');
  });

  it('shows what the project holds already, read from the default runtime for the project alone', async () => {
    renderInShop();

    await waitFor(() => {
      expect(screen.getByTestId('project-resources-flows-count')).toHaveTextContent('7');
    });
    expect(screen.getByTestId('project-resources-agents-count')).toHaveTextContent('1');
    expect(screen.getByTestId('project-resources-roles-count')).toHaveTextContent('4');
    expect(screen.getByTestId('project-resources-users-count')).toHaveTextContent('0');
    const urls = request.mock.calls.map((args: unknown[]) => (args[0] as {url: string}).url);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).toMatch(/^https:\/\/cp\.test\/gateways\/gw-1\/proxy\/[a-z-]+\?projectId=p-shop&limit=\d+&offset=0$/);
    }
  });

  it('leaves out the applications the console keeps from view, as the list does', async () => {
    renderInShop();

    // ADMIN_CONSOLE is hidden: three listed, two shown. The resource servers are all shown.
    await waitFor(() => {
      expect(screen.getByTestId('project-resources-applications-count')).toHaveTextContent('2');
    });
    expect(screen.getByTestId('project-resources-resource-servers-count')).toHaveTextContent('2');
  });

  it("opens a kind's list inside the project", async () => {
    renderInShop();

    await userEvent.click(screen.getByTestId('project-resources-roles'));

    expect(navigate).toHaveBeenCalledWith('/project/shop/roles');
  });

  it('reads nothing until the default runtime is known', () => {
    dataPlane.status = 'loading';
    renderInShop();

    expect(request).not.toHaveBeenCalled();
    expect(screen.getByTestId('project-resources-flows-count')).toHaveTextContent('-');
  });

  it('says where the resources come from when there is no default runtime', () => {
    dataPlane.status = 'unavailable';
    renderInShop();

    expect(request).not.toHaveBeenCalled();
    expect(screen.getByTestId('project-resources-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('project-resources-flows')).not.toBeInTheDocument();
  });
});
