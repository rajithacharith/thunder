// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

// Package main is the Control Plane (CP) server entry point. It registers only what the control
// plane holds itself: the projects, the registry of the runtimes (gateways) it knows about, the
// server-wide settings it serves its console with, the translations that console shows, and the
// capabilities it reports.
//
// Everything an identity deployment is made of (applications, users, flows and the rest) lives in
// the runtimes, which the console administers directly with the operator's own token. Runtime
// components are deliberately absent too: no OAuth2/OIDC token issuance, no login or registration,
// no flow execution, no authorization evaluation, and no verifiable-credential issuance or
// verification. Anything present in cmd/server/servicemanager.go but absent here is a data plane
// concern that this build drops.
package main

import (
	"context"
	"net/http"
	"time"

	mcpsdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/thunder-id/thunderid/internal/capability"
	"github.com/thunder-id/thunderid/internal/gateway"
	"github.com/thunder-id/thunderid/internal/project"
	"github.com/thunder-id/thunderid/internal/serverconfig"
	"github.com/thunder-id/thunderid/internal/system/cache"
	"github.com/thunder-id/thunderid/internal/system/cmodels"
	"github.com/thunder-id/thunderid/internal/system/config"
	"github.com/thunder-id/thunderid/internal/system/cors"
	"github.com/thunder-id/thunderid/internal/system/csp"
	dbprovider "github.com/thunder-id/thunderid/internal/system/database/provider"
	"github.com/thunder-id/thunderid/internal/system/eventbus"
	healthcheckservice "github.com/thunder-id/thunderid/internal/system/healthcheck/service"
	httpservice "github.com/thunder-id/thunderid/internal/system/http"
	i18nmgt "github.com/thunder-id/thunderid/internal/system/i18n/mgt"
	"github.com/thunder-id/thunderid/internal/system/importer"
	"github.com/thunder-id/thunderid/internal/system/jose"
	joseconfig "github.com/thunder-id/thunderid/internal/system/jose/config"
	"github.com/thunder-id/thunderid/internal/system/jose/jwt"
	"github.com/thunder-id/thunderid/internal/system/kmprovider"
	"github.com/thunder-id/thunderid/internal/system/kmprovider/defaultkm/pki"
	"github.com/thunder-id/thunderid/internal/system/log"
	"github.com/thunder-id/thunderid/internal/system/mcp"
	"github.com/thunder-id/thunderid/internal/system/observability"
	"github.com/thunder-id/thunderid/internal/system/services"
	"github.com/thunder-id/thunderid/internal/system/sysauthz"
)

// observabilitySvc is the observability service instance. This is used for graceful shutdown.
var observabilitySvc observability.ObservabilityServiceInterface

// registerServices registers the Control Plane's services with the provided HTTP multiplexer, with the
// services that audit what they change publishing on auditBus. It returns the runtime crypto provider, which
// supplies the TLS material, and the import service so
// the bootstrap subcommand can create the default project and register the managed runtime in-process
// through the same service instances.
func registerServices(mux *http.ServeMux, cacheManager cache.CacheManagerInterface,
	auditBus eventbus.EventBusInterface) (
	jwt.JWTServiceInterface, kmprovider.RuntimeCryptoProvider, importer.ImportServiceInterface, *mcpsdk.Server) {
	logger := log.GetLogger()

	// Service registration runs during application startup, outside any request.
	ctx := context.Background()

	// Load the server's private key. Here it provides the config-at-rest encryption key, which keeps the
	// keys of the registered runtimes encrypted, and signs the management API surface's JWTs; it issues
	// no end-user access or ID tokens, which are a data plane responsibility.
	pkiService, err := pki.Initialize()
	fatalOnError(ctx, logger, err, "Failed to initialize certificate service")

	runtimeCryptoSvc, configCryptoSvc, err := kmprovider.Initialize(pkiService)
	fatalOnError(ctx, logger, err, "Failed to initialize key manager provider")
	// Inject the ConfigCryptoProvider into cmodels. This breaks the import cycle that would
	// arise if cmodels were to directly import the kmprovider/defaultkm package.
	cmodels.SetConfigCryptoProvider(configCryptoSvc)

	runtime := config.GetServerRuntime()
	joseCfg := joseconfig.Config{
		Issuer:                  runtime.Config.JWT.Issuer,
		ValidityPeriod:          runtime.Config.JWT.ValidityPeriod,
		Audience:                runtime.Config.JWT.Audience,
		PreferredKeyID:          runtime.Config.JWT.PreferredKeyID,
		Leeway:                  runtime.Config.JWT.Leeway,
		JWKSCacheTTL:            time.Duration(runtime.Config.Server.SecurityConfig.JWKSCacheTTL) * time.Second,
		TrustedIssuerCACertFile: runtime.Config.Server.SecurityConfig.TrustedIssuer.CACertFile,
	}
	// The trusted issuer's keys are fetched through these clients, which refuse private addresses unless
	// the deployment allows them.
	outboundClients := httpservice.Initialize(runtime.Config.Server.AllowPrivateAddresses)
	strictOutboundClients := httpservice.Initialize(false)

	jwtService, _, err := jose.Initialize(runtimeCryptoSvc, joseCfg, outboundClients, strictOutboundClients)
	fatalOnError(ctx, logger, err, "Failed to initialize JOSE services")

	observabilitySvc = observability.Initialize(config.GetServerRuntime().Config.Observability)

	// Initialize MCP server early so packages initializing below can register tools.
	// Route mounting (mcp.Initialize) happens later in main(), once the token-revocation enforcer
	// exists - mcp.DefaultGuard needs it to reject revoked tokens the same way the REST gate does.
	mcpServer := mcp.NewServer()

	// A control plane token names the business organization unit that selects the deployment, not an
	// organization unit of this plane, so every caller acts across the whole deployment.
	ouAuthzService, err := sysauthz.InitializeDeploymentBoundedAuthorization()
	fatalOnError(ctx, logger, err, "Failed to initialize system authorization service")

	// The translations the console shows are served from here.
	_, _, err = i18nmgt.Initialize(mux, config.GetServerRuntime().Config.Translation, ouAuthzService)
	fatalOnError(ctx, logger, err, "Failed to initialize i18n service")

	projectService, _, err := project.Initialize(mux, mcpServer, auditBus)
	fatalOnError(ctx, logger, err, "Failed to initialize ProjectService")

	// Server-wide configuration this plane serves its console with: the origins allowed to call it and the
	// security policy of its pages.
	serverConfigHandlers := map[serverconfig.ConfigName]serverconfig.ServerConfigHandlerInterface{
		serverconfig.ConfigNameCORS: cors.OriginHandler{},
		serverconfig.ConfigNameCSP:  csp.PolicyHandler{},
	}
	serverConfigService, _, err := serverconfig.Initialize(mux, cacheManager, serverConfigHandlers,
		observabilitySvc, auditBus, ouAuthzService)
	fatalOnError(ctx, logger, err, "Failed to initialize server config service")

	// CORS origins come from the server-config cors section.
	cors.InitializeDynamicMatcher(serverConfigService)

	// The security-headers middleware reads the deny-first CSP policy from the server-config csp section.
	csp.InitializeConfigReader(serverConfigService)

	capability.Initialize(mux, ouAuthzService)

	gatewayService, err := gateway.InitializeRegistry(mux, auditBus)
	fatalOnError(ctx, logger, err, "Failed to initialize gateway service")

	// The import service creates the default project and registers the managed runtime when the
	// bootstrap runs. It holds no service for any other resource, and refuses a document of any other
	// type.
	importService, err := importer.InitializeControlPlane(mux, serverConfigService, gatewayService, projectService,
		auditBus)
	fatalOnError(ctx, logger, err, "Failed to initialize import service")

	healthSvc := healthcheckservice.Initialize(dbprovider.GetDBProvider(), dbprovider.GetRedisProvider())
	services.NewHealthCheckService(mux, healthSvc)

	return jwtService, runtimeCryptoSvc, importService, mcpServer
}

func unregisterServices() {
	observabilitySvc.Shutdown()
}

func fatalOnError(ctx context.Context, logger *log.Logger, err error, msg string) {
	if err != nil {
		logger.Fatal(ctx, msg, log.Error(err))
	}
}

// buildHashConfig constructs a cryptolib.HashConfig from the server configuration.
