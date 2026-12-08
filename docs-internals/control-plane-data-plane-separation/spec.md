# Control Plane and Data Plane Separation Specification

- **Status:** Draft
- **Version:** 0.3
- **Related documents:** [#4281](https://github.com/thunder-id/thunderid/issues/4281) (separate ThunderID into a Control Plane and a Data Plane), [#5582](https://github.com/thunder-id/thunderid/issues/5582) (default gateway)

## Summary

One ThunderID deployment used to author configuration and serve authentication in the same process. Teams that run several deployments, or that want every administrative surface kept off the process users hit, had no way to separate the two.

This specification defines the split. A **Control Plane (CP)** is where operators go to find and organize their deployments. It serves no authentication traffic and holds no identity configuration: it keeps **projects** and the **registry of the runtimes** (gateways) it knows about, and serves the console. A **Data Plane (DP)**, called a **gateway** or **runtime** from the CP's side, is where users authenticate and where everything an identity deployment is made of (applications, agents, users, groups, roles, flows, connections, themes, translations, settings) lives.

The governing decision: **the CP holds almost nothing, and each runtime is administered where it is.** The CP console calls a runtime's own management API from the browser, with the operator's own token, so the runtime authorizes and audits the real person and the CP is not in the path. Nothing is deployed from the CP to a runtime, so nothing on a runtime is read only because of the CP.

In scope: the two entry points and deployment shapes, operator sign-in on the CP, the project and gateway registries, and how the console reaches a runtime. Out of scope: the content of each runtime resource type, the project data model (see [Discussion #5862](https://github.com/thunder-id/thunderid/discussions/5862#discussioncomment-19390966) and `.agent/skills/backend/resource.md`), and the Console screens beyond the behaviors they rely on.

## Architecture

```mermaid
flowchart LR
    Op["Operator"] -->|"Console (console-cp)"| CP
    Op -->|"signs in at the default gateway"| DP
    Op -->|"management calls, operator token<br/>(or gateways.url_template)"| DP

    subgraph CP["Control Plane (cmd/cpserver)"]
        direction TB
        Proj["Projects"]
        Reg["Gateway registry"]
        Cfg["Server config<br/>cors, csp, translations,<br/>capabilities"]
        CPDB[("Config and entity DB<br/>PROJECT, GATEWAY, SERVER_CONFIG")]
        Proj --> CPDB
        Reg --> CPDB
        Cfg --> CPDB
    end

    DP["Data Plane / gateway (cmd/server)<br/>authentication runtime, management APIs,<br/>/gate, /console, trusted issuer for the CP"] -.->|"JWKS, operator token<br/>checked by CP"| CP
    Users["Users, agents, machines"] -->|"authenticate"| DP
```

| Component | Location | Role |
|---|---|---|
| Data Plane server | `backend/cmd/server` | Authentication, tokens, flows, `/gate`, `/console`, and the management APIs for everything a deployment holds. The DP-alone shape is this binary used on its own. |
| Control Plane server | `backend/cmd/cpserver` | Projects, the gateway registry, server config, translations and capabilities for `console-cp`. Wires no identity configuration and no authentication runtime. |
| Gateway module | `backend/internal/gateway` | The registry: register, read, update and delete a gateway. |
| Project module | `backend/internal/project` | Projects. CP only. |
| Quickstart pack | `quickstart/` | A CP and the DP it knows about, wired together by `setup.sh`. The DP also signs operators into the CP. |

Ownership boundaries:

- The CP owns the project and gateway registries. A runtime owns everything else, including users' runtime state: sessions, tokens, credentials set through flows, and users created at sign-up.
- A project is a label: runtime resources carry its id. The runtime stores the id without checking it, so the CP does not know what a project holds.
- One CP knows one or more runtimes (`gateway.max_gateways`, five by default). A runtime does not know the CP beyond trusting the issuer of the operator's token.

## Detailed design

### Entry points and server mode

The role of a process is chosen by the binary that starts it. `cmd/cpserver` and `cmd/server` each pass `config.WithMode(...)` to `InitializeServerRuntime`, producing `ServerModeControlPlane` or `ServerModeDataPlane` (the default). The mode is a field of `ServerRuntime` and is not part of `Config`, so no configuration file can switch it.

The CP binary wires only the modules it needs: `cpserver/servicemanager.go` calls `project`, `gateway`, `serverconfig`, `capability` and the translations service, plus the platform plumbing (security, key manager, audit, health). Every other module's routes are absent, not disabled, so a resource or runtime endpoint on a CP answers `404`. `cmd/cpserver/surface_test.go` fails if the binary links an authentication runtime package.

The CP binary still links the domain packages the shared importer imports, though it wires none of their services. The CP's bootstrap creates its default project and registers the managed runtime through the importer; a document of any other type is refused as unsupported.

Deployment shapes:

| Shape | Processes | Notes |
|---|---|---|
| All-in-one (quickstart) | DP (8090), CP (8095) | The `thunderid` quickstart pack, wired together by `setup.sh`. The DP is also the DP that signs CP operators in: the CP trusts it as its issuer, and accepts only a token issued for the CP's own URL, so the DP's other tokens (its own consoles') do not open the CP. |
| DP alone | one DP binary (`thunderid-gateway` pack) | Authors and serves in one place. No CP. Still supported. |
| DP known to a CP | DP binary, plus a CP elsewhere | The CP lists the DP; the console administers it directly. |

### Operator sign-in and permissions on the CP

A CP has no sign-in flow. Operators sign in at a DP that the CP trusts as an issuer (`server.security.trusted_issuer.*`). The CP checks the token's issuer, audience and signature against the issuer's JWKS, and enforces the root `system` permission (or a child such as `system:gateway:view`). A token the trusted issuer did not sign is refused, as is one without the permission, and one issued for another audience.

`server.security.trusted_issuer.ca_cert_file` names the one certificate authority the CP verifies the issuer's endpoints against, for an issuer serving a certificate no public authority signed. It is used for the JWKS fetch and for the user lookup, and only for those.

System permissions are built from two catalogs, selected by plane: `InitControlPlanePermissions` declares the `system` tree the CP enforces, and `InitDataPlanePermissions` declares the set a DP enforces. The CP resource server that issues the CP's scopes is imported into the issuer from `backend/cmd/cpserver/idp-bootstrap`.

When `server.security.trusted_issuer.user_lookup` is configured, the CP resolves a token's user id to a name where one is shown. The name is read when shown and never stored.

### Gateway registry

A gateway is a DP the CP knows about. It has a name, a `baseUrl`, a key, an optional CA certificate and an `isDefault` flag. Name and address are each unique per deployment, and at most one gateway is the default.

- **Store modes.** `gateway.store` is `mutable` (database only), `declarative` (files only, API registration refused) or `composite` (both; a gateway declared in a file cannot be edited or deleted through the API and never returns its key). `composite` is the default.
- **Bound.** `gateway.max_gateways` (default 5). An explicit zero means know none.
- **Address rules.** A base URL naming a loopback, link-local or private address is refused at registration unless `gateway.allow_private_addresses` is on.
- **Key handling.** The key is returned once, on registration, and never again. It is stored encrypted. Nothing on the CP presents it to a runtime today.
- **Default gateway.** Registering a default moves the default. The default is the runtime the console works on when the admin has not chosen one, and the address the console shows for an application's runtime endpoints.

### Reaching a gateway's management API

The CP console administers what a DP owns (applications, flows, connections, identity providers, users, groups, roles, agents and the rest) by calling the DP's own management API from the browser, at the gateway's `baseUrl`, with the operator's own access token. The CP does not forward these calls: it has no proxy.

`gateways.url_template` in the console's `config.js`, with `{id}` standing for the gateway's id (for example `https://proxy.example.com/{id}`), points the console somewhere else instead. Use it to put a reverse proxy of your own in front of a gateway the browser cannot reach. Unset, the gateway's `baseUrl` is called.

- **Credential.** The operator's own access token. The gateway verifies it and authorizes the operator as itself, so its audit log names the person.
- **CORS and TLS.** The gateway must allow the console's origin in its `cors` server configuration, the browser must trust the gateway's certificate and be able to reach it, and the console's `connect-src` must allow the gateway. The quickstart pack ships all of this.
- **Trust.** The gateway that signs operators in verifies its own tokens. Any other gateway trusts the token's issuer through `server.security.trusted_issuer`, with `ca_cert_file` when the issuer's certificate is not one it already trusts. The token carries the CP as its audience, since the issuer accepts a single `resource` parameter (`invalid_target` otherwise), so another gateway's `trusted_issuer.audience` is the CP's address. A token the issuer signed for the CP is therefore accepted by every gateway configured this way, and a gateway handed one can present it to the CP or to another gateway. A per gateway audience needs a token exchange, which the issuer does not offer for this.
- **Who may call.** Only the gateway decides. It applies its own permissions to the token, so an operator needs scopes the gateway understands (`org:<resource>:<action>` with an `ouId` claim, or the root `system` permission). On a DP only a token with the root `system` permission writes the resources that apply to the whole deployment: root organization units, themes, layouts, translations, server configuration and authorization detail types.
- **What is not reached.** The console only calls the gateway's management resources, `flow/meta` and `POST flow/execute`. The gateway's import and its variable and secret stores take the management key, which the console never holds.

### Data model

All tables carry `DEPLOYMENT_ID`. They live in the `configdb` and `entitydb` scripts, which the CP and DP share.

| Table | Plane | Holds |
|---|---|---|
| `PROJECT` | CP | Projects: id, handle, display name, description. |
| `GATEWAY` | CP | Registered gateways: name, base URL, encrypted key, CA certificate, `IS_DEFAULT` (partial unique index, one per deployment). |
| `SERVER_CONFIG`, `TRANSLATION` | both | Server-wide sections and translations. |

The CP's database holds the shared schema; it uses only the tables above.

### API

CP: `/projects` (CRUD, and `/{id}/deletion-check`), `/gateways` (CRUD), `/server-config` (`cors`, `csp`), `/i18n`, `/capabilities`, `/import` (projects, gateways and server configuration only). MCP tools serve the project operations. Every route requires the `system` permission or the child for its resource.

DP: the management APIs of every resource, plus `/import`, `/import/managed`, `/import/delete`, `/variables` and `/secrets` (management key).

Error codes are listed in the user guides and in `error_constants.go` of each module.

### Configuration

| Key | Plane | Default | Notes |
|---|---|---|---|
| `gateway.max_gateways` | CP | 5 | |
| `gateway.store` | CP | `composite` | |
| `gateway.allow_private_addresses` | CP | `false` | |
| `server.security.trusted_issuer.*` | CP | empty | Includes `ca_cert_file` and `user_lookup.*` |
| `server.security.management_api_key_hash` | DP | empty (off) | |

The configuration schema still accepts the keys the removed deploy pipeline read (`gateway.max_versions`, `gateway.auto_apply`, `gateway.pipeline`, `gateway.apply_timeout_seconds`, `gateway.removal_confirmation_threshold`, `gateway.unused_value_*`). The CP reads none of them, and they are removed in a later pass.

All are deployment level.

## Requirements

Each acceptance criterion names the test that covers it. Gaps are in Open questions, not here.

### R1. The planes are separate builds

**Requirement:** As an operator, I run a Control Plane that serves no authentication traffic and holds no identity configuration, and a Data Plane that serves users and holds everything a deployment is made of.

**Acceptance criteria:**

- **AC1.1:** Given a Control Plane, when a client calls a runtime endpoint such as `/oauth2/token`, then it answers `404`. Verified by `controlplane_test.go` `TestRuntimeEndpointsAreNotServed`.
- **AC1.2:** Given a Control Plane, when a client calls a resource API such as `/applications` or `/flows`, then it answers `404`. Verified by `TestResourceAPIsAreNotServed` and `pack/smoke` `TestTheControlPlaneKeepsOnlyProjectsAndRuntimes`.
- **AC1.3:** Given the quickstart pack, when it starts, then the DP and the CP each answer on their own port. Verified by `pack/smoke` `TestEveryPlaneAnswers`.
- **AC1.4:** Given a configuration file that names a mode, when the server starts, then the mode is still the one the entry point set. Verified by `runtimeconfig_test.go` and `config_test.go`.
- **AC1.5:** Given a write on the Control Plane, when the DP is read afterwards, then none of its resources is read only. Verified by `pack/smoke` `TestAWriteOnTheControlPlaneLeavesTheDataPlaneEditable`.

### R2. Operators sign in through a trusted issuer

**Requirement:** As an operator, I sign in to the CP with a token from a DP the CP trusts, scoped by system permissions and issued for the CP.

**Acceptance criteria:**

- **AC2.1:** Given a token without the `system` scope, when it calls a CP API, then it is refused. Verified by `TestATokenWithoutTheSystemScopeIsRefused`.
- **AC2.2:** Given a token the trusted issuer did not sign, when it calls a CP API, then it is refused. Verified by `TestATokenTheTrustedIssuerDidNotSignIsRefused`.
- **AC2.3:** Given each plane, when it receives its own token, then it accepts it, and the CP refuses a DP token issued for another audience. Verified by `pack/smoke` `TestEachPlaneAcceptsItsOwnToken`.
- **AC2.4:** Given the data plane permission catalog, when it is built, then it holds the data plane set only. Verified by `data_plane_permissions_test.go`.

### R3. Gateways are registered and bounded

**Requirement:** As an administrator, I register the runtimes my CP knows about, with one marked as default.

**Acceptance criteria:**

- **AC3.1:** Given a registered gateway, when it is read back, then the key is not returned, and it is returned only at registration. Verified by `gateway_api_test.go` `TestOnlyRegistrationReturnsTheKey` and `controlplane_test.go` `TestAGatewayIsRegisteredReadChangedAndRemoved`.
- **AC3.2:** Given a registered address or name, when it is registered again, then it is refused. Verified by `TestAGatewayRegistersOnce` and `TestANameRegistersOnce`.
- **AC3.3:** Given a new default gateway, when it is registered, then the previous default is no longer the default. Verified by `TestRegisteringADefaultGatewayMovesTheDefault`.
- **AC3.4:** Given `gateway.max_gateways` registrations, when another is registered one at a time, then it is refused. The bound is a guard, not an invariant or a security boundary: concurrent registrations on PostgreSQL can exceed it. Verified by `TestTheBoundIsEnforced`.
- **AC3.5:** Given a base URL that is not usable, such as a private address, when it is registered or updated, then it is refused. Verified by `TestAnUnusableRegistrationIsRefused` and `TestUpdateRefusesAnUnusableAddress`.
- **AC3.6:** Given a gateway declared in a file, when the API edits or deletes it, then it is refused. Verified by `TestADeclaredGatewayCannotBeEditedThroughTheAPI` and `TestADeclaredGatewayCannotBeDeletedThroughTheAPI`.
- **AC3.7:** Given a gateway change, when it is made, then an audit line names the administrator and the gateway and records neither its name, address nor key. Verified by `gateway_audit_test.go` `TestGatewayChangesAreAudited`.

### R4. Projects are kept on the CP

**Requirement:** As an administrator, I create projects on the CP, and runtime resources can carry a project's id.

**Acceptance criteria:**

- **AC4.1:** Given the CP's bootstrap, when it runs, then the default project exists. Verified by `project/project_import_test.go` `TestBootstrapCreatesTheDefaultProject` and `pack/smoke` `TestTheControlPlaneKeepsOnlyProjectsAndRuntimes`.
- **AC4.2:** Given a project, when it is created, read, listed, updated and deleted, then each works, and a delete of a project that does not exist succeeds. Verified by `project/project_api_test.go`.
- **AC4.3:** Given a project change, when it is made, then an audit line names the administrator and the project and records no name, handle or description. Verified by `project_audit_test.go` `TestProjectChangesAreAudited`.
- **AC4.4:** Given a project, when the project tools are called over MCP, then they work as the REST API does. Verified by `project/project_mcp_test.go`.

## Removed

Earlier versions of this specification (0.1 and 0.2) had the CP author configuration, capture it as versions and apply it to the gateways it administered through the DP's import API, with a pipeline, promotion, auto apply and value capture. That design is gone: the CP no longer authors or deploys anything, and its console administers each runtime directly. The versions, apply, revert, master, lease, pipeline, auto apply and value capture code, their API and their tests are removed from the CP, together with the resource services it authored, the proxy that forwarded the console's calls, and the configuration schema they read stays until a later pass.

What the DP kept for receiving a deploy (`POST /import/managed`, the managed resource marker, the management API key's access to `/variables` and `/secrets`) is unused by any CP and is not part of the CP's behavior. It is still in the DP code and is a candidate for removal.

## Open questions

These are known gaps in what is built, or decisions not yet made. None is a requirement above.

1. **Revocation does not cross planes.** The CP accepts a token a DP revoked until the token expires. Pushing revocation events from a DP to the CP (RFC 8935 signed event tokens) is not built, so `server.security.token_revocation.source` accepts `db` only.
2. **Threat model.** None exists for this design. The console calls runtimes directly with a token issued for the CP, a trust path between the planes, and the docs-internals readme expects a threat model for it.
3. **A project is not checked against the runtimes.** A runtime stores a project id without checking it, and the CP's delete of a project does not look at what the runtimes hold with that id.
4. **The CP binary still links the domain packages.** The shared importer imports them, so the binary carries code it never wires. A bootstrap importer that holds only projects, gateways and server configuration would unlink them.
5. **Unused configuration and DP code.** The schema keys listed under Configuration, and the DP's deploy receiving side, are unused and remain until removed.
6. **The gateway key and CA certificate** are held but nothing on the CP presents them to a runtime. Whether a registration still needs them is undecided.
7. **Private runtimes** need a reverse proxy of the operator's own and `gateways.url_template`, since the console calls the runtime from the browser.

## Change log

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-11-13 | Initial specification. |
| 0.2 | 2026-11-16 | An application's Flow Secret is exported as a secret reference and captured to the first gateway. |
| 0.3 | 2026-12-04 | The CP keeps only projects and the registry of its runtimes. Versions, apply, promotion, auto apply and value capture are removed, as are the resource services the CP authored and the proxy for the console's calls. The console calls each runtime directly with the operator's token (`gateways.url_template` for a reverse proxy). The pack signs operators in at the DP and has no separate issuer deployment. |
