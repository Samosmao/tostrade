import { UserRole } from '@prisma/client';

export type PermissionKey =
  | 'super_admin:access'
  | 'users:read'
  | 'users:create'
  | 'users:update'
  | 'users:manage_super_admin'
  | 'users:revoke_sessions'
  | 'users:reset_password'
  | 'api_keys:read'
  | 'api_keys:write'
  | 'api_keys:test'
  | 'api_keys:rotate'
  | 'providers:read'
  | 'providers:write'
  | 'providers:test'
  | 'ai_settings:read'
  | 'ai_settings:write'
  | 'system:read'
  | 'system:write'
  | 'security:read'
  | 'security:write'
  | 'audit_logs:read'
  | 'trading:workspace'
  | 'VIEW_SUPER_ADMIN_DASHBOARD'
  | 'VIEW_SYSTEM_MONITORING'
  | 'VIEW_USER_MANAGEMENT'
  | 'MANAGE_STANDARD_USERS'
  | 'MANAGE_ALL_USERS'
  | 'MANAGE_ROLES'
  | 'MANAGE_API_KEYS'
  | 'MANAGE_PROVIDERS'
  | 'MANAGE_AI_SETTINGS'
  | 'MANAGE_SYSTEM_SETTINGS'
  | 'MANAGE_SECURITY_SETTINGS'
  | 'VIEW_AUDIT_LOGS';

export interface RoleDefinition {
  role: UserRole;
  title: string;
  description: string;
  permissions: PermissionKey[];
  restrictions: string[];
}

export const ROLE_DEFINITIONS: RoleDefinition[] = [
  {
    role: 'SUPER_ADMIN',
    title: 'Super Administrator',
    description:
      'Complete administrative authority over users, roles, encrypted API keys, market data providers, Groq AI configuration, security policy, and audit logs.',
    permissions: [
      'super_admin:access',
      'users:read',
      'users:create',
      'users:update',
      'users:manage_super_admin',
      'users:revoke_sessions',
      'users:reset_password',
      'api_keys:read',
      'api_keys:write',
      'api_keys:test',
      'api_keys:rotate',
      'providers:read',
      'providers:write',
      'providers:test',
      'ai_settings:read',
      'ai_settings:write',
      'system:read',
      'system:write',
      'security:read',
      'security:write',
      'audit_logs:read',
      'trading:workspace',
      'VIEW_SUPER_ADMIN_DASHBOARD',
      'VIEW_SYSTEM_MONITORING',
      'VIEW_USER_MANAGEMENT',
      'MANAGE_STANDARD_USERS',
      'MANAGE_ALL_USERS',
      'MANAGE_ROLES',
      'MANAGE_API_KEYS',
      'MANAGE_PROVIDERS',
      'MANAGE_AI_SETTINGS',
      'MANAGE_SYSTEM_SETTINGS',
      'MANAGE_SECURITY_SETTINGS',
      'VIEW_AUDIT_LOGS',
    ],
    restrictions: [
      'Cannot remove, suspend, disable, or demote the final active SUPER_ADMIN account.',
      'Cannot view raw API keys after encryption (masked preview only).',
    ],
  },
  {
    role: 'ADMIN',
    title: 'Operational Administrator',
    description:
      'Limited user management (USER accounts only), market provider health monitoring, and operational reporting.',
    permissions: [
      'users:read',
      'users:create',
      'users:update',
      'providers:read',
      'system:read',
      'trading:workspace',
      'VIEW_SYSTEM_MONITORING',
      'VIEW_USER_MANAGEMENT',
      'MANAGE_STANDARD_USERS',
    ],
    restrictions: [
      'No access to /super-admin control center.',
      'No access to API keys or encrypted provider secrets.',
      'Cannot create, modify, suspend, or impersonate SUPER_ADMIN or ADMIN accounts.',
      'No access to sensitive security settings or administrative audit logs.',
    ],
  },
  {
    role: 'USER',
    title: 'Standard Trading Analyst',
    description:
      'Full access to XAU/USD charts, 24 technical indicators, 13 drawing tools, strategy builder, deterministic signals, and quota-governed Groq AI analysis.',
    permissions: ['trading:workspace'],
    restrictions: [
      'No access to /super-admin routes or administrative APIs.',
      'No access to user management, provider configurations, or API secrets.',
      'AI analysis subject to system AI toggle, user AI permission flag, and daily request quota.',
    ],
  },
];

export function roleHasPermission(role: UserRole, permission: PermissionKey): boolean {
  const def = ROLE_DEFINITIONS.find((d) => d.role === role);
  if (!def) return false;
  return def.permissions.includes(permission);
}

/**
 * Enforces privilege escalation rules:
 * - Only `SUPER_ADMIN` can assign or modify `SUPER_ADMIN` or `ADMIN` roles.
 * - `ADMIN` can only create or manage `USER` accounts.
 * - `USER` cannot manage any accounts.
 */
export function canActorManageTargetRole(actorRole: UserRole, targetRole: UserRole): boolean {
  if (actorRole === 'SUPER_ADMIN') return true;
  if (actorRole === 'ADMIN') return targetRole === 'USER';
  return false;
}
