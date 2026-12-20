import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { listUsers, listHumanUsers, getUser, listGroups, getGroup } from './permission.js';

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

export function registerDirectoryTools(server: McpServer): void {
  // ─── Users ─────────────────────────────────────────────────────────────────

  server.registerTool(
    'aem_list_users',
    {
      description:
        'List AEM users under /home/users. Optionally filter by a part of the user ID (case-insensitive). Returns principal name, path, and whether the user is disabled.',
      inputSchema: {
        filter: z
          .string()
          .optional()
          .describe('Text to match within the user ID, e.g. "john"'),
        limit: z
          .number()
          .int()
          .optional()
          .describe('Maximum number of users to return (1-200, default 50)'),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Number of users to skip for pagination (default 0)'),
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
    'aem_list_human_users',
    {
      description:
        'List only human AEM user accounts, excluding all system/service users (rep:SystemUser). Optionally filter by a part of the user ID (case-insensitive).',
      inputSchema: {
        filter: z
          .string()
          .optional()
          .describe('Text to match within the user ID, e.g. "john"'),
        limit: z
          .number()
          .int()
          .optional()
          .describe('Maximum number of users to return (1-200, default 50)'),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Number of users to skip for pagination (default 0)'),
      },
    },
    async ({ filter, limit, offset }) => {
      try {
        return textResult(await listHumanUsers(filter, limit, offset));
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
        user_id: z
          .string()
          .describe('The user ID (principal name), e.g. "admin" or "jdoe"'),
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
      description:
        'List AEM groups under /home/groups. Optionally filter by a part of the group ID (case-insensitive).',
      inputSchema: {
        filter: z
          .string()
          .optional()
          .describe('Text to match within the group ID, e.g. "author"'),
        limit: z
          .number()
          .int()
          .optional()
          .describe('Maximum number of groups to return (1-200, default 50)'),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Number of groups to skip for pagination (default 0)'),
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
        group_id: z
          .string()
          .describe('The group ID (principal name), e.g. "content-authors"'),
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
}
