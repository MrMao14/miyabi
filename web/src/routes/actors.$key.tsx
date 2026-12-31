import { createFileRoute } from '@tanstack/react-router'

import { actorDetailOptions } from '@/api/actors'
import { ActorDetailPage } from '@/features/actors/detail-page'
import { parseActorWorksFilter, validateActorDetailSearch } from '@/features/actors/search'

export const Route = createFileRoute('/actors/$key')({
  validateSearch: validateActorDetailSearch,
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(actorDetailOptions(params.key)).catch(() => undefined)
  },
  component: ActorDetailRoute
})

function ActorDetailRoute() {
  const { key } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <ActorDetailPage
      actorKey={key}
      worksFilter={parseActorWorksFilter(search.works_filter)}
      onWorksFilterChange={filter =>
        void navigate({
          search: { works_filter: filter === 'all' ? undefined : filter },
          resetScroll: false
        })
      }
    />
  )
}
