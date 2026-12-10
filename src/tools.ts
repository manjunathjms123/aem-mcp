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
  listOsgiBundles,
  getOsgiBundle,
  listOsgiConfigs,
  getOsgiConfig,
  listUsers,
  getUser,
  listGroups,
  getGroup,
  checkNewUsers,
} from './aem-client.js';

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

  // ─── Users & Groups ─────────────────────────────────────────────────────────

  server.registerTool(
    'aem_list_users',
    {
      description:
        'List AEM users via the Granite Security API. Returns authorizable ID, home path, and profile details.',
      inputSchema: {
        search: z
          .string()
          .optional()
          .describe('Optional search term to filter users by name or ID.'),
        limit: z
          .number()
          .optional()
          .describe('Maximum number of users to return (default 50).'),
        offset: z
          .number()
          .optional()
          .describe('Pagination offset (default 0).'),
        show_system_users: z
          .boolean()
          .optional()
          .describe('Include AEM system/service users. Defaults to false.'),
      },
    },
    async ({ search, limit, offset, show_system_users }) => {
      try {
        const result = await listUsers({ search, limit, offset, showSystemUsers: show_system_users });
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_get_user',
    {
      description: 'Get details of a specific AEM user by their authorizable ID (username).',
      inputSchema: {
        user_id: z
          .string()
          .describe('The authorizable ID (username) of the user, e.g. "admin" or "john.doe".'),
      },
    },
    async ({ user_id }) => {
      try {
        const result = await getUser(user_id);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_list_groups',
    {
      description:
        'List AEM groups via the Granite Security API. Returns group ID, home path, and member count.',
      inputSchema: {
        search: z
          .string()
          .optional()
          .describe('Optional search term to filter groups by name or ID.'),
        limit: z
          .number()
          .optional()
          .describe('Maximum number of groups to return (default 50).'),
        offset: z
          .number()
          .optional()
          .describe('Pagination offset (default 0).'),
      },
    },
    async ({ search, limit, offset }) => {
      try {
        const result = await listGroups({ search, limit, offset });
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  server.registerTool(
    'aem_get_group',
    {
      description: 'Get details of a specific AEM group by its authorizable ID.',
      inputSchema: {
        group_id: z
          .string()
          .describe('The authorizable ID of the group, e.g. "administrators" or "content-authors".'),
      },
    },
    async ({ group_id }) => {
      try {
        const result = await getGroup(group_id);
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

  // ─── OSGi Bundles ───────────────────────────────────────────────────────────

  server.registerTool(
    'aem_list_osgi_bundles',
    {
      description:
        'List all OSGi bundles from the AEM Felix console. Optionally filter by state: Active, Fragment, Resolved, Installed, Starting, Stopping.',
      inputSchema: {
        state: z
          .string()
          .optional()
          .describe(
            'Optional state filter. One of: Active, Fragment, Resolved, Installed, Starting, Stopping. Omit to return all bundles.'
          ),
      },
    },
    async ({ state }) => {
      try {
        const result = await listOsgiBundles(state);
        return textResult(result);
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
        identifier: z
          .string()
          .describe(
            'Bundle numeric ID (e.g. "42") or symbolic name / name substring (e.g. "com.day.cq.wcm.core" or "wcm.core").'
          ),
      },
    },
    async ({ identifier }) => {
      try {
        const result = await getOsgiBundle(identifier);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );

  // ─── OSGi Configurations ────────────────────────────────────────────────────

  server.registerTool(
    'aem_list_osgi_configs',
    {
      description:
        'List all OSGi configurations from the AEM Felix ConfigurationManager. Returns PIDs, names, and whether each has an active configuration.',
      inputSchema: {},
    },
    async () => {
      try {
        const result = await listOsgiConfigs();
        return textResult(result);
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
        pid: z
          .string()
          .describe(
            'The OSGi configuration PID, e.g. "org.apache.sling.engine.impl.SlingMainServlet" or a factory PID like "org.apache.sling.commons.log.LogManager.factory.config~error".'
          ),
      },
    },
    async ({ pid }) => {
      try {
        const result = await getOsgiConfig(pid);
        return textResult(result);
      } catch (err) {
        return errorResult(String(err));
      }
    }
  );
}
