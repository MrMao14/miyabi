import { createFileRoute } from '@tanstack/react-router'

import { ActorsCatalogPage } from '@/features/actors/catalog-page'
import { validateActorsSearch } from '@/features/actors/search'

export const Route = createFileRoute('/actors/')({
  validateSearch: validateActorsSearch,
  component: ActorsRoute
})

function ActorsRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <ActorsCatalogPage
      q={search.q}
      follow={search.follow}
      sort={search.sort}
      onSearchChange={(next, options) =>
        void navigate({ search: next, resetScroll: false, replace: options?.replace })
      }
    />
  )
}
