import { createFileRoute } from '@tanstack/react-router'

import { DiscoverPage } from '@/features/discover/page'
import { validateDiscoverSearch } from '@/features/discover/search'

export const Route = createFileRoute('/discover')({
  validateSearch: validateDiscoverSearch,
  component: DiscoverRoute
})

function DiscoverRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <DiscoverPage
      search={search}
      onSearchChange={(next, options) =>
        void navigate({ search: next, resetScroll: false, replace: options?.replace })
      }
    />
  )
}
