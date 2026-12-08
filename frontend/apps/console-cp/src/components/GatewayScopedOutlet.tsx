// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

import {QueryClient, QueryClientProvider, useQueryClient} from '@tanstack/react-query';
import {PageLoader, ServerCapabilitiesProvider} from '@thunderid/components';
import {
  AdministrationModes,
  AdministrationProvider,
  ConfigContext,
  RuntimeProvider,
  useConfig,
  useProjectScope,
  type AdministrationConfig,
} from '@thunderid/contexts';
import {ThunderIDContext, useThunderID} from '@thunderid/react';
import {Alert, AlertTitle, Button, PageContent} from '@wso2/oxygen-ui';
import {useMemo, type JSX, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {Link, Outlet} from 'react-router';
import RouteConfig from '../configs/RouteConfig';
import useDataPlane from '../hooks/useDataPlane';
import I18nProvider from '../i18n/I18nProvider';

/**
 * A gateway runs what lifecycle operations do, such as onboarding a user or an agent, through its own
 * administration flows, so that its tokens and sessions are dealt with first. This deployment's own operations call
 * its management API directly, as it runs no flows.
 */
const GATEWAY_ADMINISTRATION: AdministrationConfig = {mode: AdministrationModes.FLOW};

type FlowRequestConfig = Parameters<ReturnType<typeof useThunderID>['http']['request']>[0];

/**
 * A request that starts a flow, inside a project, names the project, so the gateway places the user or agent
 * the flow onboards in it. The gateway reads it from the request that starts a flow only, and only for the flows
 * an administrator runs. The sign-in SDK's components start their flows themselves, so it is added here.
 */
function startingInProject(config: FlowRequestConfig, projectId: string | undefined): FlowRequestConfig {
  if (!projectId || !config?.url?.endsWith('/flow/execute') || config.method !== 'POST') {
    return config;
  }
  let body: {executionId?: string; inputs?: Record<string, unknown>} | undefined;
  try {
    body = (typeof config.data === 'string' ? JSON.parse(config.data) : config.data) as typeof body;
  } catch {
    return config;
  }
  if (!body || typeof body !== 'object' || body.executionId) {
    return config;
  }
  const data = {...body, inputs: {...body.inputs, projectId}};
  return {...config, data: typeof config.data === 'string' ? JSON.stringify(data) : data};
}

/**
 * Runs what is beneath against a gateway's own management API, called from the browser: every
 * page beneath reads and writes the gateway's resources, sees what the signed-in admin may do on the
 * gateway, and shows the gateway's own endpoints. What it caches is the gateway's, kept apart from this
 * deployment's and from every other gateway's. Its lifecycle operations run through the gateway's own administration
 * flows, and the sign-in SDK's components, such as the one that onboards a user, call the gateway too.
 */
function GatewayData({
  serverUrl,
  baseUrl,
  children,
}: {
  serverUrl: string;
  baseUrl: string | undefined;
  children: ReactNode;
}): JSX.Element {
  const config = useConfig();
  const parentClient = useQueryClient();
  const sdk = useThunderID();
  const {projectId} = useProjectScope();

  const gatewayConfig = useMemo(() => ({...config, getServerUrl: () => serverUrl}), [config, serverUrl]);
  // The sign-in SDK's own components address the server it signed in at. Beneath, they address the gateway: the
  // same token is sent, to the gateway. Signing in and refreshing the token
  // stay with the SDK, which holds its own address.
  const gatewaySdk = useMemo(
    () => ({
      ...sdk,
      baseUrl: serverUrl,
      http: {
        ...sdk.http,
        request: (config: FlowRequestConfig) => sdk.http.request(startingInProject(config, projectId)),
      },
      endpoints: {
        ...sdk.endpoints,
        flowExecute: `${serverUrl}/flow/execute`,
        flowMeta: `${serverUrl}/flow/meta`,
        users: `${serverUrl}/users`,
        agents: `${serverUrl}/agents`,
        applications: `${serverUrl}/applications`,
      },
    }),
    [sdk, serverUrl, projectId],
  );
  const queryClient = useMemo(
    () => new QueryClient({defaultOptions: parentClient.getDefaultOptions()}),
    // A client per gateway: it is the gateway's address that tells one gateway from another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverUrl],
  );

  return (
    <ConfigContext.Provider value={gatewayConfig}>
      <QueryClientProvider client={queryClient}>
        <ThunderIDContext.Provider value={gatewaySdk}>
          <AdministrationProvider administration={GATEWAY_ADMINISTRATION}>
            <ServerCapabilitiesProvider>
              <RuntimeProvider url={baseUrl}>
                <I18nProvider>{children}</I18nProvider>
              </RuntimeProvider>
            </ServerCapabilitiesProvider>
          </AdministrationProvider>
        </ThunderIDContext.Provider>
      </QueryClientProvider>
    </ConfigContext.Provider>
  );
}

/** What a page that works on a gateway's resources shows when there is no gateway. */
function NoGateway(): JSX.Element {
  const {t} = useTranslation();

  return (
    <PageContent>
      <Alert
        severity="info"
        action={
          <Button color="inherit" size="small" component={Link} to={RouteConfig.gateways.list()}>
            {t('gateways:dataPlane.unavailable.action', 'Open runtimes')}
          </Button>
        }
      >
        <AlertTitle>{t('gateways:dataPlane.unavailable.title', 'No runtime')}</AlertTitle>
        {t(
          'gateways:dataPlane.unavailable.description',
          'This page works on what a runtime owns. Register a runtime to use it.',
        )}
      </Alert>
    </PageContent>
  );
}

/**
 * The outlet of a layout. A page that works on what a gateway owns runs against the selected gateway, with no
 * mention of the gateway in its address; every other page is unchanged.
 */
export default function GatewayScopedOutlet(): JSX.Element {
  const dataPlane = useDataPlane();

  if (!dataPlane.active) {
    return <Outlet />;
  }
  // Nothing of the page is shown, and none of its requests made, until it is known which server they go to.
  if (dataPlane.status === 'loading') {
    return <PageLoader />;
  }
  if (dataPlane.status === 'unavailable' || !dataPlane.serverUrl) {
    return <NoGateway />;
  }

  return (
    <GatewayData serverUrl={dataPlane.serverUrl} baseUrl={dataPlane.baseUrl}>
      <Outlet />
    </GatewayData>
  );
}
