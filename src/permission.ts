import { aemRequest } from './aem-client.js';

// ─── Users and groups (Sling/JCR authorizables) ──────────────────────────────
//
// Users live under /home/users and groups under /home/groups. Lookups use the
// QueryBuilder API, which is available to any administrator-level account.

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

// Build the QueryBuilder property filters for an optional name filter.
// Matches the principal name containing the filter text, case-insensitively.
function nameFilter(filter: string | undefined): Record<string, string> {
  if (!filter) return {};
  return {
    property: 'rep:principalName',
    'property.operation': 'like',
    'property.value': `%${filter}%`,
  };
}

// Return only safe, relevant fields. rep:password is never returned.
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

// Resolve a principal UUID (as stored in rep:members) to a name and type.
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

// Groups that list this principal UUID directly in rep:members.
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

// ─── Users ───────────────────────────────────────────────────────────────────

export async function listUsers(filter?: string, limit?: number, offset?: number) {
  const hits = await queryHits({
    path: USERS_ROOT,
    type: 'rep:User',
    ...nameFilter(filter),
    'p.limit': clampLimit(limit),
    'p.offset': offset ?? 0,
    'p.hits': 'full',
  });
  return {
    returned: hits.length,
    offset: offset ?? 0,
    users: hits.map(summarizeAuthorizable),
  };
}

export async function listHumanUsers(filter?: string, limit?: number, offset?: number) {
  // Exact jcr:primaryType match excludes rep:SystemUser (a subtype of rep:User)
  const hits = await queryHits({
    path: USERS_ROOT,
    type: 'rep:User',
    property: 'jcr:primaryType',
    'property.value': 'rep:User',
    ...nameFilter(filter),
    'p.limit': clampLimit(limit),
    'p.offset': offset ?? 0,
    'p.hits': 'full',
  });
  return {
    returned: hits.length,
    offset: offset ?? 0,
    users: hits.map(summarizeAuthorizable),
  };
}

export async function getUser(userId: string) {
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

  // Profile is an optional child node (givenName, familyName, email, ...)
  let profile: unknown = null;
  try {
    profile = await aemRequest(`${user.path}/profile.json`);
  } catch {
    profile = null;
  }

  return { ...user, memberOf: groups, profile };
}

// ─── Groups ──────────────────────────────────────────────────────────────────

export async function listGroups(filter?: string, limit?: number, offset?: number) {
  const hits = await queryHits({
    path: GROUPS_ROOT,
    type: 'rep:Group',
    ...nameFilter(filter),
    'p.limit': clampLimit(limit),
    'p.offset': offset ?? 0,
    'p.hits': 'full',
  });
  return {
    returned: hits.length,
    offset: offset ?? 0,
    groups: hits.map(summarizeAuthorizable),
  };
}

export async function getGroup(groupId: string) {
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

  return {
    ...group,
    memberCount: memberUuids.length,
    members,
    memberOf,
  };
}
