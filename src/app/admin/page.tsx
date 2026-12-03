import { SuperAdminShell } from '@/components/super-admin/SuperAdminShell';

export const dynamic = 'force-dynamic';

export default function AdminRootPage() {
  return <SuperAdminShell section="overview" />;
}
