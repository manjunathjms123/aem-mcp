# AEM MCP Server

A [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server that connects Claude AI to Adobe Experience Manager (AEM), enabling natural language content operations, diagnostics, and administration.

## Features

**Diagnostics & Health**
- One-call full sanity check: connection, OSGi bundles, pages, assets, users, and groups
- Connection health check: auth, CSRF token, content and DAM read access

**Pages**
- Get page content and properties
- List child pages under any JCR path
- Create pages from templates
- Update page properties (title, description, tags, etc.)
- Delete pages (with optional force for pages with children)
- Activate / deactivate (publish / unpublish) pages

**Search**
- Full-text search using AEM QueryBuilder API
- Filter by path, JCR node type, and custom properties
- Pagination support

**Assets (DAM)**
- Get asset metadata and properties
- List assets in a DAM folder
- Get available asset renditions

**Content Fragments**
- Get and list content fragments
- Filter by Content Fragment Model
- Create content fragments from models
- Update content fragment fields (single and multi-value)

**Users & Groups**
- List all AEM users (human + system) via the Granite Security API
- List human-only user accounts (excludes `rep:SystemUser` service accounts)
- Get a specific user's profile, group memberships, and account status
- List AEM groups
- Get group membership details (members + parent groups)
- Detect newly created or removed user accounts (baseline diff)

**OSGi / Felix Console**
- List all OSGi bundles with optional state filter (Active, Fragment, Resolved, etc.)
- Get detailed information for a specific bundle by ID or symbolic name
- List all OSGi configurations
- Get a specific OSGi configuration by PID

## Prerequisites

- Node.js 18 or later
- AEM Author instance (local or AEM as a Cloud Service)

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env` with your AEM connection details:

**Local / Dev instance (basic auth):**
```env
AEM_BASE_URL=http://localhost:4502
AEM_AUTH_TYPE=basic
AEM_USERNAME=admin
AEM_PASSWORD=admin
```

**AEM as a Cloud Service (token auth):**
```env
AEM_BASE_URL=https://author-pXXXXX-eYYYYYY.adobeaemcloud.com
AEM_AUTH_TYPE=token
AEM_ACCESS_TOKEN=<your-ims-access-token>
```

For automatic token refresh on AEM Cloud Service, also add:
```env
AEM_CLIENT_ID=<from Adobe Developer Console>
AEM_CLIENT_SECRET=<from Adobe Developer Console>
AEM_SCOPES=<exact scopes string from Developer Console>
```

To obtain credentials:
1. Go to [Adobe Developer Console](https://developer.adobe.com/console)
2. Create a project and add the **AEM as a Cloud Service** API
3. Create an **OAuth Server-to-Server** credential
4. Copy `AEM_CLIENT_ID`, `AEM_CLIENT_SECRET`, and `AEM_SCOPES` from the credential details
5. Run `npm run get-token` to fetch a token and write it to `AEM_ACCESS_TOKEN`

> Adobe has deprecated JWT (Service Account) credentials. This server uses OAuth Server-to-Server only.

### 3. Build

```bash
npm run build
```

### 4. Register with Claude Desktop

Add the server to your Claude Desktop configuration file:

**macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`  
**Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "aem": {
      "command": "node",
      "args": ["/absolute/path/to/aem-mcp/dist/index.js"]
    }
  }
}
```

Restart Claude Desktop after saving the configuration.

## Available Tools

### Diagnostics
| Tool | Description |
|------|-------------|
| `aem_sanity_check` | Full instance health check — connection, OSGi bundles, pages, assets, users (total/human/system counts), and groups in one call |
| `aem_check_connection` | Tests auth, CSRF token, current user identity, and read access to `/content` and `/content/dam` |

### Pages
| Tool | Description |
|------|-------------|
| `aem_get_page` | Get page content and properties by JCR path |
| `aem_list_pages` | List direct child pages under a parent path |
| `aem_create_page` | Create a new page from a template |
| `aem_update_page` | Update page JCR properties |
| `aem_delete_page` | Delete a page (optional `force` for pages with children) |
| `aem_replicate_page` | Publish or unpublish a page |

### Search
| Tool | Description |
|------|-------------|
| `aem_search` | Full-text and filtered content search via QueryBuilder |

### Assets (DAM)
| Tool | Description |
|------|-------------|
| `aem_get_asset` | Get DAM asset metadata |
| `aem_list_assets` | List assets in a DAM folder |
| `aem_get_asset_renditions` | List renditions available for an asset |

### Content Fragments
| Tool | Description |
|------|-------------|
| `aem_get_content_fragment` | Get a content fragment by path |
| `aem_list_content_fragments` | List content fragments in a folder (optionally filter by model) |
| `aem_create_content_fragment` | Create a new content fragment from a model |
| `aem_update_content_fragment` | Update content fragment field values |

### Users & Groups
| Tool | Description |
|------|-------------|
| `aem_list_users` | List all AEM users (human + system); supports search and pagination |
| `aem_list_human_users` | List only human user accounts, excluding system/service users (`rep:SystemUser`) |
| `aem_get_user` | Get a specific user: path, creation info, disabled status, profile, and group memberships |
| `aem_list_groups` | List AEM groups; supports search and pagination |
| `aem_get_group` | Get a specific group: member count, resolved members, and parent groups |
| `aem_check_new_users` | Diff current users against a stored baseline — returns newly created and removed accounts |

### OSGi / Felix Console
| Tool | Description |
|------|-------------|
| `aem_list_osgi_bundles` | List all OSGi bundles; optional `state` filter (Active, Fragment, Resolved, Installed, …) |
| `aem_get_osgi_bundle` | Get bundle details by numeric ID or symbolic name substring |
| `aem_list_osgi_configs` | List all OSGi configurations from Felix configMgr |
| `aem_get_osgi_config` | Get the full configuration properties of a service by PID |

## Example Prompts

Once connected, you can ask Claude things like:

**Health & Diagnostics**
- *"Run a sanity check on the AEM instance"*
- *"Are there any OSGi bundles that aren't active?"*
- *"List all OSGi bundles related to 'wcm'"*
- *"Show me the configuration for org.apache.sling.engine.impl.SlingMainServlet"*

**Pages & Content**
- *"Show me all pages under /content/mysite/en"*
- *"Create a page called 'About Us' at /content/mysite/en using the content-page template"*
- *"Search for pages mentioning 'sustainability' under /content/mysite"*
- *"Publish the page at /content/mysite/en/home"*
- *"Get the content fragment at /content/dam/mysite/fragments/article-1"*

**Assets**
- *"List all assets in /content/dam/mysite/images"*
- *"What renditions are available for /content/dam/wknd/en/site/wknd-logo-dk.png?"*

**Users & Groups**
- *"List all AEM users"*
- *"List human users only"*
- *"Get details for the replication-receiver user"*
- *"Show me the details for the administrators group"*
- *"Who is in the content-authors group?"*
- *"Check if any new users have been created since last time"*

## Sanity Check

The `aem_sanity_check` tool runs 6 checks in parallel and returns a consolidated pass/fail report:

| Check | What it verifies |
|-------|-----------------|
| `connection` | Auth user, CSRF token, /content access, /dam access |
| `osgi_bundles` | Total / active / fragment / problem bundle count |
| `content_pages` | Top-level `cq:Page` sites under /content |
| `dam_assets` | Total asset count in /content/dam |
| `users` | Total users, human users, system users, disabled accounts |
| `groups` | Total group count and all group names |

Use `aem_get_group` to drill into individual group membership after the sanity check.

## Human vs System Users

AEM contains two types of users:

| Type | JCR primaryType | Description |
|------|----------------|-------------|
| Human users | `rep:User` | Real accounts: admin, authors, anonymous, custom users |
| System/service users | `rep:SystemUser` | Internal AEM service accounts (workflow, replication, DAM, etc.) |

- `aem_list_users` — returns both types (170+ accounts on a typical install)
- `aem_list_human_users` — returns only `rep:User` accounts (typically 3–10)

## New-User Notifications

The `aem_check_new_users` tool maintains a baseline file (`.aem-user-baseline.json`) in the project root. On first call it creates the baseline; subsequent calls return any accounts added or removed since then.

To get automatic notifications, schedule this tool to run on an interval in Claude Desktop — it will push a desktop notification whenever a new user account is detected.

## Development

Run TypeScript compiler in watch mode:

```bash
npm run dev
```

## Project Structure

```
aem-mcp/
├── src/
│   ├── index.ts            # MCP server entry point (stdio transport)
│   ├── aem-client.ts       # AEM REST API client, auth, and all API functions
│   ├── tools.ts            # MCP tool definitions: pages, assets, CFs, OSGi, sanity check
│   ├── directory.ts        # QueryBuilder logic for users and groups
│   └── directory-tools.ts  # MCP tool definitions: users and groups
├── .env.example            # Environment variable template
├── package.json
└── tsconfig.json
```

## Authentication Notes

| Auth Type | When to use | How it works |
|-----------|-------------|--------------|
| `basic` | Local AEM, dev instances | Username + password sent as Base64 header |
| `token` | AEM as a Cloud Service | IMS Bearer token; auto-refreshed via OAuth Server-to-Server if credentials are set |

CSRF tokens are automatically fetched and included on all mutating requests (POST, PUT, DELETE).
