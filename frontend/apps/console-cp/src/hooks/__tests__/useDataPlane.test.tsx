// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

import {act, renderHook} from '@testing-library/react';
import type {ReactNode} from 'react';
import {MemoryRouter} from 'react-router';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {setSelectedGatewayId} from '../selectedGateway';
import useDataPlane, {isDataPlanePath} from '../useDataPlane';

let mockGateways: {
  data?: {id: string; name?: string; baseUrl: string; isDefault?: boolean}[];
  isPending: boolean;
  isError: boolean;
};
vi.mock('@thunderid/configure-gateways', () => ({useGetGateways: () => mockGateways}));
const mockConfig = vi.hoisted(() => ({gateways: undefined as {url_template?: string} | undefined}));
vi.mock('@thunderid/contexts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@thunderid/contexts')>()),
  useConfig: () => ({getServerUrl: () => 'https://cp.example.com/', config: mockConfig}),
}));

const at = (path: string) =>
  function Wrapper({children}: {children: ReactNode}) {
    return <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>;
  };

describe('isDataPlanePath', () => {
  it.each([
    '/applications',
    '/applications/app-1',
    '/applications/create',
    '/users/add',
    '/agent-types',
    '/connections/google/configure',
    '/organization-units/ou-1',
    '/notification-templates/email',
    '/design/themes/t-1',
    '/settings',
    '/verifiable-credentials',
    '/project/shop/verifiable-presentations',
    '/project/shop/flows',
    '/project/shop/resource-servers/rs-1',
    '/project/my%20shop/applications',
  ])('works on what the default runtime owns: %s', (path) => {
    expect(isDataPlanePath(path)).toBe(true);
  });

  it.each([
    '/',
    '/home',
    '/projects',
    '/projects/create',
    '/gateways',
    '/gateways/gw-1',
    '/import-export',
    '/project/shop',
    '/project',
  ])('works on what only this deployment holds: %s', (path) => {
    expect(isDataPlanePath(path)).toBe(false);
  });
});

describe('useDataPlane', () => {
  beforeEach(() => {
    setSelectedGatewayId(undefined);
    mockGateways = {
      data: [
        {id: 'gw-other', baseUrl: 'https://other.example.com'},
        {id: 'gw-1', baseUrl: 'https://dp.example.com', isDefault: true},
      ],
      isPending: false,
      isError: false,
    };
  });

  it('resolves the default runtime and the address its management API is reached at through this deployment', () => {
    const {result} = renderHook(() => useDataPlane(), {wrapper: at('/applications')});

    expect(result.current).toMatchObject({
      active: true,
      status: 'ready',
      gatewayId: 'gw-1',
      baseUrl: 'https://dp.example.com',
      serverUrl: 'https://dp.example.com',
    });
  });

  it('uses the only runtime, whether or not it is marked default', () => {
    mockGateways.data = [{id: 'gw-only', name: 'only', baseUrl: 'https://only.example.com'}];
    const {result} = renderHook(() => useDataPlane(), {wrapper: at('/applications')});

    expect(result.current).toMatchObject({
      status: 'ready',
      gatewayId: 'gw-only',
      name: 'only',
      gateways: [{id: 'gw-only', name: 'only'}],
    });
  });

  it('takes the first runtime when several are registered and none is the default or chosen', () => {
    mockGateways.data = [
      {id: 'gw-a', baseUrl: 'https://a.example.com'},
      {id: 'gw-b', baseUrl: 'https://b.example.com'},
    ];
    const {result} = renderHook(() => useDataPlane(), {wrapper: at('/applications')});

    expect(result.current.gatewayId).toBe('gw-a');
  });

  it('works on the runtime the admin chose, and lists them all', () => {
    const {result} = renderHook(() => useDataPlane(), {wrapper: at('/applications')});

    act(() => result.current.select('gw-other'));

    expect(result.current.gatewayId).toBe('gw-other');
    expect(result.current.serverUrl).toBe('https://other.example.com');
    expect(result.current.gateways.map((gateway) => gateway.id)).toEqual(['gw-other', 'gw-1']);
  });

  it('forgets a choice that names a runtime no longer registered', () => {
    setSelectedGatewayId('gw-gone');
    const {result} = renderHook(() => useDataPlane(), {wrapper: at('/applications')});

    expect(result.current.gatewayId).toBe('gw-1');
  });

  it('says whether the open page works on the runtime, at the organization or in a project', () => {
    expect(renderHook(() => useDataPlane(), {wrapper: at('/roles')}).result.current.active).toBe(true);
    expect(renderHook(() => useDataPlane(), {wrapper: at('/project/shop/roles')}).result.current.active).toBe(true);
    expect(renderHook(() => useDataPlane(), {wrapper: at('/projects')}).result.current.active).toBe(false);
    expect(renderHook(() => useDataPlane(), {wrapper: at('/project/shop')}).result.current.active).toBe(false);
  });

  it('is loading until the runtimes are known', () => {
    mockGateways = {isPending: true, isError: false};
    const {result} = renderHook(() => useDataPlane(), {wrapper: at('/applications')});

    expect(result.current).toMatchObject({active: true, status: 'loading', gateways: []});
  });

  it('is unavailable when no runtime is registered', () => {
    mockGateways.data = [];
    const {result} = renderHook(() => useDataPlane(), {wrapper: at('/applications')});

    expect(result.current).toMatchObject({active: true, status: 'unavailable', gateways: []});
  });

  it('is unavailable when the runtimes cannot be read', () => {
    mockGateways = {isPending: false, isError: true};
    const {result} = renderHook(() => useDataPlane(), {wrapper: at('/applications')});

    expect(result.current).toMatchObject({active: true, status: 'unavailable'});
  });

  it('reaches the runtime at its own address, or where the URL template says', () => {
    mockGateways = {
      isPending: false,
      isError: false,
      data: [{id: 'gw/1', name: 'One', baseUrl: 'https://dp.example.com/', isDefault: true}],
    };
    const own = renderHook(() => useDataPlane(), {wrapper: at('/applications')});
    expect(own.result.current.serverUrl).toBe('https://dp.example.com');

    mockConfig.gateways = {url_template: 'https://proxy.example.com/{id}/'};
    const templated = renderHook(() => useDataPlane(), {wrapper: at('/applications')});
    expect(templated.result.current.serverUrl).toBe('https://proxy.example.com/gw%2F1');

    mockConfig.gateways = undefined;
  });
});
