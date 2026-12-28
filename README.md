# Datum Inc. Website

This is the official website for Datum Inc., built with Astro.

## Table of Contents

- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Commands](#commands)
- [Development Environment](#development-environment)
  - [Development with Docker](#development-with-docker)
  - [Development with Local Kubernetes](#development-with-local-kubernetes)
- [Content Authoring](#content-authoring)
  - [Handbook](#handbook)
  - [Images](#images)
  - [Content Management with Front Matter CMS](#content-management-with-front-matter-cms)
  - [Strapi-backed content](#strapi-backed-content)
- [API Documentation](#api-documentation)
  - [Generating API Documentation](#generating-api-documentation)
  - [Configuration](#configuration)
  - [Automated Version Updates](#automated-version-updates)
- [Code Quality & Testing](#code-quality--testing)
  - [Code Quality Tools](#code-quality-tools)
  - [Markdown Linting](#markdown-linting)
  - [VS Code Setup](#vs-code-setup)
  - [End-to-End Testing](#end-to-end-testing)
  - [Ignore Files](#ignore-files)
- [Production Deployment](#production-deployment)
  - [Production with Docker](#production-with-docker)
  - [Docker Configuration Details](#docker-configuration-details)
  - [Network Configuration](#network-configuration)
  - [Troubleshooting](#troubleshooting)
- [Third-party Integrations](#third-party-integrations)
- [Contributing](#contributing)
- [Resources](#resources)

---

## Getting Started

### Prerequisites

- Node.js 24.15+ (matches the version pinned in [`Dockerfile`](./Dockerfile))
- pnpm 12.23.0, the version `packageManager` pins in [`package.json`](./package.json). Node 26 ships without corepack, so install it with `npm install -g pnpm@12.23.0`.

### Installation

1. Install dependencies:

```bash
pnpm install
```

2. Set up environment variables:

```bash
cp .env.example .env
# Edit .env with your configuration
```

3. Start the development server:

```bash
pnpm run dev
```

For detailed information about the project structure, see [PROJECT_STRUCTURE.md](./docs/PROJECT_STRUCTURE.md).

### Commands

All commands are run from the root of the project, from a terminal:

| Command                      | Action                                                                            |
| :--------------------------- | :-------------------------------------------------------------------------------- |
| `pnpm install`               | Installs dependencies                                                             |
| `pnpm run dev`               | Starts local dev server at `localhost:4321`                                       |
| `pnpm run build`             | Build your production site to `./dist/`                                           |
| `pnpm run build:cache`       | Warm up the Strapi cache (see `docs/STRAPI_CACHE_API.md`)                         |
| `pnpm run preview`           | Preview your build locally, before deploying                                      |
| `pnpm run start`             | Run the production Node server entry (`./server.mjs`)                             |
| `pnpm run start:dev`         | Run the Node server entry with `.env` loaded, without rebuilding                  |
| `pnpm run start:original`    | Run the raw Astro-generated server entry (`./dist/server/entry.mjs`)              |
| `pnpm run astro ...`         | Run CLI commands like `astro add`, `astro check`                                  |
| `pnpm run astro -- --help`   | Get help using the Astro CLI                                                      |
| `pnpm run lint`              | Check for linting and formatting issues                                           |
| `pnpm run lint:fix`          | Automatically fix linting and formatting issues                                   |
| `pnpm run lint:md`           | Check for markdown linting issues                                                 |
| `pnpm run lint:md:fix`       | Automatically fix markdown linting issues                                         |
| `pnpm run format`            | Format all files using Prettier                                                   |
| `pnpm run format:check`      | Check if files are formatted correctly                                            |
| `pnpm run typecheck`         | Astro typescript check                                                            |
| `pnpm run precommit`         | Typecheck, ESLint, and markdown lint (Husky formats/lints staged files on commit) |
| `pnpm run test:e2e`          | Run Playwright E2E tests in headless mode                                         |
| `pnpm run test:e2e:ui`       | Run Playwright E2E tests in interactive UI mode                                   |
| `pnpm run test:e2e:debug`    | Run Playwright E2E tests in debug mode                                            |
| `pnpm run test:e2e:feedback` | Run the feedback-service E2E tests against a mock service                         |
| `pnpm run test:e2e:report`   | Show the last Playwright HTML report                                              |

---

## Development Environment

### Development with Docker

#### Docker Prerequisites

- Docker
- Docker Compose

#### Setup

1. Set up environment variables:

   ```bash
   cp .env.example .env
   ```

   Edit `.env` with your configuration.

2. Start the development environment:

   ```bash
   docker compose up dev
   ```

   This will:
   - Build the development image using Node.js 24.15 Alpine (see [`Dockerfile`](./Dockerfile))
   - Mount your local codebase for hot-reloading
   - Make the app available at http://localhost:4321

3. Development Features:
   - Hot-reloading enabled
   - Source code mounted from host
   - Node modules cached in Docker volume
   - Full access to development tools
   - Network access from other devices via host IP

### Development with Local Kubernetes

1. Install [Minikube](https://minikube.sigs.k8s.io/docs/) and start minikube:

```bash
minikube start
```

2. Create a `secret.yaml` with the data keys required by the deployment.
   See [`.env.example`](./.env.example) for the full list of environment
   variables the app expects (Strapi, GitHub App credentials, etc.).
   Minimum baseline shown below — extend with whatever your local
   deployment needs:

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: datum-net
  namespace: datum-net
type: Opaque
data:
  APP_ID:
  APP_INSTALLATION_ID:
  APP_PRIVATE_KEY:
  # Add additional keys from .env.example as needed
```

3. Then apply with command:

Create namespace:

```bash
kubectl create namespace datum-net
```

Apply secret:

```bash
kubectl apply -f secret.yaml -n datum-net
```

Apply the kustomize config file:

```bash
kubectl apply -k config/base
```

---

## Content Authoring

### Handbook

Main file: `src/content/handbook/index.md`

### Images

Import component:

```astro
import Figure from '@components/Figure.astro';
```

Example in real use: `src/content/blog/from-cage-nuts-to-kubernetes.mdx`

#### Caption + Alignment

```astro
<Figure title="Caption text" align="left/center/right"> ![Alt text](./path/to/image.jpg) </Figure>
```

#### Alignment Options

**Align left:**

```markdown
![Routing security dashboard UI](/src/content/blog/assets/images/from-cage-3.png#left)
```

**Align center:**

```markdown
![Routing security dashboard UI](/src/content/blog/assets/images/from-cage-3.png#center)
```

**Align right:**

```markdown
![Routing security dashboard UI](/src/content/blog/assets/images/from-cage-3.png#right)
```

### Content Management with Front Matter CMS

This project uses [Front Matter CMS](https://frontmatter.codes/) - a powerful headless CMS that runs directly in VS Code, providing a GUI for managing your Astro content collections.

#### Installation & Setup

1. Open VS Code
2. Go to Extensions (⌘+Shift+X on Mac, Ctrl+Shift+X on Windows/Linux)
3. Search for "Front Matter CMS"
4. Click "Install" on the extension by Elio Struyf

**Note**: If the repo includes a `.frontmatter/` configuration, you can use it and skip manual Front Matter project initialization.

#### Available Content Types

| Content Type | Description           | Location                  |
| ------------ | --------------------- | ------------------------- |
| `docs`       | Documentation pages   | `src/content/docs/`       |
| `blog`       | Blog posts            | `src/content/blog/`       |
| `authors`    | Author profiles       | `src/content/authors/`    |
| `handbook`   | Company handbook      | `src/content/handbook/`   |
| `changelog`  | Version changelogs    | `src/content/changelog/`  |
| `features`   | Product features      | `src/content/features/`   |
| `faq`        | FAQ entries           | `src/content/faq/`        |
| `categories` | Blog categories       | `src/content/categories/` |
| `pages`      | Marketing pages       | `src/content/pages/`      |
| `about`      | About pages           | `src/content/about/`      |
| `legal`      | Legal documents       | `src/content/legal/`      |
| `careers`    | Open roles / careers  | `src/content/careers/`    |
| `events`     | Events                | `src/content/events/`     |
| `pricing`    | Pricing copy          | `src/content/pricing/`    |
| `download`   | Download landing copy | `src/content/download/`   |

#### Field Groups

The project uses reusable field groups for complex structures:

| Field Group     | Used In        | Purpose                                        |
| --------------- | -------------- | ---------------------------------------------- |
| `og`            | Meta fields    | Open Graph social sharing data                 |
| `hero`          | Docs, handbook | Hero section with tagline and image            |
| `social`        | Authors        | Social media links (Twitter, GitHub, LinkedIn) |
| `price`         | Pricing        | Price structure (badge, amount, note)          |
| `cta`           | Pricing, pages | Call-to-action buttons                         |
| `images`        | Pages, about   | Image galleries with alt text                  |
| `readTheDocs`   | Features       | Documentation links                            |
| `changelogTags` | Changelog      | Tag entries (fixed/new/changed)                |

#### Front Matter Troubleshooting

If the Front Matter panel is not showing:

1. Ensure you have a content file open
2. Check the file is in `src/content/` directory
3. Try reloading VS Code: `Developer: Reload Window`

### Strapi-backed content

Blog posts and authors are sourced from a Strapi v5 CMS and cached on the SSR server via [`@datum-cloud/strapi-revalidate`](https://www.npmjs.com/package/@datum-cloud/strapi-revalidate).
The package owns the GraphQL client, the tag-aware filesystem cache, and the
webhook handler; datum-specific transforms (article block stripping, top-3
cover preservation, reading-time calculation, author team sorting, card-category
normalization) live alongside the fetchers in [`src/libs/strapi/`](./src/libs/strapi/).

Roadmap content comes from GitHub, not Strapi: `/roadmap` reads the GitHub
Projects board ([`src/libs/githubBacklog.ts`](./src/libs/githubBacklog.ts)) and
`/releases` reads GitHub milestones ([`src/libs/githubRoadmap.ts`](./src/libs/githubRoadmap.ts)).

| Concern                       | Lives in                                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Shared client + cache         | [`src/libs/strapi/_runtime.ts`](./src/libs/strapi/_runtime.ts)                                             |
| Article / author fetchers     | [`src/libs/strapi/`](./src/libs/strapi/)                                                                   |
| Inbound webhook               | [`src/pages/api/webhooks/strapi-content.ts`](./src/pages/api/webhooks/strapi-content.ts)                   |
| Admin cache API + force-regen | [`src/pages/api/cache/`](./src/pages/api/cache/), [`docs/STRAPI_CACHE_API.md`](./docs/STRAPI_CACHE_API.md) |

Relevant environment variables (full set in [`.env.example`](./.env.example)):

| Variable                | Purpose                                                                  |
| ----------------------- | ------------------------------------------------------------------------ |
| `STRAPI_URL`            | Strapi base URL                                                          |
| `STRAPI_TOKEN`          | API token, sent as `Authorization: Bearer …`                             |
| `STRAPI_WEBHOOK_SECRET` | Shared secret for inbound webhooks **and** the cache admin API           |
| `STRAPI_CACHE_TTL`      | Primary cache TTL in seconds (default `2592000` = 30 days)               |
| `STRAPI_TIMEOUT`        | Per-request timeout in seconds (default `3`)                             |
| `STRAPI_DEBUG`          | `"true"` to log cache hit/miss and GraphQL retry decisions (default off) |

**Webhook header note:** the Strapi Cloud webhook must be configured to send
the secret as `Authorization: Bearer <secret>` (or `strapi-webhook-secret: <secret>`).
The package does not accept the legacy `X-Webhook-Secret` header that
`/api/cache/*` admin endpoints still use.

---

## API Documentation

> ⚠️ **Currently disabled.** The `pnpm run generate:api-docs` script is no longer present in `package.json` and the previously generated `src/content/docs/docs/api/reference.mdx` is not in the tree. The pipeline below describes the historical setup and is kept for reference until it is either restored or formally retired. File an issue if you need API reference docs regenerated.

The API reference documentation is auto-generated from the CRD (Custom Resource Definition) source code in the operator repositories.

### API Documentation Prerequisites

- Go (version 1.20+)
- Node.js (version 18+)
- curl, unzip (for downloading source archives)

### Generating API Documentation

To regenerate the API reference documentation:

```bash
pnpm run generate:api-docs
```

This single command:

1. Cleans any previous temporary files
2. Installs the crd-ref-docs tool (if needed)
3. Downloads the configured operator repositories
4. Extracts CRD definitions from Go source code
5. Generates MDX documentation using templates
6. Outputs to `src/content/docs/docs/api/reference.mdx`

Temporary files are automatically cleaned up at the start of each run.

### Configuration

API documentation generation is configured in:

- `.api-docs-config.yaml` - Source repository versions and settings
- `.crd-ref-docs.yaml` - CRD documentation tool configuration
- `templates/api-docs/` - MDX templates for documentation rendering

### Automated Version Updates

Renovate automatically:

1. Tracks operator releases
2. Detects new versions from GitHub releases
3. Creates a weekly PR (before 3am Monday) with:
   - Updated versions in `.api-docs-config.yaml`
   - All operators grouped in a single PR

A GitHub Actions workflow automatically regenerates the API documentation when Renovate opens a PR that modifies `.api-docs-config.yaml`, committing the updated docs to the same PR.

For manual updates, edit version numbers in `.api-docs-config.yaml` and run `pnpm run generate:api-docs`.

---

## Code Quality & Testing

### Code Quality Tools

This project uses ESLint with Prettier integration for code quality and formatting:

- **ESLint**: For code linting and enforcing code style rules
- **Prettier**: Integrated with ESLint for code formatting
- **TypeScript**: For type checking and enhanced IDE support
- **Markdownlint**: For markdown and MDX file linting

The configuration supports:

- TypeScript (`.ts`, `.tsx`)
- JavaScript (`.js`, `.jsx`)
- Astro (`.astro`)
- Markdown (`.md`)
- MDX (`.mdx`)
- JSON (`.json`)

### Markdown Linting

The project uses `markdownlint-cli` to ensure consistent markdown formatting across all content files. The linting is specifically configured for MDX files with React components in the `/src/content/` directory.

#### Markdownlint Configuration

The markdownlint configuration (`.markdownlint.json`) is optimized for MDX and React components:

- Disables line length limits (MD013)
- Allows inline HTML/JSX (MD033)
- Flexible heading structure (MD024, MD025, MD026)
- Supports component-based content (MD036, MD040)
- Allows dynamic content (MD042, MD047)
- Flexible list formatting (MD029, MD031, MD032)

#### Markdownlint Usage

To check markdown files:

```bash
pnpm run lint:md
```

To automatically fix markdown issues:

```bash
pnpm run lint:md:fix
```

The linter will only check files in the `/src/content/` directory, including:

- Blog posts
- Documentation
- Guides
- Changelog entries
- Static pages

### VS Code Setup

For the best development experience, install the following VS Code extensions:

1. [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint)
2. [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)
3. [Markdownlint](https://marketplace.visualstudio.com/items?itemName=DavidAnson.vscode-markdownlint)
4. [Front Matter CMS](https://marketplace.visualstudio.com/items?itemName=eliostruyf.vscode-front-matter) - For content management

The project includes VS Code settings (`.vscode/settings.json`) that enable:

- Live linting and error detection
- Format on save
- Automatic ESLint fixes on save
- Proper formatting for Astro, TypeScript, JavaScript, and Markdown files
- TypeScript SDK integration

### End-to-End Testing

This project uses Playwright for end-to-end testing, providing reliable testing across multiple browsers.

#### E2E Setup

1. Install dependencies:

```bash
pnpm install
```

2. Install Playwright browsers:

```bash
pnpm exec playwright install
```

#### Running Tests

| Command                      | Action                                                                             |
| :--------------------------- | :--------------------------------------------------------------------------------- |
| `pnpm run test:e2e`          | Run all tests in headless mode                                                     |
| `pnpm run test:e2e:ui`       | Run tests with UI mode (recommended for dev)                                       |
| `pnpm run test:e2e:debug`    | Run tests in debug mode                                                            |
| `pnpm run test:e2e:feedback` | Run the feedback-service tests (own server and mock service, `tests/e2e-feedback`) |
| `pnpm run test:e2e:report`   | Show the last test report                                                          |

#### Test Structure

Tests are located in the `tests/e2e` directory:

```
tests/
└── e2e/
    ├── home.spec.ts    # Homepage tests
    └── ...            # Other test files
```

#### Test Reports

- Test reports are generated in the `playwright-report` directory
- Screenshots and videos of failures are saved in `test-results`
- Reports are not committed to the repository (see `.gitignore`)

#### Writing Tests

Example test structure:

```typescript
import { test, expect } from '@playwright/test';

test.describe('Feature Name', () => {
  test('should do something specific', async ({ page }) => {
    await page.goto('/');
    // Test implementation
  });
});
```

#### CI/CD Integration

The tests are configured to run in CI environments:

- Retries failed tests in CI
- Generates HTML reports
- Takes screenshots on failures
- Supports parallel test execution

### Ignore Files

The project includes configuration files to ignore certain files and directories:

- `.prettierignore`: Specifies files and directories to be ignored by Prettier
- `.eslintignore`: Specifies files and directories to be ignored by ESLint

These files ignore:

- Build output (`dist/`, `.astro/`)
- Dependencies (`node_modules/`)
- Generated files (`*.generated.*`, `*.min.*`)
- Log files
- Environment files (except `.env.example`)
- Editor directories and files
- Package manager files
- Public assets

---

## Production Deployment

### Production with Docker

1. Build and run the production environment:

   ```bash
   docker compose up prod
   ```

   This will:
   - Build an optimized production image
   - Run the application in production mode
   - Enable automatic restarts unless stopped
   - Make the app available at http://localhost:4321

2. Manual production deployment:

   ```bash
   # Build the production image
   docker build -t datum-website --target production .

   # Run the production container
   docker run -p 4321:4321 \
     -e NODE_ENV=production \
     -e SITE_URL=your-site-url \
     datum-website
   ```

### Docker Configuration Details

The setup uses a multi-stage Dockerfile:

1. Base stage (`node:24.15.0-alpine3.22`)
   - Minimal Alpine Linux with Node.js 24.15
   - Common workspace setup

2. Development stage
   - Full development dependencies
   - Source code mounting
   - Hot-reload enabled
   - Development-specific configurations

3. Production stage
   - Multi-stage build for optimization
   - Only production dependencies
   - Pre-built assets
   - Minimal final image size

### Network Configuration

- Host: `0.0.0.0` (allows external access)
- Port: 4321 (configurable via environment)
- Docker network: `datum-network` (bridge mode)
- Volume mounts (development):
  - `.:/src`: Source code
  - `/app/node_modules`: Dependencies

### Troubleshooting

1. If the development server isn't accessible:

   ```bash
   # Rebuild the development image
   docker compose up dev --build
   ```

2. To view logs:

   ```bash
   # Development logs
   docker compose logs dev

   # Production logs
   docker compose logs prod
   ```

3. To clean up:

   ```bash
   # Stop and remove containers
   docker compose down

   # Remove volumes too
   docker compose down -v
   ```

---

## Third-party Integrations

All browser-side third-party scripts are loaded from
[`src/components/LayoutEmbedScripts.astro`](./src/components/LayoutEmbedScripts.astro).
Most are gated to production (`NODE_ENV=production`) so they do not run during
`pnpm run dev` or local preview without the flag set.

| Service   | Purpose                                     | Loader file                        | Production-only |
| --------- | ------------------------------------------- | ---------------------------------- | --------------- |
| Rybbit    | Privacy-friendly analytics + event tracking | `Layout.astro` (and other layouts) | Yes             |
| HelpScout | Live chat / customer support widget         | `LayoutEmbedScripts.astro`         | Yes             |
| Hyperping | Status badge on the site footer             | `LayoutEmbedScripts.astro`         | No              |
| MaxMind   | Device fingerprint for signup fraud signal  | `LayoutEmbedScripts.astro`         | Yes             |
| WebMCP    | Exposes site tools to AI agents via WebMCP  | `LayoutEmbedScripts.astro`         | No              |

### HelpScout Beacon

- Beacon ID is configured in `LayoutEmbedScripts.astro`.
- Any `<a>` (or other element) with `class="open-beacon"` will open the
  Beacon widget when clicked.

### Testing third-party widgets locally

Production-gated widgets do not load on `pnpm run dev`. Two ways to verify:

```bash
# Full prod simulation (build then preview)
pnpm run build
NODE_ENV=production pnpm run preview
```

or temporarily flip the `if (!isProduction) return;` guard in
`LayoutEmbedScripts.astro` for the widget you are testing (remember to revert
before committing).

---

## Contributing

We welcome contributions! Please see our [Contributing Guide](./docs/CONTRIBUTING.md) for details on our code of conduct, development setup, and the process for submitting pull requests.

---

## Resources

- [Front Matter CMS Documentation](https://frontmatter.codes/docs)
- [Astro Content Collections](https://docs.astro.build/en/guides/content-collections/)
- [Zod Schema Validation](https://zod.dev/)
- [Project Content Structure](./docs/CONTENT_STRUCTURE.md)
- [Strapi cache API](./docs/STRAPI_CACHE_API.md)
