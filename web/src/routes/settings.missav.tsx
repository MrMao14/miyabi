import { createFileRoute } from '@tanstack/react-router'

import { MissavSection } from '@/features/settings/missav-section'
import { SettingsCard } from '@/features/settings/shared'

export const Route = createFileRoute('/settings/missav')({
  component: SettingsMissavPage
})

function SettingsMissavPage() {
  return (
    <SettingsCard>
      <MissavSection />
    </SettingsCard>
  )
}
