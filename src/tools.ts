import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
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
} from './aem-client.js';
import { listUsers, listHumanUsers, listGroups } from './permission.js';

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
    content: [
      {
        type: 'text' as const,
        text: `Error: ${message}`,
      },
    ],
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
        const result = await checkConnection();
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_sanity_check',
    {
      description:
        'Run a full AEM instance sanity check. Tests connection and authentication, OSGi bundle health, /content page tree, DAM asset count, human user accounts, and groups — all in one call. Returns a consolidated pass/fail report.',
      inputSchema: {},
    },
    async () => {
      try {
        const [connection, bundles, pages, assets, allUsers, humanUsers, groups] = await Promise.allSettled([
          checkConnection(),
          listOsgiBundles(),
          listPages('/content'),
          listAssets('/content/dam'),
          listUsers(undefined, 1),     // total count only — limit 1 to keep it fast
          listHumanUsers(),
          listGroups(undefined, 200),
        ]);

        const get = (r: PromiseSettledResult<unknown>) =>
          r.status === 'fulfilled' ? { ok: true, data: r.value } : { ok: false, error: String((r as PromiseRejectedResult).reason) };

        const conn  = get(connection);
        const bund  = get(bundles);
        const pgs   = get(pages);
        const ast   = get(assets);
        const allUsr = get(allUsers);
        const humUsr = get(humanUsers);
        const grp   = get(groups);

        // Summarise bundle counts
        const bundleSummary = bund.ok
          ? (() => {
              const b = bund.data as { total?: number; s?: number[] };
              const [total, active, fragment, resolved] = b.s ?? [];
              const problems = (total ?? 0) - (active ?? 0) - (fragment ?? 0);
              return { total, active, fragment, resolved, problems, status: problems === 0 ? 'PASS' : 'FAIL' };
            })()
          : { status: 'FAIL', error: bund.error };

        // Summarise content pages (top-level keys that are cq:Page)
        const pagesSummary = pgs.ok
          ? (() => {
              const tree = pgs.data as Record<string, { 'jcr:primaryType'?: string }>;
              const sitePages = Object.entries(tree)
                .filter(([, v]) => v?.['jcr:primaryType'] === 'cq:Page')
                .map(([k]) => `/content/${k}`);
              return { count: sitePages.length, paths: sitePages, status: 'PASS' };
            })()
          : { status: 'FAIL', error: pgs.error };

        // Summarise assets
        const assetsSummary = ast.ok
          ? (() => {
              const a = ast.data as { total?: number };
              return { total: a.total ?? 0, status: 'PASS' };
            })()
          : { status: 'FAIL', error: ast.error };

        // Summarise users — counts + human account details
        const usersSummary = (() => {
          const totalCount = allUsr.ok
            ? (allUsr.data as { returned?: number })?.returned ?? 0
            : null;
          if (!humUsr.ok) return { status: 'FAIL', error: humUsr.error };
          const h = humUsr.data as { returned?: number; users?: { principalName: string; disabled: boolean }[] };
          const humanCount = h.returned ?? 0;
          const disabled = (h.users ?? []).filter(x => x.disabled).map(x => x.principalName);
          return {
            total_users: totalCount,
            human_users: humanCount,
            system_users: totalCount !== null ? totalCount - humanCount : 'unknown',
            human_accounts: (h.users ?? []).map(x => ({ name: x.principalName, disabled: x.disabled })),
            disabled_accounts: disabled,
            status: 'PASS',
          };
        })();

        // Summarise groups
        const groupsSummary = grp.ok
          ? (() => {
              const g = grp.data as { returned?: number; groups?: { principalName: string }[] };
              return {
                total: g.returned ?? 0,
                groups: (g.groups ?? []).map(x => x.principalName),
                status: 'PASS',
              };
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
      description:
        'Get AEM page content and properties at the specified JCR path. Returns the full node tree.',
      inputSchema: {
        page_path: z
          .string()
          .describe('JCR path of the page, e.g. /content/mysite/en/home'),
      },
    },
    async ({ page_path }) => {
      try {
        const result = await getPage(page_path);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_list_pages',
    {
      description:
        'List direct child pages under an AEM path. Returns one level of children with their properties.',
      inputSchema: {
        parent_path: z
          .string()
          .describe('JCR path of the parent node, e.g. /content/mysite/en'),
      },
    },
    async ({ parent_path }) => {
      try {
        const result = await listPages(parent_path);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_create_page',
    {
      description:
        'Create a new AEM page under the specified parent path using a page template.',
      inputSchema: {
        parent_path: z
          .string()
          .describe('JCR path of the parent page, e.g. /content/mysite/en'),
        page_name: z
          .string()
          .describe('URL-safe name for the new page (used in the path), e.g. my-new-page'),
        template: z
          .string()
          .describe('Path to the page template, e.g. /conf/mysite/settings/wcm/templates/content-page'),
        title: z
          .string()
          .describe('Human-readable title for the page'),
      },
    },
    async ({ parent_path, page_name, template, title }) => {
      try {
        const result = await createPage(parent_path, page_name, template, title);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_update_page',
    {
      description:
        'Update properties of an existing AEM page (e.g. title, description, tags). Targets jcr:content node.',
      inputSchema: {
        page_path: z
          .string()
          .describe('JCR path of the page, e.g. /content/mysite/en/home'),
        properties: z
          .record(z.string(), z.string())
          .describe(
            'Key/value map of JCR properties to update, e.g. {"jcr:title": "New Title", "jcr:description": "..."}'
          ),
      },
    },
    async ({ page_path, properties }) => {
      try {
        const result = await updatePageProperties(page_path, properties);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_delete_page',
    {
      description:
        'Delete an AEM page at the specified path. Use force=true to delete pages with child pages.',
      inputSchema: {
        page_path: z
          .string()
          .describe('JCR path of the page to delete, e.g. /content/mysite/en/old-page'),
        force: z
          .boolean()
          .optional()
          .describe('If true, delete the page even if it has children. Defaults to false.'),
      },
    },
    async ({ page_path, force }) => {
      try {
        const result = await deletePage(page_path, force ?? false);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_replicate_page',
    {
      description:
        'Activate or deactivate (publish/unpublish) an AEM page to the publish instance.',
      inputSchema: {
        page_path: z
          .string()
          .describe('JCR path of the page to replicate, e.g. /content/mysite/en/home'),
        action: z
          .enum(['Activate', 'Deactivate'])
          .optional()
          .describe('Replication action: Activate (publish) or Deactivate (unpublish). Defaults to Activate.'),
      },
    },
    async ({ page_path, action }) => {
      try {
        const result = await replicatePage(page_path, action ?? 'Activate');
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── Search ────────────────────────────────────────────────────────────────

  server.registerTool(
    'aem_search',
    {
      description:
        'Search AEM content using the QueryBuilder API. Supports full-text search, path filtering, and type filtering.',
      inputSchema: {
        fulltext: z
          .string()
          .optional()
          .describe('Full-text search term to find in content'),
        path: z
          .string()
          .optional()
          .describe('Restrict search to this JCR path, e.g. /content/mysite'),
        type: z
          .string()
          .optional()
          .describe('JCR node type filter, e.g. cq:Page, dam:Asset, nt:unstructured'),
        limit: z
          .number()
          .optional()
          .describe('Maximum number of results to return (default 20)'),
        offset: z
          .number()
          .optional()
          .describe('Number of results to skip for pagination (default 0)'),
        orderby: z
          .string()
          .optional()
          .describe('Property to sort results by, e.g. @jcr:created'),
      },
    },
    async ({ fulltext, path, type, limit, offset, orderby }) => {
      try {
        const result = await searchContent({ fulltext, path, type, limit, offset, orderby });
        return textResult(result);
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
        asset_path: z
          .string()
          .describe('JCR path of the asset, e.g. /content/dam/mysite/images/photo.jpg'),
      },
    },
    async ({ asset_path }) => {
      try {
        const result = await getAsset(asset_path);
        return textResult(result);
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
        folder_path: z
          .string()
          .describe('JCR path of the DAM folder, e.g. /content/dam/mysite/images'),
      },
    },
    async ({ folder_path }) => {
      try {
        const result = await listAssets(folder_path);
        return textResult(result);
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
        asset_path: z
          .string()
          .describe('JCR path of the asset, e.g. /content/dam/mysite/images/photo.jpg'),
      },
    },
    async ({ asset_path }) => {
      try {
        const result = await getAssetRenditions(asset_path);
        return textResult(result);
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
        fragment_path: z
          .string()
          .describe('JCR path of the content fragment, e.g. /content/dam/mysite/fragments/article-1'),
      },
    },
    async ({ fragment_path }) => {
      try {
        const result = await getContentFragment(fragment_path);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_list_content_fragments',
    {
      description:
        'List Content Fragments in a DAM folder, optionally filtered by Content Fragment Model.',
      inputSchema: {
        folder_path: z
          .string()
          .describe('JCR path of the DAM folder to search in, e.g. /content/dam/mysite/fragments'),
        model_path: z
          .string()
          .optional()
          .describe(
            'Optional path to the Content Fragment Model to filter by, e.g. /conf/mysite/settings/dam/cfm/models/article'
          ),
      },
    },
    async ({ folder_path, model_path }) => {
      try {
        const result = await listContentFragments(folder_path, model_path);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_create_content_fragment',
    {
      description:
        'Create a new Content Fragment in AEM DAM using a specified Content Fragment Model.',
      inputSchema: {
        parent_path: z
          .string()
          .describe('JCR path of the parent DAM folder, e.g. /content/dam/mysite/fragments'),
        name: z
          .string()
          .describe('URL-safe name for the new fragment, e.g. my-article'),
        model_path: z
          .string()
          .describe('Path to the Content Fragment Model, e.g. /conf/mysite/settings/dam/cfm/models/article'),
        title: z
          .string()
          .describe('Title of the content fragment'),
        description: z
          .string()
          .optional()
          .describe('Optional description of the content fragment'),
      },
    },
    async ({ parent_path, name, model_path, title, description }) => {
      try {
        const result = await createContentFragment(parent_path, name, model_path, title, description);
        return textResult(result);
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
        fragment_path: z
          .string()
          .describe('JCR path of the content fragment, e.g. /content/dam/mysite/fragments/article-1'),
        properties: z
          .record(z.string(), z.union([z.string(), z.array(z.string())]))
          .describe(
            'Key/value map of fragment properties to update. Values can be strings or arrays of strings for multi-value fields.'
          ),
      },
    },
    async ({ fragment_path, properties }) => {
      try {
        const result = await updateContentFragment(fragment_path, properties);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_check_new_users',
    {
      description:
        'Compare the current AEM user list against a stored baseline and return any newly created or removed users. On first call it sets the baseline. Call this tool on a schedule to get notified of new user accounts.',
      inputSchema: {},
    },
    async () => {
      try {
        const result = await checkNewUsers();
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

}
