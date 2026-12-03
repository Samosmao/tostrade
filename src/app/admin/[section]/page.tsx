import React from 'react';
import { notFound, redirect } from 'next/navigation';
import { SuperAdminSectionId, SuperAdminShell } from '@/components/super-admin/SuperAdminShell';

export const dynamic = 'force-dynamic';

// Kept here, not imported from the shell: a value from a client file is not readable on the server.
const SECTIONS = new Set<SuperAdminSectionId>(['overview', 'users', 'ai-settings', 'system', 'security', 'audit-logs']);

/** Pages that were removed from the admin. Old bookmarks land on the overview instead of an error. */
const RETIRED = new Set(['roles', 'api-keys', 'providers']);

export default async function AdminSectionPage(props: { params: Promise<{ section: string }> }) {
  const { section } = await props.params;
  if (RETIRED.has(section)) redirect('/admin');
  if (!SECTIONS.has(section as SuperAdminSectionId)) notFound();
  return <SuperAdminShell section={section as SuperAdminSectionId} />;
}
