import nextVitals from 'eslint-config-next/core-web-vitals';

// Keep existing chart and client initialization behavior during the security upgrade.
export default [
  ...nextVitals,
  {
    "files": [
      "src/components/chart/DrawingOverlay.tsx",
      "src/components/chart/XauusdChartPane.tsx"
    ],
    "rules": {
      "react-hooks/refs": "warn"
    }
  },
  {
    "files": [
      "src/components/auth/LoginGate.tsx",
      "src/components/chart/DrawingOverlay.tsx",
      "src/components/super-admin/sections/AiSettingsSection.tsx",
      "src/components/super-admin/sections/ApiKeysSection.tsx",
      "src/components/super-admin/sections/AuditLogsSection.tsx",
      "src/components/super-admin/sections/OverviewSection.tsx",
      "src/components/super-admin/sections/ProvidersSection.tsx",
      "src/components/super-admin/sections/SecuritySection.tsx",
      "src/components/super-admin/sections/SystemSettingsSection.tsx",
      "src/components/super-admin/sections/UsersSection.tsx",
      "src/components/views/StrategyBuilderView.tsx"
    ],
    "rules": {
      "react-hooks/set-state-in-effect": "warn"
    }
  }
];
