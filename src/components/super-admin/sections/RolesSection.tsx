'use client';

import React, { useEffect, useState } from 'react';
import { Shield, Check, Lock } from 'lucide-react';

interface RoleInfo {
  role: 'SUPER_ADMIN' | 'ADMIN' | 'USER';
  title: string;
  description: string;
  permissions: string[];
  restrictions: string[];
  userCount: number;
}

export function RolesSection() {
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/super-admin/roles', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data: { roles?: RoleInfo[] }) => {
        if (data.roles) setRoles(data.roles);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6" data-testid="super-admin-roles-section">
      <div className="gv-panel p-4 sm:p-5">
        <h2 className="text-lg font-bold text-navy-900 dark:text-white">
          Role-Based Access Control (RBAC) & Privilege Boundaries
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Permissions are strictly enforced on all server API routes, server actions, and Prisma
          database operations.
        </p>
      </div>

      {loading ? (
        <div className="p-6 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
          Loading RBAC role matrix...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {roles.map((r) => (
            <div
              key={r.role}
              data-testid={`role-card-${r.role}`}
              className="gv-panel flex flex-col justify-between overflow-hidden"
            >
              <div>
                <div className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <Shield className="h-5 w-5 text-amber-600" />
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        {r.title}
                      </h3>
                      <span className="font-mono text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                        {r.role}
                      </span>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 text-xs font-bold font-mono rounded-full bg-navy-900 text-amber-400">
                    {r.userCount} Account(s)
                  </span>
                </div>

                <div className="p-5 space-y-4 text-xs">
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {r.description}
                  </p>

                  <div>
                    <div className="font-bold uppercase text-[10px] tracking-wider text-emerald-700 dark:text-emerald-400 mb-2">
                      Granted Server Permissions
                    </div>
                    <div className="space-y-1.5">
                      {r.permissions.map((perm) => (
                        <div
                          key={perm}
                          className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-mono text-[11px]"
                        >
                          <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          <span>{perm}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="font-bold uppercase text-[10px] tracking-wider text-amber-700 dark:text-amber-400 mb-2">
                      Enforced Security Guardrails
                    </div>
                    <div className="space-y-1.5">
                      {r.restrictions.map((rest) => (
                        <div
                          key={rest}
                          className="flex items-start gap-2 text-slate-600 dark:text-slate-400 text-[11px]"
                        >
                          <Lock className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <span>{rest}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
