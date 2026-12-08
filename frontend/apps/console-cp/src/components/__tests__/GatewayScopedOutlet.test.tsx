// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

import {QueryClient, QueryClientProvider, useQueryClient} from '@tanstack/react-query';
import {render, screen, waitFor} from '@testing-library/react';
import {
  AdministrationModes,
  AdministrationProvider,
  ConfigContext,
  ProjectScopeProvider,
  useAdministrationOperation,
  useConfig,
  useRuntimeUrl,
  type ConfigContextType,
} from '@thunderid/contexts';
import {ThunderIDContext, useThunderID} from '@thunderid/react';
import {useEffect, type ReactNode} from 'react';
import {MemoryRouter, Route, Routes} from 'react-router';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {DataPlane} from '../../hooks/useDataPlane';
import GatewayScopedOutlet from '../GatewayScopedOutlet';

let mockDataPlane: DataPlane;
vi.mock('../../hooks/useDataPlane', () => ({default: () => mockDataPlane}));

vi.mock('@thunderid/components', () => ({
  PageLoader: () => <div data-testid="loader" />,
  ServerCapabilitiesProvider: ({children}: {children: ReactNode}) => <div data-testid="capabilities">{children}</div>,
}));

const ready: DataPlane = {
  active: true,
  status: 'ready',
  gatewayId: 'gw-1',
  baseUrl: 'https://gateway.example.com',
  serverUrl: 'https://cp.example.com/gateways/gw-1/proxy',
  gateways: [],
  select: vi.fn(),
};

const deployment = {getServerUrl: () => 'https://cp.example.com'} as unknown as ConfigContextType;
const deploymentClient = new QueryClient();
const request = vi.fn<(config: unknown) => Promise<unknown>>();
const deploymentSdk = {
  http: {request, requestAll: vi.fn()},
  baseUrl: 'https://auth.example.com',
  endpoints: {usersMe: 'https://cp.example.com/users/me', users: 'https://cp.example.com/users'},
} as unknown as React.ContextType<typeof ThunderIDContext>;

function Page(): ReactNode {
  const {getServerUrl} = useConfig();
  const client = useQueryClient();
  const sdk = useThunderID();
  return (
    <>
      <span data-testid="server">{getServerUrl()}</span>
      <span data-testid="runtime">{useRuntimeUrl()}</span>
      <span data-testid="own-client">{String(client !== deploymentClient)}</span>
      <span data-testid="sdk-base">{sdk.baseUrl}</span>
      <span data-testid="sdk-flow">{sdk.endpoints?.flowExecute}</span>
      <span data-testid="sdk-users">{sdk.endpoints?.users}</span>
      <span data-testid="sdk-users-me">{sdk.endpoints?.usersMe}</span>
      <span data-testid="users-create">{String(useAdministrationOperation('users', 'create'))}</span>
    </>
  );
}

function renderPage(): void {
  render(
    <ConfigContext.Provider value={deployment}>
      <AdministrationProvider administration={{mode: AdministrationModes.NATIVE}}>
        <QueryClientProvider client={deploymentClient}>
          <ThunderIDContext.Provider value={deploymentSdk}>
            <MemoryRouter initialEntries={['/page']}>
              <Routes>
                <Route element={<GatewayScopedOutlet />}>
                  <Route path="/page" element={<Page />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </ThunderIDContext.Provider>
        </QueryClientProvider>
      </AdministrationProvider>
    </ConfigContext.Provider>,
  );
}

describe('GatewayScopedOutlet', () => {
  beforeEach(() => {
    mockDataPlane = ready;
  });

  it('runs a page that works on what the default runtime owns against that runtime, with its own capabilities, cache and endpoints', () => {
    renderPage();

    expect(screen.getByTestId('server')).toHaveTextContent('https://cp.example.com/gateways/gw-1/proxy');
    expect(screen.getByTestId('runtime')).toHaveTextContent('https://gateway.example.com');
    expect(screen.getByTestId('own-client')).toHaveTextContent('true');
    expect(screen.getByTestId('capabilities')).toBeInTheDocument();
  });

  it("runs the SDK's components against the runtime too, and keeps the signed-in admin's own profile", () => {
    renderPage();

    expect(screen.getByTestId('sdk-base')).toHaveTextContent('https://cp.example.com/gateways/gw-1/proxy');
    expect(screen.getByTestId('sdk-flow')).toHaveTextContent('https://cp.example.com/gateways/gw-1/proxy/flow/execute');
    expect(screen.getByTestId('sdk-users')).toHaveTextContent('https://cp.example.com/gateways/gw-1/proxy/users');
    expect(screen.getByTestId('sdk-users-me')).toHaveTextContent('https://cp.example.com/users/me');
  });

  it("runs the runtime's lifecycle operations through its administration flows", () => {
    renderPage();

    expect(screen.getByTestId('users-create')).toHaveTextContent(AdministrationModes.FLOW);
  });

  it('leaves a page that works on this deployment as it is', () => {
    mockDataPlane = {...ready, active: false};
    renderPage();

    expect(screen.getByTestId('server')).toHaveTextContent('https://cp.example.com');
    expect(screen.getByTestId('own-client')).toHaveTextContent('false');
    expect(screen.getByTestId('sdk-base')).toHaveTextContent('https://auth.example.com');
    expect(screen.getByTestId('sdk-flow')).toBeEmptyDOMElement();
    expect(screen.getByTestId('users-create')).toHaveTextContent(AdministrationModes.NATIVE);
    expect(screen.queryByTestId('capabilities')).not.toBeInTheDocument();
  });

  it('shows nothing of the page, and makes none of its requests, until the default runtime is known', () => {
    mockDataPlane = {active: true, status: 'loading', gateways: [], select: vi.fn()};
    renderPage();

    expect(screen.getByTestId('loader')).toBeInTheDocument();
    expect(screen.queryByTestId('server')).not.toBeInTheDocument();
  });

  it('says so, and leads to the runtimes, when there is no runtime', () => {
    mockDataPlane = {active: true, status: 'unavailable', gateways: [], select: vi.fn()};
    renderPage();

    expect(screen.getByText('No runtime')).toBeInTheDocument();
    expect(screen.getByRole('link', {name: 'Open runtimes'})).toHaveAttribute('href', '/gateways');
    expect(screen.queryByTestId('server')).not.toBeInTheDocument();
  });

  describe('starting a flow inside a project', () => {
    function StartFlow({config}: {config: Record<string, unknown>}): ReactNode {
      const {http} = useThunderID();
      useEffect(() => {
        void http.request(config as never);
      }, [http, config]);
      return null;
    }

    function renderStart(config: Record<string, unknown>, project?: {id: string}): void {
      render(
        <ConfigContext.Provider value={deployment}>
          <AdministrationProvider administration={{mode: AdministrationModes.NATIVE}}>
            <QueryClientProvider client={deploymentClient}>
              <ThunderIDContext.Provider value={deploymentSdk}>
                <ProjectScopeProvider project={project}>
                  <MemoryRouter initialEntries={['/page']}>
                    <Routes>
                      <Route element={<GatewayScopedOutlet />}>
                        <Route path="/page" element={<StartFlow config={config} />} />
                      </Route>
                    </Routes>
                  </MemoryRouter>
                </ProjectScopeProvider>
              </ThunderIDContext.Provider>
            </QueryClientProvider>
          </AdministrationProvider>
        </ConfigContext.Provider>,
      );
    }

    const url = 'https://cp.example.com/gateways/gw-1/proxy/flow/execute';

    beforeEach(() => {
      request.mockReset();
      request.mockResolvedValue({data: {}});
    });

    it('names the project on the request that starts a flow', async () => {
      renderStart({url, method: 'POST', data: {flowType: 'USER_ONBOARDING', inputs: {a: '1'}}}, {id: 'p-1'});

      await waitFor(() => expect(request).toHaveBeenCalled());
      expect(request.mock.calls[0][0]).toMatchObject({
        data: {flowType: 'USER_ONBOARDING', inputs: {a: '1', projectId: 'p-1'}},
      });
    });

    it('names it in a body sent as text too', async () => {
      renderStart({url, method: 'POST', data: JSON.stringify({flowType: 'USER_ONBOARDING'})}, {id: 'p-1'});

      await waitFor(() => expect(request).toHaveBeenCalled());
      const {data} = request.mock.calls[0][0] as {data: string};
      expect(JSON.parse(data)).toEqual({flowType: 'USER_ONBOARDING', inputs: {projectId: 'p-1'}});
    });

    it('leaves a request that continues a flow as it is', async () => {
      renderStart({url, method: 'POST', data: {executionId: 'e-1', inputs: {a: '1'}}}, {id: 'p-1'});

      await waitFor(() => expect(request).toHaveBeenCalled());
      expect(request.mock.calls[0][0]).toMatchObject({data: {executionId: 'e-1', inputs: {a: '1'}}});
      expect((request.mock.calls[0][0] as {data: {inputs: object}}).data.inputs).not.toHaveProperty('projectId');
    });

    it('leaves other requests, and every request outside a project, as they are', async () => {
      renderStart({url: 'https://cp.example.com/gateways/gw-1/proxy/users', method: 'POST', data: {a: 1}}, {id: 'p-1'});
      await waitFor(() => expect(request).toHaveBeenCalled());
      expect(request.mock.calls[0][0]).toMatchObject({data: {a: 1}});
      expect(request.mock.calls[0][0]).not.toHaveProperty('data.inputs');
    });

    it('adds nothing when no project is open', async () => {
      renderStart({url, method: 'POST', data: {flowType: 'USER_ONBOARDING'}});

      await waitFor(() => expect(request).toHaveBeenCalled());
      expect(request.mock.calls[0][0]).toMatchObject({data: {flowType: 'USER_ONBOARDING'}});
      expect(request.mock.calls[0][0]).not.toHaveProperty('data.inputs');
    });
  });
});
