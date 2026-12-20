import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { listOsgiBundles, getOsgiBundle, listOsgiConfigs, getOsgiConfig } from './aem-client.js';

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

export function registerOsgiTools(server: McpServer): void {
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
