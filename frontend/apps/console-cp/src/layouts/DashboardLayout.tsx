// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

import {BotCogIcon, ForbiddenNotice, getInitials} from '@thunderid/components';
import {ProjectSwitcher, useProjectSelection} from '@thunderid/configure-projects';
import {ProjectScopeProvider, useCapabilitiesContext, useConfig} from '@thunderid/contexts';
import {useCapabilities} from '@thunderid/hooks';
import {useLogger} from '@thunderid/logger/react';
import {SignOutButton, User, useThunderID} from '@thunderid/react';
import {
  AppShell,
  alpha,
  Box,
  Button,
  ColorSchemeImage,
  ColorSchemeToggle,
  Footer,
  Header,
  MenuItem,
  Select,
  Sidebar,
  Typography,
  useAppShell,
  useSidebar,
  UserMenu,
} from '@wso2/oxygen-ui';
import {
  Bot,
  Building,
  Group,
  Home,
  IdCard,
  Languages,
  Layers,
  LayoutGrid,
  ListChecks,
  LogOut,
  Mail,
  MessageSquare,
  Network,
  Palette,
  Server,
  Settings,
  ShieldCheck,
  SquareArrowRightEnter,
  UserRoundCog,
  UsersRound,
  Wallet,
  Workflow,
} from '@wso2/oxygen-ui-icons-react';
import {useCallback, useEffect, useMemo, useState, type JSX, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {Link as NavigateLink, useLocation, useNavigate} from 'react-router';
import GatewayScopedOutlet from '../components/GatewayScopedOutlet';
import SignInOnUnauthorized from '../components/SignInOnUnauthorized';
import RouteConfig, {projectRouteConfig} from '../configs/RouteConfig';
import useDataPlane, {isDataPlanePath} from '../hooks/useDataPlane';

const ICON_BUTTON_SX = {
  minWidth: 40,
  width: 40,
  height: 40,
  borderRadius: '50%',
  px: 0,
  '& .MuiButton-startIcon': {margin: 0},
} as const;

const FULL_BUTTON_SX = {
  height: 40,
  borderRadius: 40,
  wordBreak: 'keep-all',
  whiteSpace: 'nowrap',
  px: 2,
} as const;

/** A sidebar navigation entry. A leaf has a `path`; a parent has `children`. */
interface NavRoute {
  id: string;
  text: string;
  icon: JSX.Element;
  path?: string;
  /** The catalog resources the page shows; the entry is hidden from admins who can't view each of them. */
  resource?: string | string[];
  children?: NavRoute[];
  /** Done as well as going to the entry's page, such as leaving the selected project. */
  onSelect?: () => void;
  /** A line under the entry's name saying what it holds. */
  description?: string;
}

interface NavCategory {
  category?: string;
  routes: NavRoute[];
  /** Is managed on the selected gateway, so sits with the rest of what the gateway owns, below what this console holds. */
  ofGateway?: boolean;
}

/**
 * Names the gateway that owns what is listed below it, while the sidebar shows names. With several gateways it is
 * where the admin chooses which one the pages work on.
 */
function GatewayHeading(): ReactNode {
  const {t} = useTranslation();
  const {state} = useAppShell();
  const dataPlane = useDataPlane();
  if (state.sidebarCollapsed) return null;
  const label = t('navigation:categories.gateway', 'Runtime');
  return (
    <Box sx={{pl: '22px', pr: 1.5, pb: 1.5}} data-testid="nav-gateway-heading">
      <Typography
        component="div"
        sx={{display: 'flex', alignItems: 'center', gap: 1, fontSize: 12, fontWeight: 600, color: 'text.secondary'}}
      >
        <Server size={14} />
        {label}
      </Typography>
      {dataPlane.gateways.length > 1 && dataPlane.gatewayId ? (
        <Select
          size="small"
          fullWidth
          value={dataPlane.gatewayId}
          onChange={(event) => dataPlane.select(String(event.target.value))}
          inputProps={{'aria-label': label}}
          data-testid="gateway-switcher"
          sx={{mt: 0.5, fontSize: 13}}
        >
          {dataPlane.gateways.map((gateway) => (
            <MenuItem key={gateway.id} value={gateway.id}>
              {gateway.name}
            </MenuItem>
          ))}
        </Select>
      ) : (
        <Typography sx={{fontSize: 12, color: 'text.secondary', opacity: 0.85}}>
          {dataPlane.name ?? t('navigation:categories.gatewayHint', 'Managed on the runtime')}
        </Typography>
      )}
    </Box>
  );
}

function SidebarFooterButtons(): ReactNode {
  const {t} = useTranslation();
  const navigate = useNavigate();
  const {collapsed} = useSidebar();
  const {can, isLoading} = useCapabilitiesContext();

  if (!isLoading && !can('import', 'create') && !can('export', 'create')) {
    return null;
  }

  const buttonSx = collapsed ? ICON_BUTTON_SX : FULL_BUTTON_SX;

  return (
    <Box
      sx={{
        p: 1.5,
        display: 'flex',
        flexDirection: collapsed ? 'column' : 'row',
        justifyContent: 'center',
        gap: 1,
      }}
    >
      <Button
        variant="outlined"
        aria-label={t('navigation:pages.importExport', 'Import / Export')}
        startIcon={<SquareArrowRightEnter size={18} />}
        onClick={() => void navigate(RouteConfig.importExport.list())}
        sx={buttonSx}
      >
        {!collapsed && t('navigation:pages.importExport', 'Import / Export')}
      </Button>
    </Box>
  );
}

/**
 * Props interface of {@link DashboardLayout}
 */
export interface DashboardLayoutProps {
  /**
   * Collapses the navigation sidebar to icon-only mode. Set by routes whose
   * pages need the full screen width (e.g. the flow builder canvas).
   */
  collapseSidebar?: boolean;
  /**
   * Fits the page to the space below the banner instead of growing with its content.
   * Set by builder routes whose panels scroll on their own (e.g. the flow builder).
   */
  fitPage?: boolean;
}

/**
 * Applies a route's sidebar preference to the shell.
 *
 * The preference is applied when it changes rather than being bound to the sidebar,
 * so builder routes still start collapsed while the header toggle stays free to
 * collapse and expand it afterwards.
 */
function SidebarPreference({collapsed}: {collapsed: boolean}): null {
  const {actions} = useAppShell();
  const {collapseSidebar, expandSidebar} = actions;

  useEffect(() => {
    if (collapsed) {
      collapseSidebar();
    } else {
      expandSidebar();
    }
    // Runs on the route's preference only: re-running whenever the shell actions are
    // re-created would undo a manual toggle on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed]);

  return null;
}

/**
 * The console's frame: header, navigation and the page. The selected project scopes all of it. The navigation
 * lists what this console holds first, then what the selected gateway owns.
 */
export default function DashboardLayout({collapseSidebar = false, fitPage = false}: DashboardLayoutProps): ReactNode {
  const {selectedProject} = useProjectSelection();
  return (
    <ProjectScopeProvider project={selectedProject}>
      <ScopedDashboardLayout collapseSidebar={collapseSidebar} fitPage={fitPage} />
    </ProjectScopeProvider>
  );
}

function ScopedDashboardLayout({collapseSidebar = false, fitPage = false}: DashboardLayoutProps): ReactNode {
  const {clearSession, discovery} = useThunderID();
  const {projects, selectedProject: project} = useProjectSelection();
  const {isTrustedIssuerGenericOidc, getTrustedIssuerClientId, getClientUrl, config} = useConfig();
  const {t} = useTranslation();
  const logger = useLogger();
  // When sign-in runs on a backend (BFF), the backend holds the session and its sign-out endpoint
  // ends it at the IdP, so signOut() must go there instead of the IdP directly.
  const signsOutThroughBackend = Boolean(
    (config.sdk?.endpoints as {backend?: {signOut?: string}} | undefined)?.backend?.signOut,
  );

  const handleSignOut = (signOut: () => Promise<void>): void => {
    if (isTrustedIssuerGenericOidc() && !signsOutThroughBackend) {
      try {
        clearSession();
      } catch (error: unknown) {
        logger.error('Failed to clear local session before IdP sign out', {error});
      }

      const endSessionEndpoint = discovery?.wellKnown?.end_session_endpoint;
      if (!endSessionEndpoint) {
        logger.warn('end_session_endpoint missing from IdP discovery document; ending local session only');
        // eslint-disable-next-line react-hooks/immutability
        window.location.href = getClientUrl();
        return;
      }

      const logoutUrl = new URL(endSessionEndpoint);
      logoutUrl.searchParams.set('client_id', getTrustedIssuerClientId());
      logoutUrl.searchParams.set('post_logout_redirect_uri', getClientUrl());
      // eslint-disable-next-line react-hooks/immutability
      window.location.href = logoutUrl.toString();
      return;
    }

    // Native ThunderID session: signOut() performs OIDC RP-Initiated Logout, the SDK's default
    // behavior (no client config required). It clears the local session and redirects to ThunderID's
    // end_session_endpoint, which confirms the sign-out, terminates the SSO session server-side, and
    // returns to the console. It falls back to a local-only sign out when no end_session_endpoint is
    // advertised.
    signOut().catch((error: unknown) => {
      logger.error('Sign out failed', {error});
    });
  };

  const appRoutes: NavCategory[] = useMemo(() => {
    // In a project, its pages are under its path.
    const paths = project ? projectRouteConfig(project.handle) : RouteConfig;
    const applications: NavRoute = {
      id: 'applications',
      resource: 'app',
      text: t('navigation:pages.applications'),
      icon: <LayoutGrid />,
      path: paths.applications.list(),
    };
    const agents: NavRoute = {
      id: 'agents',
      resource: 'agent',
      text: t('navigation:pages.agents', 'Agents'),
      icon: <Bot />,
      path: paths.agents.list(),
    };
    const resourceServers: NavRoute = {
      id: 'resource-servers',
      resource: 'rs',
      text: t('navigation:pages.resourceServers', 'Resource servers'),
      icon: <Server />,
      path: paths.resourceServers.list(),
    };
    const roles: NavRoute = {
      id: 'roles',
      resource: 'role',
      text: t('navigation:pages.roles'),
      icon: <ShieldCheck />,
      path: paths.roles.list(),
    };
    const flows: NavRoute = {
      id: 'flows',
      resource: 'flow',
      text: t('navigation:pages.flows'),
      icon: <Workflow />,
      path: paths.flows.list(),
    };
    const groups: NavRoute = {
      id: 'groups',
      resource: 'group',
      text: t('navigation:pages.groups', 'Groups'),
      icon: <Group />,
      path: paths.groups.list(),
    };
    const design: NavRoute = {
      id: 'design',
      resource: 'design',
      text: t('navigation:pages.design', 'Design'),
      icon: <Palette />,
      path: paths.design.list(),
    };
    const notifications: NavRoute = {
      id: 'notifications',
      text: t('navigation:pages.notifications', 'Notifications'),
      icon: <Mail />,
      children: [
        {
          id: 'email-templates',
          resource: 'notificationtemplate',
          text: t('navigation:pages.emailTemplates', 'Email templates'),
          icon: <Mail />,
          path: paths.notificationTemplates.channel('email'),
        },
        {
          id: 'sms-templates',
          resource: 'notificationtemplate',
          text: t('navigation:pages.smsTemplates', 'SMS templates'),
          icon: <MessageSquare />,
          path: paths.notificationTemplates.channel('sms'),
        },
      ],
    };
    // A project's navigation, as its home lays it out: its overview, which this console holds, then what it builds
    // on the gateway. The way back to the organization is beside the project in the header.
    if (project) {
      return [
        {
          routes: [
            {
              id: 'project-home',
              resource: 'project',
              text: t('navigation:pages.overview', 'Overview'),
              icon: <Home />,
              path: RouteConfig.projects.home(project.handle),
            },
          ],
        },
        {
          ofGateway: true,
          category: t('navigation:categories.build', 'Build'),
          routes: [
            applications,
            agents,
            resourceServers,
            {
              id: 'authorization-detail-types',
              resource: 'authzdetail',
              text: t('navigation:pages.authorizationDetailTypes', 'Intents'),
              icon: <ListChecks />,
              path: paths.authorizationDetailTypes.list(),
            },
            roles,
            flows,
            {
              id: 'verifiable-credentials',
              text: t('navigation:pages.verifiableCredentials', 'Verifiable credentials'),
              icon: <Wallet />,
              children: [
                {
                  id: 'credentials',
                  resource: 'vc',
                  text: t('navigation:pages.credentials', 'Templates'),
                  icon: <IdCard />,
                  path: paths.verifiableCredentials.list(),
                },
                {
                  id: 'presentations',
                  resource: 'vc',
                  text: t('navigation:pages.presentations', 'Presentations'),
                  icon: <ShieldCheck />,
                  path: paths.verifiablePresentations.list(),
                },
              ],
            },
          ],
        },
        {
          ofGateway: true,
          category: t('navigation:categories.identities', 'Identities'),
          routes: [
            {
              id: 'users',
              resource: 'user',
              text: t('navigation:pages.users', 'Users'),
              icon: <UsersRound />,
              path: paths.users.list(),
            },
            groups,
            {
              id: 'organization-units',
              resource: 'ou',
              text: t('navigation:pages.organizationUnits', 'Organization units'),
              icon: <Building />,
              path: paths.organizationUnits.list(),
            },
          ],
        },
        {
          ofGateway: true,
          category: t('navigation:categories.customize', 'Customize'),
          routes: [design, notifications],
        },
      ];
    }
    // The organization's navigation: what this console holds, then what the selected gateway owns.
    return [
      {
        routes: [
          {
            id: 'home',
            text: t('navigation:pages.overview', 'Overview'),
            icon: <Home />,
            path: RouteConfig.home.list(),
          },
        ],
      },
      {
        routes: [
          {
            id: 'projects',
            resource: 'project',
            text: t('navigation:pages.projects', 'Projects'),
            description: t('navigation:pages.projectsHint', 'Manage applications, agents, flows etc.'),
            icon: <LayoutGrid />,
            path: RouteConfig.projects.list(),
          },
          {
            id: 'gateways',
            resource: 'gateway',
            text: t('navigation:pages.gateways', 'Runtimes'),
            icon: <Network />,
            path: RouteConfig.gateways.list(),
          },
        ],
      },
      {
        ofGateway: true,
        category: t('navigation:categories.identitySetup', 'Identity setup'),
        routes: [
          groups,
          {
            id: 'user-types',
            resource: 'usertype',
            text: t('navigation:pages.userTypes'),
            icon: <UserRoundCog />,
            path: RouteConfig.userTypes.list(),
          },
          {
            id: 'agent-types',
            resource: 'agenttype',
            text: t('navigation:pages.agentTypes', 'Agent types'),
            icon: <BotCogIcon />,
            path: RouteConfig.agentTypes.list(),
          },
          roles,
        ],
      },
      {
        ofGateway: true,
        category: t('navigation:categories.signInExperience', 'Sign-in experience'),
        routes: [
          {
            id: 'connections',
            resource: 'connection',
            text: t('navigation:pages.connections'),
            icon: <Layers />,
            path: RouteConfig.connections.list(),
          },
          {
            id: 'translations',
            resource: 'i18n',
            text: t('navigation:pages.translations'),
            icon: <Languages />,
            path: RouteConfig.translations.list(),
          },
        ],
      },
      {
        ofGateway: true,
        category: t('navigation:categories.apisAndCredentials', 'APIs and credentials'),
        routes: [resourceServers],
      },
      {
        ofGateway: true,
        category: t('navigation:categories.configure', 'Configure'),
        routes: [
          {
            id: 'settings',
            resource: 'serverconfig',
            text: t('navigation:pages.settings', 'Configurations'),
            icon: <Settings />,
            path: RouteConfig.settings.list(),
          },
        ],
      },
    ];
  }, [t, project]);

  // What the admin may do is the gateway's to say for the pages that work on what the selected gateway owns, and
  // this deployment's for the rest.
  const deploymentCapabilities = useCapabilitiesContext();
  const dataPlane = useDataPlane();
  const gatewayCapabilities = useCapabilities({baseUrl: dataPlane.serverUrl, enabled: dataPlane.status === 'ready'});
  const capabilitiesOf = useCallback(
    (route: NavRoute) =>
      route.path !== undefined && isDataPlanePath(route.path) ? gatewayCapabilities : deploymentCapabilities,
    [gatewayCapabilities, deploymentCapabilities],
  );
  const isVisible = useCallback(
    (route: NavRoute): boolean => {
      const {can, isLoading, error} = capabilitiesOf(route);
      const ownedByGateway = route.path !== undefined && isDataPlanePath(route.path);
      // With no gateway the page says so itself, rather than being hidden from the navigation.
      // A gateway that cannot be read leaves its pages listed, so the admin can still see them and switch away.
      if (isLoading || (ownedByGateway && (dataPlane.status === 'unavailable' || error))) {
        return true;
      }
      return [route.resource ?? []].flat().every((resource: string) => can(resource));
    },
    [capabilitiesOf, dataPlane.status],
  );

  // The navigation the admin may see: entries for pages they can't view, and groups left empty, are hidden.
  const visibleRoutes: NavCategory[] = useMemo(
    () =>
      appRoutes
        .map((group) => ({
          ...group,
          routes: group.routes
            .map((route) => (route.children ? {...route, children: route.children.filter(isVisible)} : route))
            .filter((route) => (route.children ? route.children.length > 0 : isVisible(route))),
        }))
        .filter((group) => group.routes.length > 0),
    [appRoutes, isVisible],
  );

  const {pathname} = useLocation();

  // Resolve the active leaf item by the longest matching path prefix, so nested
  // routes (e.g. /verifiable-credentials/create) still highlight their menu item.
  const activeItem = useMemo((): string | undefined => {
    const leaves = appRoutes.flatMap((group) => group.routes.flatMap((route) => route.children ?? [route]));
    const match = leaves
      .filter(
        (route): route is NavRoute & {path: string} =>
          route.path !== undefined && (pathname === route.path || pathname.startsWith(`${route.path}/`)),
      )
      .sort((a, b) => b.path.length - a.path.length)[0];
    return match?.id;
  }, [appRoutes, pathname]);

  const activeRoute = useMemo(
    () =>
      appRoutes
        .flatMap((group) => group.routes.flatMap((route) => route.children ?? [route]))
        .find((route) => route.id === activeItem),
    [appRoutes, activeItem],
  );
  // A failed read forbids nothing here: the page stays, and a guarded page offers the retry itself.
  const activeCapabilities = activeRoute === undefined ? undefined : capabilitiesOf(activeRoute);
  const isPageForbidden =
    activeRoute !== undefined &&
    !activeCapabilities?.isLoading &&
    !activeCapabilities?.error &&
    !isVisible(activeRoute);

  const [expandedMenus, setExpandedMenus] = useState<Record<string, boolean>>({});
  const handleToggleExpand = (id: string): void => {
    setExpandedMenus((prev) => ({...prev, [id]: !prev[id]}));
  };

  // Auto-expand a parent whose child is the active route.
  useEffect(() => {
    appRoutes.forEach((group) => {
      group.routes.forEach((route) => {
        if (route.children?.some((child) => child.id === activeItem)) {
          setExpandedMenus((prev) => (prev[route.id] ? prev : {...prev, [route.id]: true}));
        }
      });
    });
  }, [appRoutes, activeItem]);

  const renderGroup = (categoryGroup: NavCategory, index: number): ReactNode => (
    <Sidebar.Category key={categoryGroup.category ?? `group-${index}`}>
      {categoryGroup.category && <Sidebar.CategoryLabel>{categoryGroup.category}</Sidebar.CategoryLabel>}
      {categoryGroup.routes.map((route) =>
        route.children ? (
          <Sidebar.Item key={route.id} id={route.id}>
            <Sidebar.ItemIcon>{route.icon}</Sidebar.ItemIcon>
            <Sidebar.ItemLabel>{route.text}</Sidebar.ItemLabel>
            {route.children.map((child) => (
              <Sidebar.Item key={child.id} id={child.id} link={<NavigateLink to={child.path ?? ''} />}>
                <Sidebar.ItemIcon>{child.icon}</Sidebar.ItemIcon>
                <Sidebar.ItemLabel>{child.text}</Sidebar.ItemLabel>
              </Sidebar.Item>
            ))}
          </Sidebar.Item>
        ) : (
          <Sidebar.Item
            key={route.id}
            id={route.id}
            link={<NavigateLink to={route.path ?? ''} onClick={route.onSelect} />}
          >
            <Sidebar.ItemIcon>{route.icon}</Sidebar.ItemIcon>
            <Sidebar.ItemLabel>
              {route.description ? (
                <Box component="span" sx={{display: 'flex', flexDirection: 'column', py: 0.75, whiteSpace: 'normal'}}>
                  <span>{route.text}</span>
                  <Typography component="span" sx={{fontSize: 12, lineHeight: 1.35, color: 'text.secondary'}}>
                    {route.description}
                  </Typography>
                </Box>
              ) : (
                route.text
              )}
            </Sidebar.ItemLabel>
          </Sidebar.Item>
        ),
      )}
    </Sidebar.Category>
  );

  return (
    // `collapseSidebar` seeds AppShell's own state rather than force-controlling the
    // Sidebar. Passing `collapsed` to the Sidebar would override the shell's state and
    // leave the header toggle with nothing to drive.
    <AppShell initialCollapsed={collapseSidebar}>
      <SidebarPreference collapsed={collapseSidebar} />
      <AppShell.Navbar>
        <Header>
          <Header.Toggle />
          <Header.Brand>
            <Header.BrandLogo>
              <ColorSchemeImage
                src={{
                  light: `${import.meta.env.BASE_URL.replace(/\/$/, '')}/assets/images/logo.svg`,
                  dark: `${import.meta.env.BASE_URL.replace(/\/$/, '')}/assets/images/logo-inverted.svg`,
                }}
                alt={{light: 'Logo (Light)', dark: 'Logo (Dark)'}}
                height={27}
                width="auto"
                alignItems="center"
                marginBottom="3px"
              />
            </Header.BrandLogo>
            <Header.BrandTitle>Console</Header.BrandTitle>
          </Header.Brand>
          {projects.length > 0 && (
            <Header.Switchers showDivider={false}>
              <ProjectSwitcher />
            </Header.Switchers>
          )}
          <Header.Spacer />
          <Header.Actions>
            <ColorSchemeToggle />
            <User>
              {(user) => {
                const name = String(user?.name ?? '');
                // Two-letter initials when there is no picture, matching the other WSO2 consoles.
                const avatar = typeof user?.picture === 'string' ? user.picture : name ? getInitials(name) : undefined;

                return (
                  <UserMenu>
                    <UserMenu.Trigger name={String(user?.name ?? '')} avatar={avatar} />
                    <UserMenu.Header
                      name={String(user?.name ?? '')}
                      email={String(user?.email ?? '')}
                      avatar={avatar}
                    />
                    <UserMenu.Divider />
                    <SignOutButton>
                      {({signOut}) => (
                        <UserMenu.Logout
                          icon={<LogOut />}
                          label={t('common:actions.signOut', 'Sign out')}
                          onClick={() => handleSignOut(signOut)}
                        />
                      )}
                    </SignOutButton>
                  </UserMenu>
                );
              }}
            </User>
          </Header.Actions>
        </Header>
      </AppShell.Navbar>

      <AppShell.Sidebar>
        {/* Wide enough for the longest page names to show whole. */}
        <Sidebar width={272} activeItem={activeItem} expandedMenus={expandedMenus} onToggleExpand={handleToggleExpand}>
          <Sidebar.Nav>
            {visibleRoutes.filter((group) => !group.ofGateway).map(renderGroup)}
            {(visibleRoutes.some((group) => group.ofGateway) || dataPlane.gateways.length > 1) && (
              <Box
                sx={(theme) => ({
                  // A band of its own to the sidebar's edges and foot, as the design shades it.
                  flex: '1 0 auto',
                  mt: 2,
                  mb: -1,
                  pt: 3,
                  pb: 2,
                  bgcolor: alpha(theme.palette.text.primary, 0.03),
                  ...theme.applyStyles('dark', {bgcolor: 'rgba(150, 170, 210, 0.06)'}),
                  // The band starts the gateway's part on its own, without the divider before it.
                  'hr:has(+ &)': {display: 'none'},
                })}
                data-testid="nav-gateway"
              >
                <GatewayHeading />
                {visibleRoutes.filter((group) => group.ofGateway).map(renderGroup)}
              </Box>
            )}
          </Sidebar.Nav>
          <Sidebar.Footer>
            <SidebarFooterButtons />
          </Sidebar.Footer>
        </Sidebar>
      </AppShell.Sidebar>

      <AppShell.Main>
        <SignInOnUnauthorized />
        {isPageForbidden ? (
          <ForbiddenNotice />
        ) : (
          /* The banner over every page, scrolling away with it: the two scroll together, the page at its full height. */
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              overflowY: 'auto',
              '& > :last-child': fitPage
                ? {flex: 1, minHeight: 0}
                : {flex: '1 0 auto', height: 'auto', overflow: 'visible'},
            }}
          >
            <GatewayScopedOutlet />
          </Box>
        )}
      </AppShell.Main>

      <AppShell.Footer>
        <Footer>
          <Footer.Copyright>© {new Date().getFullYear()} The ThunderID Authors</Footer.Copyright>
          <Footer.Divider />
          <Footer.Version>{`${VERSION}`}</Footer.Version>
        </Footer>
      </AppShell.Footer>
    </AppShell>
  );
}
