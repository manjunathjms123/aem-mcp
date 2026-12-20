import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  aemRequest,
  checkConnection,
  getPage,
  listPages,
  createPage,
  updatePageProperties,
  deletePage,
  searchContent,
  getAsset,
  listAssets,
  getAssetRenditions,
  getContentFragment,
  listContentFragments,
  createContentFragment,
  updateContentFragment,
  replicatePage,
  checkNewUsers,
  listOsgiBundles,
  getOsgiBundle,
  listOsgiConfigs,
  getOsgiConfig,
} from './aem-client.js';

// ─── Users and groups (Sling/JCR authorizables) ──────────────────────────────

type JcrNode = Record<string, unknown>;

const USERS_ROOT = '/home/users';
const GROUPS_ROOT = '/home/groups';
const MAX_PAGE = 200;

async function queryHits(params: Record<string, string | number>): Promise<JcrNode[]> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    query.set(key, String(value));
  }
  const result = await aemRequest<{ hits?: JcrNode[] }>(`/bin/querybuilder.json?${query.toString()}`);
  return result.hits ?? [];
}

function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? 50, 1), MAX_PAGE);
}

function nameFilter(filter: string | undefined): Record<string, string> {
  if (!filter) return {};
  return {
    property: 'rep:principalName',
    'property.operation': 'like',
    'property.value': `%${filter}%`,
  };
}

function summarizeAuthorizable(node: JcrNode) {
  return {
    principalName: node['rep:principalName'] ?? node['rep:authorizableId'] ?? null,
    authorizableId: node['rep:authorizableId'] ?? null,
    type: node['jcr:primaryType'] ?? null,
    path: node['jcr:path'] ?? null,
    uuid: node['jcr:uuid'] ?? null,
    created: node['jcr:created'] ?? null,
    createdBy: node['jcr:createdBy'] ?? null,
    disabled: Boolean(node['rep:disabled']),
  };
}

async function resolveByUuid(uuid: string) {
  const hits = await queryHits({
    path: '/home',
    property: 'jcr:uuid',
    'property.value': uuid,
    'p.limit': 1,
    'p.hits': 'selective',
    'p.properties': 'rep:principalName jcr:primaryType jcr:path',
  });
  const node = hits[0];
  if (!node) return { uuid, resolved: false };
  return {
    uuid,
    resolved: true,
    principalName: node['rep:principalName'] ?? null,
    type: node['jcr:primaryType'] ?? null,
    path: node['jcr:path'] ?? null,
  };
}

async function groupsContaining(uuid: string) {
  const hits = await queryHits({
    path: GROUPS_ROOT,
    type: 'rep:Group',
    property: 'rep:members',
    'property.value': uuid,
    'p.limit': 500,
    'p.hits': 'selective',
    'p.properties': 'rep:principalName jcr:path',
  });
  return hits.map((g) => ({
    principalName: g['rep:principalName'] ?? null,
    path: g['jcr:path'] ?? null,
  }));
}

async function listUsers(filter?: string, limit?: number, offset?: number) {
  const hits = await queryHits({
    path: USERS_ROOT,
    type: 'rep:User',
    ...nameFilter(filter),
    'p.limit': clampLimit(limit),
    'p.offset': offset ?? 0,
    'p.hits': 'full',
  });
  return { returned: hits.length, offset: offset ?? 0, users: hits.map(summarizeAuthorizable) };
}


async function getUser(userId: string) {
  const hits = await queryHits({
    path: USERS_ROOT,
    type: 'rep:User',
    property: 'rep:principalName',
    'property.value': userId,
    'p.limit': 1,
    'p.hits': 'full',
  });
  const node = hits[0];
  if (!node) throw new Error(`User not found: ${userId}`);
  const user = summarizeAuthorizable(node);
  const groups = await groupsContaining(String(node['jcr:uuid']));
  let profile: unknown = null;
  try { profile = await aemRequest(`${user.path}/profile.json`); } catch { profile = null; }
  return { ...user, memberOf: groups, profile };
}

async function listGroups(filter?: string, limit?: number, offset?: number) {
  const hits = await queryHits({
    path: GROUPS_ROOT,
    type: 'rep:Group',
    ...nameFilter(filter),
    'p.limit': clampLimit(limit),
    'p.offset': offset ?? 0,
    'p.hits': 'full',
  });
  return { returned: hits.length, offset: offset ?? 0, groups: hits.map(summarizeAuthorizable) };
}

async function getGroup(groupId: string) {
  const hits = await queryHits({
    path: GROUPS_ROOT,
    type: 'rep:Group',
    property: 'rep:principalName',
    'property.value': groupId,
    'p.limit': 1,
    'p.hits': 'full',
  });
  const node = hits[0];
  if (!node) throw new Error(`Group not found: ${groupId}`);
  const group = summarizeAuthorizable(node);
  const memberUuids = Array.isArray(node['rep:members']) ? (node['rep:members'] as string[]) : [];
  const members = await Promise.all(memberUuids.map(resolveByUuid));
  const memberOf = await groupsContaining(String(node['jcr:uuid']));
  return { ...group, memberCount: memberUuids.length, members, memberOf };
}

function textResult(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `Error: ${message}` }],
  };
}

export function registerTools(server: McpServer): void {
  // ─── Diagnostics ───────────────────────────────────────────────────────────

  server.registerTool(
    'aem_check_connection',
    {
      description:
        'Diagnose the AEM connection: tests authentication, identifies the current user and their group memberships, and checks read access to /content and /content/dam. Run this first if you are getting 403 errors.',
      inputSchema: {},
    },
    async () => {
      try {
        return textResult(await checkConnection());
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_sanity_check',
    {
      description:
        'Run a full AEM instance sanity check. Tests connection and authentication, OSGi bundle health, /content page tree, DAM asset count, user accounts, and groups — all in one call. Returns a consolidated pass/fail report.',
      inputSchema: {},
    },
    async () => {
      try {
        const [connection, bundles, pages, assets, allUsers, groups] = await Promise.allSettled([
          checkConnection(),
          listOsgiBundles(),
          listPages('/content'),
          listAssets('/content/dam'),
          listUsers(undefined, 200),
          listGroups(undefined, 200),
        ]);

        const get = (r: PromiseSettledResult<unknown>) =>
          r.status === 'fulfilled' ? { ok: true, data: r.value } : { ok: false, error: String((r as PromiseRejectedResult).reason) };

        const conn   = get(connection);
        const bund   = get(bundles);
        const pgs    = get(pages);
        const ast    = get(assets);
        const allUsr = get(allUsers);
        const grp    = get(groups);

        const bundleSummary = bund.ok
          ? (() => {
              const b = bund.data as { total?: number; s?: number[] };
              const [total, active, fragment, resolved] = b.s ?? [];
              const problems = (total ?? 0) - (active ?? 0) - (fragment ?? 0);
              return { total, active, fragment, resolved, problems, status: problems === 0 ? 'PASS' : 'FAIL' };
            })()
          : { status: 'FAIL', error: bund.error };

        const pagesSummary = pgs.ok
          ? (() => {
              const tree = pgs.data as Record<string, { 'jcr:primaryType'?: string }>;
              const sitePages = Object.entries(tree)
                .filter(([, v]) => v?.['jcr:primaryType'] === 'cq:Page')
                .map(([k]) => `/content/${k}`);
              return { count: sitePages.length, paths: sitePages, status: 'PASS' };
            })()
          : { status: 'FAIL', error: pgs.error };

        const assetsSummary = ast.ok
          ? (() => {
              const a = ast.data as { total?: number };
              return { total: a.total ?? 0, status: 'PASS' };
            })()
          : { status: 'FAIL', error: ast.error };

        const usersSummary = allUsr.ok
          ? (() => {
              const u = allUsr.data as { returned?: number; users?: { principalName: string; type: string; disabled: boolean }[] };
              return {
                total: u.returned ?? 0,
                accounts: (u.users ?? []).map(x => ({ name: x.principalName, type: x.type, disabled: x.disabled })),
                status: 'PASS',
              };
            })()
          : { status: 'FAIL', error: allUsr.error };

        const groupsSummary = grp.ok
          ? (() => {
              const g = grp.data as { returned?: number; groups?: { principalName: string }[] };
              return { total: g.returned ?? 0, groups: (g.groups ?? []).map(x => x.principalName), status: 'PASS' };
            })()
          : { status: 'FAIL', error: grp.error };

        const connSummary = conn.ok
          ? (() => {
              const c = conn.data as { currentUser?: { authorizableId: string }; contentAccess?: { ok: boolean }; damAccess?: { ok: boolean } };
              return {
                user: c.currentUser?.authorizableId,
                contentAccess: c.contentAccess?.ok,
                damAccess: c.damAccess?.ok,
                status: (c.contentAccess?.ok && c.damAccess?.ok) ? 'PASS' : 'FAIL',
              };
            })()
          : { status: 'FAIL', error: conn.error };

        const allPass = [connSummary, bundleSummary, pagesSummary, assetsSummary, usersSummary, groupsSummary]
          .every(s => s.status === 'PASS');

        return textResult({
          overall: allPass ? 'PASS ✅' : 'FAIL ❌',
          checks: {
            connection: connSummary,
            osgi_bundles: bundleSummary,
            content_pages: pagesSummary,
            dam_assets: assetsSummary,
            users: usersSummary,
            groups: groupsSummary,
          },
          tip: 'Use aem_get_group with a group name to drill into individual group membership details.',
        });
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── Pages ─────────────────────────────────────────────────────────────────

  server.registerTool(
    'aem_get_page',
    {
      description: 'Get AEM page content and properties at the specified JCR path. Returns the full node tree.',
      inputSchema: {
        page_path: z.string().describe('JCR path of the page, e.g. /content/mysite/en/home'),
      },
    },
    async ({ page_path }) => {
      try {
        return textResult(await getPage(page_path));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_list_pages',
    {
      description: 'List direct child pages under an AEM path. Returns one level of children with their properties.',
      inputSchema: {
        parent_path: z.string().describe('JCR path of the parent node, e.g. /content/mysite/en'),
      },
    },
    async ({ parent_path }) => {
      try {
        return textResult(await listPages(parent_path));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_create_page',
    {
      description: 'Create a new AEM page under the specified parent path using a page template.',
      inputSchema: {
        parent_path: z.string().describe('JCR path of the parent page, e.g. /content/mysite/en'),
        page_name: z.string().describe('URL-safe name for the new page (used in the path), e.g. my-new-page'),
        template: z.string().describe('Path to the page template, e.g. /conf/mysite/settings/wcm/templates/content-page'),
        title: z.string().describe('Human-readable title for the page'),
      },
    },
    async ({ parent_path, page_name, template, title }) => {
      try {
        return textResult(await createPage(parent_path, page_name, template, title));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_update_page',
    {
      description: 'Update properties of an existing AEM page (e.g. title, description, tags). Targets jcr:content node.',
      inputSchema: {
        page_path: z.string().describe('JCR path of the page, e.g. /content/mysite/en/home'),
        properties: z.record(z.string(), z.string()).describe(
          'Key/value map of JCR properties to update, e.g. {"jcr:title": "New Title", "jcr:description": "..."}'
        ),
      },
    },
    async ({ page_path, properties }) => {
      try {
        return textResult(await updatePageProperties(page_path, properties));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_delete_page',
    {
      description: 'Delete an AEM page at the specified path. Use force=true to delete pages with child pages.',
      inputSchema: {
        page_path: z.string().describe('JCR path of the page to delete, e.g. /content/mysite/en/old-page'),
        force: z.boolean().optional().describe('If true, delete the page even if it has children. Defaults to false.'),
      },
    },
    async ({ page_path, force }) => {
      try {
        return textResult(await deletePage(page_path, force ?? false));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_replicate_page',
    {
      description: 'Activate or deactivate (publish/unpublish) an AEM page to the publish instance.',
      inputSchema: {
        page_path: z.string().describe('JCR path of the page to replicate, e.g. /content/mysite/en/home'),
        action: z.enum(['Activate', 'Deactivate']).optional().describe(
          'Replication action: Activate (publish) or Deactivate (unpublish). Defaults to Activate.'
        ),
      },
    },
    async ({ page_path, action }) => {
      try {
        return textResult(await replicatePage(page_path, action ?? 'Activate'));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── Search ────────────────────────────────────────────────────────────────

  server.registerTool(
    'aem_search',
    {
      description: 'Search AEM content using the QueryBuilder API. Supports full-text search, path filtering, and type filtering.',
      inputSchema: {
        fulltext: z.string().optional().describe('Full-text search term to find in content'),
        path: z.string().optional().describe('Restrict search to this JCR path, e.g. /content/mysite'),
        type: z.string().optional().describe('JCR node type filter, e.g. cq:Page, dam:Asset, nt:unstructured'),
        limit: z.number().optional().describe('Maximum number of results to return (default 20)'),
        offset: z.number().optional().describe('Number of results to skip for pagination (default 0)'),
        orderby: z.string().optional().describe('Property to sort results by, e.g. @jcr:created'),
      },
    },
    async ({ fulltext, path, type, limit, offset, orderby }) => {
      try {
        return textResult(await searchContent({ fulltext, path, type, limit, offset, orderby }));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── Assets ────────────────────────────────────────────────────────────────

  server.registerTool(
    'aem_get_asset',
    {
      description: 'Get metadata and properties of a DAM asset at the specified path.',
      inputSchema: {
        asset_path: z.string().describe('JCR path of the asset, e.g. /content/dam/mysite/images/photo.jpg'),
      },
    },
    async ({ asset_path }) => {
      try {
        return textResult(await getAsset(asset_path));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_list_assets',
    {
      description: 'List all DAM assets inside a given folder path.',
      inputSchema: {
        folder_path: z.string().describe('JCR path of the DAM folder, e.g. /content/dam/mysite/images'),
      },
    },
    async ({ folder_path }) => {
      try {
        return textResult(await listAssets(folder_path));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_get_asset_renditions',
    {
      description: 'Get all available renditions (sizes/formats) for a DAM asset.',
      inputSchema: {
        asset_path: z.string().describe('JCR path of the asset, e.g. /content/dam/mysite/images/photo.jpg'),
      },
    },
    async ({ asset_path }) => {
      try {
        return textResult(await getAssetRenditions(asset_path));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── Content Fragments ─────────────────────────────────────────────────────

  server.registerTool(
    'aem_get_content_fragment',
    {
      description: 'Get the content and metadata of an AEM Content Fragment at the specified path.',
      inputSchema: {
        fragment_path: z.string().describe('JCR path of the content fragment, e.g. /content/dam/mysite/fragments/article-1'),
      },
    },
    async ({ fragment_path }) => {
      try {
        return textResult(await getContentFragment(fragment_path));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_list_content_fragments',
    {
      description: 'List Content Fragments in a DAM folder, optionally filtered by Content Fragment Model.',
      inputSchema: {
        folder_path: z.string().describe('JCR path of the DAM folder to search in, e.g. /content/dam/mysite/fragments'),
        model_path: z.string().optional().describe(
          'Optional path to the Content Fragment Model to filter by, e.g. /conf/mysite/settings/dam/cfm/models/article'
        ),
      },
    },
    async ({ folder_path, model_path }) => {
      try {
        return textResult(await listContentFragments(folder_path, model_path));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_create_content_fragment',
    {
      description: 'Create a new Content Fragment in AEM DAM using a specified Content Fragment Model.',
      inputSchema: {
        parent_path: z.string().describe('JCR path of the parent DAM folder, e.g. /content/dam/mysite/fragments'),
        name: z.string().describe('URL-safe name for the new fragment, e.g. my-article'),
        model_path: z.string().describe('Path to the Content Fragment Model, e.g. /conf/mysite/settings/dam/cfm/models/article'),
        title: z.string().describe('Title of the content fragment'),
        description: z.string().optional().describe('Optional description of the content fragment'),
      },
    },
    async ({ parent_path, name, model_path, title, description }) => {
      try {
        return textResult(await createContentFragment(parent_path, name, model_path, title, description));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_update_content_fragment',
    {
      description: 'Update the properties or field values of an existing AEM Content Fragment.',
      inputSchema: {
        fragment_path: z.string().describe('JCR path of the content fragment, e.g. /content/dam/mysite/fragments/article-1'),
        properties: z.record(z.string(), z.union([z.string(), z.array(z.string())])).describe(
          'Key/value map of fragment properties to update. Values can be strings or arrays of strings for multi-value fields.'
        ),
      },
    },
    async ({ fragment_path, properties }) => {
      try {
        return textResult(await updateContentFragment(fragment_path, properties));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── Users ─────────────────────────────────────────────────────────────────

  server.registerTool(
    'aem_list_users',
    {
      description:
        'List AEM users under /home/users. Optionally filter by a part of the user ID (case-insensitive). Returns principal name, path, and whether the user is disabled.',
      inputSchema: {
        filter: z.string().optional().describe('Text to match within the user ID, e.g. "john"'),
        limit: z.number().int().optional().describe('Maximum number of users to return (1-200, default 50)'),
        offset: z.number().int().min(0).optional().describe('Number of users to skip for pagination (default 0)'),
      },
    },
    async ({ filter, limit, offset }) => {
      try {
        return textResult(await listUsers(filter, limit, offset));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_get_user',
    {
      description:
        'Get details for one AEM user by user ID: path, creation info, disabled status, profile properties, and the groups the user is a direct member of. Passwords are never returned.',
      inputSchema: {
        user_id: z.string().describe('The user ID (principal name), e.g. "admin" or "jdoe"'),
      },
    },
    async ({ user_id }) => {
      try {
        return textResult(await getUser(user_id));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── Groups ────────────────────────────────────────────────────────────────

  server.registerTool(
    'aem_list_groups',
    {
      description: 'List AEM groups under /home/groups. Optionally filter by a part of the group ID (case-insensitive).',
      inputSchema: {
        filter: z.string().optional().describe('Text to match within the group ID, e.g. "author"'),
        limit: z.number().int().optional().describe('Maximum number of groups to return (1-200, default 50)'),
        offset: z.number().int().min(0).optional().describe('Number of groups to skip for pagination (default 0)'),
      },
    },
    async ({ filter, limit, offset }) => {
      try {
        return textResult(await listGroups(filter, limit, offset));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_get_group',
    {
      description:
        'Get details for one AEM group by group ID: path, member count, the resolved members (users and nested groups), and the groups this group belongs to. Membership is direct only, not inherited.',
      inputSchema: {
        group_id: z.string().describe('The group ID (principal name), e.g. "content-authors"'),
      },
    },
    async ({ group_id }) => {
      try {
        return textResult(await getGroup(group_id));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── New User Watch ────────────────────────────────────────────────────────

  server.registerTool(
    'aem_check_new_users',
    {
      description:
        'Compare the current AEM user list against a stored baseline and return any newly created or removed users. On first call it sets the baseline. Call this tool on a schedule to get notified of new user accounts.',
      inputSchema: {},
    },
    async () => {
      try {
        return textResult(await checkNewUsers());
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── OSGi Bundles ──────────────────────────────────────────────────────────

  server.registerTool(
    'aem_list_osgi_bundles',
    {
      description:
        'List all OSGi bundles from the AEM Felix console. Optionally filter by state: Active, Fragment, Resolved, Installed, Starting, Stopping.',
      inputSchema: {
        state: z.string().optional().describe(
          'Optional state filter. One of: Active, Fragment, Resolved, Installed, Starting, Stopping. Omit to return all bundles.'
        ),
      },
    },
    async ({ state }) => {
      try {
        return textResult(await listOsgiBundles(state));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_get_osgi_bundle',
    {
      description:
        'Get detailed information about a specific OSGi bundle by its numeric ID or symbolic name (partial match supported).',
      inputSchema: {
        identifier: z.string().describe(
          'Bundle numeric ID (e.g. "42") or symbolic name / name substring (e.g. "com.day.cq.wcm.core" or "wcm.core").'
        ),
      },
    },
    async ({ identifier }) => {
      try {
        return textResult(await getOsgiBundle(identifier));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── OSGi Configurations ───────────────────────────────────────────────────

  server.registerTool(
    'aem_list_osgi_configs',
    {
      description:
        'List all OSGi configurations from the AEM Felix ConfigurationManager. Returns PIDs, names, and whether each has an active configuration.',
      inputSchema: {},
    },
    async () => {
      try {
        return textResult(await listOsgiConfigs());
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_get_osgi_config',
    {
      description:
        'Get the full configuration properties of a specific OSGi service by its PID (Persistent Identity), e.g. "com.day.cq.wcm.core.impl.page.PageManagerFactoryImpl".',
      inputSchema: {
        pid: z.string().describe(
          'The OSGi configuration PID, e.g. "org.apache.sling.engine.impl.SlingMainServlet" or a factory PID like "org.apache.sling.commons.log.LogManager.factory.config~error".'
        ),
      },
    },
    async ({ pid }) => {
      try {
        return textResult(await getOsgiConfig(pid));
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );
}
