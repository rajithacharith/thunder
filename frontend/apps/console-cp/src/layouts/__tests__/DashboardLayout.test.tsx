// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

import {render, screen, userEvent, waitFor, within} from '@thunderid/test-utils';
import {afterEach, describe, it, expect, vi, beforeEach} from 'vitest';
import type {DataPlane} from '../../hooks/useDataPlane';
import DashboardLayout from '../DashboardLayout';

const mockNavigate = vi.fn();
const mockSignIn = vi.fn();
const mockSignOut = vi.fn();
const mockClearSession = vi.fn();
const mockLoggerError = vi.fn();
const mockLoggerWarn = vi.fn();
const mockUserData = vi.fn();
interface MockUseGetApplicationsResult {
  data?: {
    applications?: {
      clientId?: string;
      name?: string;
      template?: string;
    }[];
  };
  isLoading: boolean;
}

const mockUseGetApplications = vi.fn<(params: unknown) => MockUseGetApplicationsResult>();
let mockDiscovery: {wellKnown?: {end_session_endpoint?: string}} | undefined;
let mockIsTrustedIssuerGenericOidc = false;
let mockSdkConfig: Record<string, unknown> | undefined;
let mockCapabilities: {can: (resource: string, action?: string) => boolean; isLoading: boolean; error?: Error};
let mockPathname: string | undefined;

vi.mock('../../components/GatewayScopedOutlet', () => ({
  default: () => <div data-testid="outlet">Outlet Content</div>,
}));

interface MockProjectSelection {
  projects: {id: string; handle: string; displayName: string}[];
  selectedProject?: {id: string; handle: string; displayName: string};
  isLoading: boolean;
  error: Error | null;
}

const mockUseProjectSelection = vi.fn<() => MockProjectSelection>();
const shop = {id: 'p-shop', handle: 'shop', displayName: 'Shop'};

function projectSelection(overrides: Partial<MockProjectSelection> = {}): MockProjectSelection {
  return {
    projects: [],
    isLoading: false,
    error: null,
    ...overrides,
  };
}

/** The selection while the Shop project is open. */
const inShop = (): MockProjectSelection => projectSelection({projects: [shop], selectedProject: shop});

vi.mock('@thunderid/configure-projects', () => ({
  PROJECT_HANDLE_PARAM: 'projectHandle',
  ProjectSwitcher: () => <div data-testid="project-switcher" />,
  useProjectSelection: () => mockUseProjectSelection(),
}));

// The default gateway, which the pages that work on what it owns run against.
const gatewayServerUrl = 'https://localhost:8090/gateways/gw-dev/proxy';
let mockDataPlane: DataPlane = {
  active: false,
  status: 'ready',
  gatewayId: 'gw-dev',
  serverUrl: gatewayServerUrl,
  gateways: [],
  select: vi.fn(),
};
vi.mock('../../hooks/useDataPlane', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useDataPlane')>()),
  default: () => mockDataPlane,
}));
const mockUseCapabilities = vi.fn<(options?: {baseUrl?: string; enabled?: boolean}) => typeof mockCapabilities>();

vi.mock('@thunderid/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@thunderid/hooks')>()),
  useCapabilities: (options?: {baseUrl?: string; enabled?: boolean}) => mockUseCapabilities(options),
}));

let mockPath = '/';

vi.mock('@thunderid/configure-applications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@thunderid/configure-applications')>()),
  useGetApplications: (params: unknown) => mockUseGetApplications(params),
}));

// Mock ThunderID
vi.mock('@thunderid/react', () => ({
  useThunderID: () => ({
    signIn: mockSignIn,
    clearSession: mockClearSession,
    discovery: mockDiscovery,
  }),
  User: ({children}: {children: (user: unknown) => React.ReactNode}) => children(mockUserData()),
  SignOutButton: ({children}: {children: (props: {signOut: () => void}) => React.ReactNode}) =>
    children({signOut: mockSignOut}),
}));

// Mock contexts
vi.mock('@thunderid/contexts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@thunderid/contexts')>();
  return {
    ...actual,
    useCapabilitiesContext: () => mockCapabilities,
    useConfig: () => ({
      config: {
        brand: {
          product_name: 'ThunderID',
          favicon: {light: 'assets/images/favicon.ico', dark: 'assets/images/favicon-inverted.ico'},
        },
        client: {client_id: 'CONSOLE'},
        sdk: mockSdkConfig,
      },
      isTrustedIssuerGenericOidc: () => mockIsTrustedIssuerGenericOidc,
      getTrustedIssuerClientId: () => 'test-client-id',
      getClientUrl: () => 'https://localhost:5191/console',
      getServerUrl: () => 'https://localhost:8090',
    }),
  };
});

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, _defaultValue?: string, options?: {count?: number}) =>
      options?.count === undefined ? key : `${key}:${options.count}`,
  }),
}));

// Mock logger
vi.mock('@thunderid/logger/react', () => ({
  useLogger: () => ({
    error: mockLoggerError,
    warn: mockLoggerWarn,
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

// Mock Outlet
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    Outlet: () => <div data-testid="outlet">Outlet Content</div>,
    Link: ({children, to, onClick = undefined}: {children: React.ReactNode; to: string; onClick?: () => void}) => (
      <a href={to} data-testid="router-link" onClick={onClick}>
        {children}
      </a>
    ),
    useNavigate: () => mockNavigate,
    useLocation: () => (mockPathname ? {...actual.useLocation(), pathname: mockPathname} : actual.useLocation()),
    useMatch: (pattern: string) => actual.matchPath(pattern, mockPath),
  };
});

describe('DashboardLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mockUserData.mockReturnValue({name: 'Test User', email: 'test@example.com'});
    mockIsTrustedIssuerGenericOidc = false;
    mockDiscovery = undefined;
    mockUseProjectSelection.mockReturnValue(projectSelection());
    mockPath = '/';
    mockCapabilities = {can: () => true, isLoading: false};
    mockUseCapabilities.mockReturnValue({can: () => true, isLoading: false});
    mockDataPlane = {
      active: false,
      status: 'ready',
      gatewayId: 'gw-dev',
      serverUrl: gatewayServerUrl,
      gateways: [],
      select: vi.fn(),
    };
    mockPathname = undefined;
    mockUseGetApplications.mockReturnValue({
      data: {applications: []},
      isLoading: false,
    });
  });

  it('renders AppShell layout', () => {
    const {rerender} = render(<DashboardLayout />);
    rerender(<DashboardLayout />);

    // Check that the outlet is rendered
    expect(screen.getByTestId('outlet')).toBeInTheDocument();
  });

  it('renders Outlet for nested routes', () => {
    render(<DashboardLayout />);

    expect(screen.getByTestId('outlet')).toBeInTheDocument();
    expect(screen.getByTestId('outlet')).toHaveTextContent('Outlet Content');
  });

  it('lets a page grow with its content, so it scrolls together with the banner', () => {
    render(<DashboardLayout />);

    expect(getComputedStyle(screen.getByTestId('outlet')).flexShrink).toBe('0');
  });

  it('fits a builder page to the space below the banner, so its panels scroll on their own', () => {
    render(<DashboardLayout fitPage />);

    const page = getComputedStyle(screen.getByTestId('outlet'));
    expect(page.flexShrink).toBe('1');
    expect(parseFloat(page.minHeight)).toBe(0);
  });

  it('offers no project selector while there are no projects', () => {
    render(<DashboardLayout />);

    expect(screen.queryByTestId('project-switcher')).not.toBeInTheDocument();
  });

  it('shows the project selector in the header', () => {
    mockUseProjectSelection.mockReturnValue(inShop());

    render(<DashboardLayout />);

    expect(screen.getByTestId('project-switcher')).toBeInTheDocument();
  });

  it("lists the selected project's applications, agents, resource servers, flows, design and notifications under it, below its overview", () => {
    mockUseProjectSelection.mockReturnValue(inShop());
    render(<DashboardLayout />);

    expect(screen.getByText('navigation:pages.overview').closest('a')).toHaveAttribute('href', '/project/shop');
    expect(screen.queryByText('navigation:pages.deploymentPipeline')).not.toBeInTheDocument();
    expect(screen.getByText('navigation:categories.build')).toBeInTheDocument();
    expect(screen.getAllByText('navigation:pages.applications')).toHaveLength(1);
    expect(screen.getAllByText('navigation:pages.agents')).toHaveLength(1);
    expect(screen.getAllByText('navigation:pages.resourceServers')).toHaveLength(1);
    expect(screen.getAllByText('navigation:pages.flows')).toHaveLength(1);
    expect(screen.getAllByText('navigation:pages.design')).toHaveLength(1);
    expect(screen.getAllByText('navigation:pages.notifications')).toHaveLength(1);
    // Nothing of the organization's own is listed inside a project.
    expect(screen.queryByText('navigation:pages.home')).not.toBeInTheDocument();
    expect(screen.queryByText('navigation:pages.administrators')).not.toBeInTheDocument();
    expect(screen.queryByText('navigation:pages.userTypes')).not.toBeInTheDocument();
    expect(screen.queryByText(/undeployed/)).not.toBeInTheDocument();
  });

  it("lists the project's users, groups, organization units, design and verifiable credentials", () => {
    mockUseProjectSelection.mockReturnValue(inShop());
    render(<DashboardLayout />);

    expect(screen.getByText('navigation:categories.identities')).toBeInTheDocument();
    expect(screen.getByText('navigation:pages.users').closest('a')).toHaveAttribute('href', '/project/shop/users');
    expect(screen.getByText('navigation:pages.groups').closest('a')).toHaveAttribute('href', '/project/shop/groups');
    expect(screen.getByText('navigation:pages.organizationUnits').closest('a')).toHaveAttribute(
      'href',
      '/project/shop/organization-units',
    );
    expect(screen.getByText('navigation:categories.customize')).toBeInTheDocument();
    expect(screen.getByText('navigation:pages.design').closest('a')).toHaveAttribute('href', '/project/shop/design');
    expect(screen.getByText('navigation:pages.verifiableCredentials')).toBeInTheDocument();
  });

  it("lists the selected project's intents under it", () => {
    mockUseProjectSelection.mockReturnValue(inShop());
    render(<DashboardLayout />);

    expect(screen.getByText('navigation:pages.authorizationDetailTypes').closest('a')).toHaveAttribute(
      'href',
      '/project/shop/authorization-detail-types',
    );
  });

  it('lists every role in the organization, outside any project', () => {
    mockUseProjectSelection.mockReturnValue(projectSelection({projects: [shop]}));
    mockPath = '/home';
    render(<DashboardLayout />);

    expect(screen.getAllByText('navigation:pages.roles')).toHaveLength(1);
  });

  describe('what the default runtime owns', () => {
    it("is offered by the runtime's capabilities, and the rest by this deployment's", () => {
      mockCapabilities = {can: (resource) => resource === 'project' || resource === 'gateway', isLoading: false};
      mockUseCapabilities.mockReturnValue({can: (resource: string) => resource === 'role', isLoading: false});
      mockPath = '/home';
      render(<DashboardLayout />);

      expect(mockUseCapabilities).toHaveBeenCalledWith({baseUrl: gatewayServerUrl, enabled: true});
      // Roles are the gateway's to offer, and it offers them; groups it does not.
      expect(screen.getByText('navigation:pages.roles')).toBeInTheDocument();
      expect(screen.queryByText('navigation:pages.groups')).not.toBeInTheDocument();
      // Projects and deployment are this deployment's, and it offers them.
      expect(screen.getByText('navigation:pages.projects')).toBeInTheDocument();
      expect(screen.getByText('navigation:pages.gateways')).toBeInTheDocument();
    });

    it('hides a page the runtime does not let the admin view, though this deployment would', () => {
      mockCapabilities = {can: () => true, isLoading: false};
      mockUseCapabilities.mockReturnValue({can: (resource: string) => resource !== 'role', isLoading: false});
      mockPathname = '/roles';
      mockDataPlane = {...mockDataPlane, active: true};
      render(<DashboardLayout />);

      expect(screen.queryByTestId('outlet')).not.toBeInTheDocument();
      expect(screen.getByText('navigation:forbidden.description')).toBeInTheDocument();
    });

    it('hides a page this deployment does not let the admin view, though the runtime would', () => {
      mockCapabilities = {can: (resource) => resource !== 'gateway', isLoading: false};
      mockUseCapabilities.mockReturnValue({can: () => true, isLoading: false});
      mockPathname = '/gateways';
      render(<DashboardLayout />);

      expect(screen.queryByTestId('outlet')).not.toBeInTheDocument();
    });

    it('waits for the runtime before hiding anything it owns', () => {
      mockUseCapabilities.mockReturnValue({can: () => false, isLoading: true});
      mockPath = '/home';
      render(<DashboardLayout />);

      expect(screen.getByText('navigation:pages.roles')).toBeInTheDocument();
    });

    it('reads nothing from a runtime while there is no default one, and still lists its pages', () => {
      mockDataPlane = {active: false, status: 'unavailable', gateways: [], select: vi.fn()};
      mockUseCapabilities.mockReturnValue({can: () => false, isLoading: false});
      mockPath = '/home';
      render(<DashboardLayout />);

      expect(mockUseCapabilities).toHaveBeenCalledWith({baseUrl: undefined, enabled: false});
      expect(screen.getByText('navigation:pages.roles')).toBeInTheDocument();
    });
  });

  it('lists what this console holds after the overview: projects and runtimes', () => {
    mockUseProjectSelection.mockReturnValue(projectSelection({projects: [shop]}));
    mockPath = '/home';

    render(<DashboardLayout />);

    const projects = screen.getByText('navigation:pages.projects');
    expect(projects.closest('a')).toHaveAttribute('href', '/projects');
    expect(screen.getByText('navigation:pages.projectsHint')).toBeInTheDocument();
    const overview = screen.getByText('navigation:pages.overview');
    expect(overview.compareDocumentPosition(projects) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const gateways = screen.getByText('navigation:pages.gateways');
    expect(gateways.closest('a')).toHaveAttribute('href', '/gateways');
    expect(projects.compareDocumentPosition(gateways) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText('navigation:pages.administrators')).not.toBeInTheDocument();
  });

  it("leads out of a project from the header's project selector, not the navigation", () => {
    mockUseProjectSelection.mockReturnValue(inShop());
    render(<DashboardLayout />);

    expect(screen.queryByText('navigation:pages.organizationSettings')).not.toBeInTheDocument();
    expect(screen.getByTestId('project-switcher')).toBeInTheDocument();
  });

  it('renders navigation categories', () => {
    render(<DashboardLayout />);

    // What the default gateway owns, grouped as the organization's navigation lays it out.
    for (const category of [
      'navigation:categories.identitySetup',
      'navigation:categories.signInExperience',
      'navigation:categories.apisAndCredentials',
      'navigation:categories.configure',
    ]) {
      expect(screen.getByText(category)).toBeInTheDocument();
    }
    expect(screen.getByText('navigation:pages.overview')).toBeInTheDocument();
  });

  it("sets what the default runtime owns apart from what this console holds, under the runtime's name", () => {
    mockDataPlane = {...mockDataPlane, name: 'production'};
    render(<DashboardLayout />);

    const gateway = screen.getByTestId('nav-gateway');
    expect(within(gateway).getByText('navigation:categories.gateway')).toBeInTheDocument();
    expect(within(gateway).getByText('production')).toBeInTheDocument();
    expect(within(gateway).getByText('navigation:categories.identitySetup')).toBeInTheDocument();
    expect(within(gateway).getByText('navigation:pages.settings')).toBeInTheDocument();
    expect(within(gateway).queryByText('navigation:pages.projects')).not.toBeInTheDocument();
    expect(within(gateway).queryByText('navigation:pages.gateways')).not.toBeInTheDocument();
  });

  it('names the one runtime, with nothing to choose between', () => {
    mockDataPlane = {...mockDataPlane, name: 'production', gateways: [{id: 'gw-dev', name: 'production'}]};
    render(<DashboardLayout />);

    expect(within(screen.getByTestId('nav-gateway-heading')).getByText('production')).toBeInTheDocument();
    expect(screen.queryByTestId('gateway-switcher')).not.toBeInTheDocument();
  });

  it('keeps the switcher when the runtime chosen lets the admin view nothing, so they can switch away', () => {
    mockCapabilities = {can: (resource) => resource === 'user', isLoading: false};
    mockUseCapabilities.mockReturnValue(mockCapabilities);
    mockDataPlane = {
      ...mockDataPlane,
      gateways: [
        {id: 'gw-dev', name: 'production'},
        {id: 'gw-eu', name: 'europe'},
      ],
    };
    render(<DashboardLayout />);

    expect(screen.getByTestId('gateway-switcher')).toBeInTheDocument();
  });

  it('lists the runtime pages when the runtime cannot be read, so the admin can see them and switch away', () => {
    mockUseCapabilities.mockReturnValue({can: () => false, isLoading: false, error: new Error('unreachable')});
    render(<DashboardLayout />);

    expect(within(screen.getByTestId('nav-gateway')).getByText('navigation:pages.roles')).toBeInTheDocument();
  });

  it('offers a switcher between runtimes when there are several, and works on the one chosen', async () => {
    const select = vi.fn();
    mockDataPlane = {
      ...mockDataPlane,
      name: 'production',
      gateways: [
        {id: 'gw-dev', name: 'production'},
        {id: 'gw-eu', name: 'europe'},
      ],
      select,
    };
    render(<DashboardLayout />);

    await userEvent.click(within(screen.getByTestId('gateway-switcher')).getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', {name: 'europe'}));

    expect(select).toHaveBeenCalledWith('gw-eu');
  });

  it("puts a project's overview with what this console holds, and what it builds under the runtime", () => {
    mockUseProjectSelection.mockReturnValue(inShop());
    render(<DashboardLayout />);

    const gateway = screen.getByTestId('nav-gateway');
    expect(within(gateway).queryByText('navigation:pages.overview')).not.toBeInTheDocument();
    for (const page of ['applications', 'agents', 'flows', 'users', 'groups', 'design']) {
      expect(within(gateway).getByText(`navigation:pages.${page}`)).toBeInTheDocument();
    }
    expect(screen.getByText('navigation:pages.overview')).toBeInTheDocument();
    expect(screen.queryByText('navigation:pages.deploymentPipeline')).not.toBeInTheDocument();
  });

  it('lists intents only inside a project, since each belongs to one', () => {
    render(<DashboardLayout />);

    expect(screen.queryByText('navigation:pages.authorizationDetailTypes')).not.toBeInTheDocument();
  });

  it('renders navigation items', () => {
    render(<DashboardLayout />);

    // Check for navigation items using translation keys
    expect(screen.getByText('navigation:pages.userTypes')).toBeInTheDocument();
    expect(screen.getByText('navigation:pages.connections')).toBeInTheDocument();
    // Applications, agents, flows, themes and notification templates belong to projects, so the organization
    // lists none of them.
    expect(screen.queryByText('navigation:pages.applications')).not.toBeInTheDocument();
    expect(screen.queryByText('navigation:pages.agents')).not.toBeInTheDocument();
    expect(screen.queryByText('navigation:pages.flows')).not.toBeInTheDocument();
    expect(screen.queryByText('navigation:pages.design')).not.toBeInTheDocument();
    expect(screen.queryByText('navigation:pages.notifications')).not.toBeInTheDocument();
    expect(screen.getByText('navigation:pages.resourceServers')).toBeInTheDocument();
    expect(screen.getByText('navigation:pages.gateways')).toBeInTheDocument();
    // Users and groups are listed in projects as well as the organization.
    expect(screen.getByText('navigation:pages.groups')).toBeInTheDocument();
    // Organization units, design and verifiable credentials belong to projects.
    expect(screen.queryByText('navigation:pages.organizationUnits')).not.toBeInTheDocument();
    expect(screen.queryByText('navigation:pages.design')).not.toBeInTheDocument();
    expect(screen.queryByText('navigation:pages.verifiableCredentials')).not.toBeInTheDocument();
  });

  it('should list Agent types under Identity setup directly after User types', () => {
    render(<DashboardLayout />);

    const userTypes = screen.getByRole('button', {name: 'navigation:pages.userTypes'});
    const agentTypes = screen.getByRole('button', {name: 'navigation:pages.agentTypes'});
    const items = screen.getAllByRole('button').filter((item) => item.textContent?.startsWith('navigation:pages.'));

    expect(items.indexOf(agentTypes)).toBe(items.indexOf(userTypes) + 1);
  });

  // Agent types pair with Agents the way User types pair with Users: the bot with a cog, beside the plain bot.
  it('should mark Agent types with the agent type icon', () => {
    render(<DashboardLayout />);

    expect(
      screen.getByRole('button', {name: 'navigation:pages.agentTypes'}).querySelector('svg.lucide-bot-cog'),
    ).toBeInTheDocument();
  });

  it.each([false, true])('keeps navigation icon sizes consistent when collapseSidebar is %s', (collapseSidebar) => {
    render(<DashboardLayout collapseSidebar={collapseSidebar} />);

    const applicationIcon = screen.getByRole('button', {name: 'navigation:pages.connections'}).querySelector('svg');
    expect(applicationIcon).toBeInTheDocument();

    const navigationIcons = screen.getByRole('navigation').querySelectorAll('.MuiListItemIcon-root svg');
    expect(navigationIcons.length).toBeGreaterThan(0);
    navigationIcons.forEach((icon) => {
      expect(icon).toHaveAttribute('width', applicationIcon?.getAttribute('width'));
      expect(icon).toHaveAttribute('height', applicationIcon?.getAttribute('height'));
    });
  });

  describe('capabilities', () => {
    it('hides the pages the admin cannot view, and groups left empty', () => {
      mockCapabilities = {can: (resource) => resource === 'user', isLoading: false};
      mockUseCapabilities.mockReturnValue(mockCapabilities);
      render(<DashboardLayout />);

      expect(screen.getByText('navigation:pages.overview')).toBeInTheDocument();
      expect(screen.queryByText('navigation:pages.gateways')).not.toBeInTheDocument();
      expect(screen.queryByText('navigation:pages.settings')).not.toBeInTheDocument();
      expect(screen.queryByText('navigation:categories.identitySetup')).not.toBeInTheDocument();
      expect(screen.queryByTestId('nav-gateway')).not.toBeInTheDocument();
      expect(screen.queryByText('navigation:pages.notifications')).not.toBeInTheDocument();
    });

    it('hides Agent types from admins who cannot view agent types', () => {
      mockCapabilities = {can: (resource) => resource !== 'agenttype', isLoading: false};
      mockUseCapabilities.mockReturnValue(mockCapabilities);
      render(<DashboardLayout />);

      expect(screen.getByRole('button', {name: 'navigation:pages.userTypes'})).toBeInTheDocument();
      expect(screen.queryByRole('button', {name: 'navigation:pages.agentTypes'})).not.toBeInTheDocument();
    });

    it('hides Projects from admins who cannot view projects', () => {
      mockCapabilities = {can: (resource) => resource !== 'project', isLoading: false};
      render(<DashboardLayout />);

      expect(screen.getByRole('button', {name: 'navigation:pages.userTypes'})).toBeInTheDocument();
      expect(screen.queryByText('navigation:pages.projects')).not.toBeInTheDocument();
    });

    it('keeps the navigation while the capabilities load', () => {
      mockCapabilities = {can: () => false, isLoading: true};
      render(<DashboardLayout />);

      expect(screen.getByText('navigation:pages.gateways')).toBeInTheDocument();
    });

    it('keeps a parent entry while one of its children is visible', () => {
      mockUseProjectSelection.mockReturnValue(inShop());
      mockCapabilities = {can: (resource) => resource === 'vc', isLoading: false};
      render(<DashboardLayout />);

      expect(screen.getByText('navigation:pages.verifiableCredentials')).toBeInTheDocument();
    });

    it("hides the project's pages the admin cannot view", () => {
      mockUseProjectSelection.mockReturnValue(inShop());
      mockCapabilities = {can: (resource) => resource === 'app', isLoading: false};
      mockUseCapabilities.mockReturnValue(mockCapabilities);
      render(<DashboardLayout />);

      expect(screen.getByText('navigation:pages.applications')).toBeInTheDocument();
      expect(screen.queryByText('navigation:pages.agents')).not.toBeInTheDocument();
      expect(screen.queryByText('navigation:pages.overview')).not.toBeInTheDocument();
    });

    it('offers Import / Export only to admins who can import or export', () => {
      mockCapabilities = {can: (resource) => resource !== 'import' && resource !== 'export', isLoading: false};
      const {unmount} = render(<DashboardLayout />);

      expect(screen.queryByRole('button', {name: 'navigation:pages.importExport'})).not.toBeInTheDocument();
      unmount();

      mockCapabilities = {can: (resource, action) => resource === 'export' && action === 'create', isLoading: false};
      render(<DashboardLayout />);

      expect(screen.getByRole('button', {name: 'navigation:pages.importExport'})).toBeInTheDocument();
    });

    it('shows a notice instead of a page the admin cannot view', () => {
      mockCapabilities = {can: (resource) => resource !== 'gateway', isLoading: false};
      mockPathname = '/gateways';
      render(<DashboardLayout />);

      expect(screen.queryByTestId('outlet')).not.toBeInTheDocument();
      expect(screen.getByText('navigation:forbidden.description')).toBeInTheDocument();
    });

    it('keeps the page when the capabilities could not be read', () => {
      mockCapabilities = {can: () => false, isLoading: false, error: new Error('unavailable')};
      mockPathname = '/gateways';
      render(<DashboardLayout />);

      expect(screen.getByTestId('outlet')).toBeInTheDocument();
      expect(screen.queryByText('navigation:forbidden.description')).not.toBeInTheDocument();
    });

    it('shows the page while the capabilities load', () => {
      mockCapabilities = {can: () => false, isLoading: true};
      mockPathname = '/gateways';
      render(<DashboardLayout />);

      expect(screen.getByTestId('outlet')).toBeInTheDocument();
    });
  });

  it('renders footer', () => {
    render(<DashboardLayout />);

    const currentYear = new Date().getFullYear();
    expect(screen.getByText(new RegExp(currentYear.toString()))).toBeInTheDocument();
  });

  it('does not start a second sign-in after signing out', async () => {
    const user = userEvent.setup();
    mockSignOut.mockResolvedValue(undefined);

    render(<DashboardLayout />);

    // Open the user menu first
    const userMenuTrigger = screen.getByLabelText('Account');
    await user.click(userMenuTrigger);

    // Click sign out menu item
    const signOutButton = await screen.findByText('common:actions.signOut');
    await user.click(signOutButton);

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalled();
    });
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('logs error when signOut fails', async () => {
    const user = userEvent.setup();
    const signOutError = new Error('Sign out failed');
    mockSignOut.mockRejectedValue(signOutError);

    render(<DashboardLayout />);

    // Open the user menu first
    const userMenuTrigger = screen.getByLabelText('Account');
    await user.click(userMenuTrigger);

    // Click sign out menu item
    const signOutButton = await screen.findByText('common:actions.signOut');
    await user.click(signOutButton);

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalled();
      expect(mockLoggerError).toHaveBeenCalledWith('Sign out failed', {error: signOutError});
    });
  });

  it('renders the user profile picture in the account menu when available', () => {
    mockUserData.mockReturnValue({
      name: 'Test User',
      email: 'test@example.com',
      picture: 'https://example.com/avatar.png',
    });

    render(<DashboardLayout />);

    const avatarImages = screen
      .getAllByRole<HTMLImageElement>('img')
      .filter((img) => img.src === 'https://example.com/avatar.png');
    expect(avatarImages.length).toBeGreaterThan(0);
  });

  it('renders two-letter initials in the account menu when there is no profile picture', () => {
    render(<DashboardLayout />);

    expect(screen.getAllByText('TU').length).toBeGreaterThan(0);
  });

  it('renders with fallback values when user data is missing', () => {
    mockUserData.mockReturnValue(null);

    render(<DashboardLayout />);

    expect(screen.getByTestId('outlet')).toBeInTheDocument();
  });

  it('renders with undefined user name and email', () => {
    mockUserData.mockReturnValue({name: undefined, email: undefined});

    render(<DashboardLayout />);

    expect(screen.getByTestId('outlet')).toBeInTheDocument();
  });

  describe('generic OIDC sign out', () => {
    let originalLocation: Location;

    beforeEach(() => {
      mockIsTrustedIssuerGenericOidc = true;
      mockSdkConfig = undefined;
      originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        value: {...originalLocation, href: ''},
        writable: true,
        configurable: true,
      });
    });

    afterEach(() => {
      Object.defineProperty(window, 'location', {
        value: originalLocation,
        writable: true,
        configurable: true,
      });
    });

    it('clears local session and redirects to client URL when end_session_endpoint is missing', async () => {
      mockDiscovery = {wellKnown: {}};
      const user = userEvent.setup();

      render(<DashboardLayout />);

      const userMenuTrigger = screen.getByLabelText('Account');
      await user.click(userMenuTrigger);

      const signOutButton = await screen.findByText('common:actions.signOut');
      await user.click(signOutButton);

      expect(mockClearSession).toHaveBeenCalled();
      expect(mockLoggerWarn).toHaveBeenCalledWith(expect.stringContaining('end_session_endpoint missing'));
      expect(window.location.href).toBe('https://localhost:5191/console');
    });

    it('clears local session and redirects to IdP end_session_endpoint when available', async () => {
      mockDiscovery = {wellKnown: {end_session_endpoint: 'https://idp.example.com/logout'}};
      const user = userEvent.setup();

      render(<DashboardLayout />);

      const userMenuTrigger = screen.getByLabelText('Account');
      await user.click(userMenuTrigger);

      const signOutButton = await screen.findByText('common:actions.signOut');
      await user.click(signOutButton);

      expect(mockClearSession).toHaveBeenCalled();
      expect(window.location.href).toContain('https://idp.example.com/logout');
      expect(window.location.href).toContain('client_id=test-client-id');
    });

    it('logs error when clearSession throws during generic OIDC sign out', async () => {
      mockDiscovery = {wellKnown: {end_session_endpoint: 'https://idp.example.com/logout'}};
      const sessionError = new Error('session clear failed');
      mockClearSession.mockImplementation(() => {
        throw sessionError;
      });
      const user = userEvent.setup();

      render(<DashboardLayout />);

      const userMenuTrigger = screen.getByLabelText('Account');
      await user.click(userMenuTrigger);

      const signOutButton = await screen.findByText('common:actions.signOut');
      await user.click(signOutButton);

      expect(mockLoggerError).toHaveBeenCalledWith(expect.stringContaining('Failed to clear local session'), {
        error: sessionError,
      });
    });

    it('signs out through the backend when the SDK runs behind a BFF', async () => {
      mockSdkConfig = {endpoints: {backend: {signOut: '/_auth/iam/logout'}}};
      mockDiscovery = {wellKnown: {end_session_endpoint: 'https://console.example.com/oauth2/logout'}};
      mockSignOut.mockResolvedValue(undefined);
      const user = userEvent.setup();

      render(<DashboardLayout />);

      const userMenuTrigger = screen.getByLabelText('Account');
      await user.click(userMenuTrigger);

      const signOutButton = await screen.findByText('common:actions.signOut');
      await user.click(signOutButton);

      expect(mockSignOut).toHaveBeenCalled();
      expect(mockClearSession).not.toHaveBeenCalled();
      expect(window.location.href).toBe('');
    });
  });
});
