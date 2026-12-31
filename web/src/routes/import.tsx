import { createFileRoute } from '@tanstack/react-router'

import { MissavImportPage } from '@/features/missav-import/page'

export const Route = createFileRoute('/import')({
  component: MissavImportPage
})
