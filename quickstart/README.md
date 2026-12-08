# Quickstart pack: build and run

The quickstart pack runs two ThunderID deployments already wired together:

| Deployment | Port | Role |
|---|---|---|
| **dp** (managed Data Plane) | 8090 | The Data Plane the Control Plane administers. Its own console is the **Admin Console** (Users, Agents, Groups, Roles), registered as the `ADMIN_CONSOLE` application. It also signs operators into the Control Plane console, through the `CP_CONSOLE` application. |
| **cp** (Control Plane) | 8095 | The Control Plane console. It keeps the projects and the list of runtimes (dp is registered at setup), and its console administers dp directly. |

There is one account, asked for once in `setup`: **admin** (default username `admin`), the default administrator, created on dp. It signs into the Control Plane console and the Data Plane Admin Console. The Control Plane holds no users.

## Architecture

How a sign-in and a request work:

1. An operator opens the Control Plane console at `https://localhost:8095/console`.
2. The console has no login of its own. It redirects to dp's Gate for an OIDC sign-in (PKCE, client `CP_CONSOLE`).
3. dp returns a token for the Control Plane's own URL (the `resource` the console asks for). dp holds the Control Plane resource server, which is registered under that URL and declares the `system` permissions the Control Plane enforces. The Control Plane trusts dp as its issuer (`server.security.trusted_issuer`) and accepts a token only when it is issued for the Control Plane's URL, so a dp token for any other audience, such as the one the Admin Console signs in with, is refused. dp accepts the same token for its own APIs, which is what lets the console administer it.
4. After sign-in the console calls dp directly, from the browser, with the same token. dp checks it and the operator's permissions, so dp's audit log names the person. The Control Plane is called only for projects, runtimes, its settings and its translations.
5. An operator opens the Data Plane Admin Console at `https://localhost:8090/console` and signs in on dp's own Gate (client `ADMIN_CONSOLE`).

## Prerequisites

- Go (version from `backend/go.mod`), Node.js and pnpm (the build installs pnpm if it is missing)
- `zip`, `curl`, `openssl` and `lsof` on the PATH (macOS and Linux)
- On Windows: PowerShell 7 or later and `sqlite3` on the PATH. `curl`, `openssl`, `lsof` and `zip` are not needed

## Build

Run from the repository root.

```bash
# 1. Build the frontend apps (gate, console, console-cp, admin-console)
./build.sh build_frontend

# 2. Build both backends and package the pack
./build.sh build_quickstart
```

`build_quickstart` does not build the frontend, so step 1 must come first. Skip it only if `frontend/apps/*/dist` is already up to date.

To rebuild after a code change, repeat the step that covers it. After a frontend-only change, run step 1 and then `./build.sh package_quickstart`, which repackages without rebuilding the Go binaries. That only works once `build_quickstart` has built them before; on a clean tree run `build_quickstart`. `make build_quickstart` does the same as the second command.

The result is `target/dist/thunderid-<version>-<os>-<arch>.zip`.

### What packaging does

`package_quickstart` in [build.sh](../build.sh) assembles `dp/` and `cp/` from the normal Data Plane and Control Plane packages, then:

- layers the bootstrap resources under [bootstrap/](bootstrap) onto each plane (see below)
- strips the default `CONSOLE` application from every plane's bootstrap, since none of them use it
- ships `console-cp` (the console that runs every operation as a direct API call) as the Control Plane's console, and points it at dp as its trusted issuer, with client `CP_CONSOLE`
- configures the Control Plane to trust dp as the issuer of its operators' tokens, for the Control Plane's own URL as the audience, with the pack's shared certificate as the authority its keys are fetched against
- adds the Control Plane resource server ([backend/cmd/cpserver/idp-bootstrap](../backend/cmd/cpserver/idp-bootstrap)) to dp, because the console asks dp for a token for the Control Plane's URL, and grants its `system` permission to the operator's group
- allows dp's port in the Control Plane console's `connect-src`
- points the managed dp's admin console at client `ADMIN_CONSOLE`
- keeps the default admin, group and role on dp, and adds a role on dp that grants the admin group `system` on the Control Plane resource server
- turns on `gateway.allow_private_addresses` in the Control Plane's `deployment.yaml`, which lets it register dp on `localhost`, which it refuses by default
- turns on `server.allow_private_addresses` in the `deployment.yaml` of dp and cp, so identity providers, email and SMS providers, HTTP request steps and back-channel logout receivers you run on `localhost` work out of the box. Every other deployment refuses those addresses by default
- adds [bootstrap.sh](bootstrap.sh) as `quickstart-bootstrap.sh` next to `setup.sh` and `start.sh`

### Bootstrap resources

| Directory | Layered onto | Contents |
|---|---|---|
| [bootstrap/dp](bootstrap/dp) | dp | The CORS allowlist for the Control Plane console's origin; the `ADMIN_CONSOLE` and `CP_CONSOLE` applications (both in the default project); the role that grants the default Administrators group `system` on the Control Plane resource server. The Control Plane holds none of it. |
| [bootstrap/cp](bootstrap/cp) | cp | Registers dp as a runtime (`00-` prefix so it exists before other resources are written). The Control Plane's own default project is created from `backend/cmd/cpserver/bootstrap`. |

[bootstrap.sh](bootstrap.sh) holds what these templates need from the environment: the console URLs and the dp certificate.

## Run

```bash
cd target/dist
unzip thunderid-[0-9]*.zip
cd thunderid-[0-9]*
./setup.sh   # once
./start.sh
```

On Windows, build with `.\build.ps1 build_quickstart`, extract `thunderid-[0-9]*-win-x64.zip`, and run the PowerShell equivalents from the extracted folder:

```powershell
.\setup.ps1   # once
.\start.ps1
```

The two sets of scripts do the same work; [bootstrap.ps1](bootstrap.ps1) is the PowerShell counterpart of [bootstrap.sh](bootstrap.sh).

`setup.sh` runs once, in order:

1. Prompts for the admin's username and password (a generated password is offered): default username `admin`. Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` to skip the prompt, for example in CI. With nothing supplied and no terminal, the password is generated and printed at the end.
2. Generates the management key the Control Plane uses to reach dp (dp trusts its SHA-256 digest, written into dp's `deployment.yaml`), sets up dp, shares dp's TLS certificate with cp, then sets up cp. A key already in `QUICKSTART_GATEWAY_KEY` is used instead of a generated one, which is how the E2E pipeline gets the key it imports deployment-wide resources with.

`start.sh` then starts both and prints the URLs. It does not repeat the setup, so settings changed since (for example the onboarding flow) survive a restart. Running `setup.sh` again resets them.

Press Ctrl+C to stop both.

## URLs

| What | URL |
|---|---|
| Control Plane console | https://localhost:8095/console |
| Data Plane Admin Console | https://localhost:8090/console |
| Data Plane Gate (login) | https://localhost:8090/gate |

Both use one self-signed certificate, so accept the browser warning once. Sign in to both consoles with `admin`.

## How the console reaches dp

The Control Plane console calls dp directly from the browser, at `https://localhost:8090`, with the operator's token. The Control Plane has no proxy for these calls. The pack allows the console's origin in dp's CORS allowlist and dp's port in the console's `connect-src`, and the browser has to trust the pack's certificate, which is why the certificate is shared. dp's own checks are the only gate.

To send the calls somewhere else, such as a reverse proxy of your own in front of a dp the browser cannot reach, set `gateways.url_template` in the console's `config.js` (`cp/apps/console/config.js`) and restart the Control Plane. `{id}` stands for the gateway's id:

```js
gateways: {url_template: 'https://proxy.example.com/{id}'},
```

## Checking that the console administers dp

1. Sign in to the Control Plane console with `admin`, and create something on the runtime, for example a user under Users, Add User (pick a user type, then click an organization unit; the button stays disabled until one is chosen).
2. Open the Data Plane Admin Console with `admin`. The new user is listed under Users straight away: it was written to dp itself, and nothing is read only there.
3. In the browser's network tab, the Control Plane console's calls for users, applications and the rest go to `https://localhost:8090`, not to `https://localhost:8095`.

On the Control Plane, `GET /projects` and `GET /gateways` answer, and the APIs for what a runtime owns (`/applications`, `/users`, `/flows` and the rest) answer `404`.

## Starting over

Both deployments keep their state in their own SQLite databases and key material. To reset, stop the pack and delete the unzipped folder, then unzip again. Do this after rebuilding the pack, because bootstrap resources only apply on a fresh database; a stale one keeps old applications such as `CONSOLE`.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `environment variable ... is not set` during setup | Running an old `setup.sh` against a newly built pack, or the reverse. Rebuild and unzip fresh. |
| `port already in use` | Another process holds 8090 or 8095. The script clears them at start, but a process from another user may remain. |
| The import of an agent reports `Owner not found` | An agent's owner must be a user that exists on dp. Both Wayfinder sample bundles take it from `AGENT_OWNER_ID` in `thunderid.env`, which defaults to the default admin's ID, `01900000-0000-7000-8000-000000000030`. Import the bundles to dp (with its management API key), and in the console's Add Agent form choose that user as the owner. |
| Signing into the CP console fails with `invalid_target` | dp has no resource server for the Control Plane's URL. The pack registers it at package time, so rebuild and unzip fresh. |
| Signing into the CP console is rejected on the redirect | The Control Plane's URL is not a redirect URI of `CP_CONSOLE` on dp. Check `CP_CONSOLE_URL` and start with fresh databases. |

## Local development without packaging

`make run` starts this same quickstart from source (the Data Plane and the Control Plane) with the gate, admin-console and console-cp dev servers (ports 5190, 5192 and 5193), staged in `target/dev-quickstart/`. `make run_dp` and `make run_cp` start one side.
