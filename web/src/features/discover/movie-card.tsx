import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import type { DiscoverMovie } from '@/api/discover'
import { useAddOnlineMovie } from '@/api/missav'
import { useMovieState } from '@/api/movie-states'
import { MovieCard, MovieCoverCaption, MovieGridLayout, MovieRatingPill } from '@/components/movie'
import { FavoriteBadge, MovieStateBadge } from '@/components/movie/movie-badges'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { MovieDetailTrigger } from '@/features/movie-detail/detail-trigger'

/** The fields the explore card actually renders (no subscription affordance). */
export type DiscoverMovieCardData = Pick<
  DiscoverMovie,
  'id' | 'code' | 'title' | 'cover' | 'release_date' | 'sources'
> & { thumbnail?: string; rating?: number }

export function DiscoverMovieCard({
  movie,
  hideState = false,
  favorite = false
}: {
  movie: DiscoverMovieCardData
  hideState?: boolean
  favorite?: boolean
}) {
  const title = movie.title || movie.code
  const javdbID = movie.sources?.find(source => source.provider === 'javdb' && source.id)?.id
  const addOnline = useAddOnlineMovie()
  const { state, isPlaceholderData } = useMovieState(movie)
  const canAdd = !hideState && !isPlaceholderData && state === 'not_in_library'
  return (
    <MovieDetailTrigger
      movie={{ id: movie.id, code: movie.code, javdbId: javdbID }}
      className="block h-full min-w-0 rounded-2xl outline-ring"
    >
      <MovieCard
        movie={movie}
        state={
          hideState ? (
            favorite ? (
              <FavoriteBadge />
            ) : undefined
          ) : (
            <>
              {favorite ? <FavoriteBadge /> : null}
              <MovieStateBadge movie={movie} />
              {canAdd ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-6 px-2 text-xs"
                  disabled={addOnline.isPending}
                  onClick={event => {
                    event.preventDefault()
                    event.stopPropagation()
                    addOnline.mutate(
                      { code: movie.code, title: movie.title },
                      {
                        onSuccess: () => toast.success('已加入影片库'),
                        onError: error => toast.error(describeApiError(error))
                      }
                    )
                  }}
                >
                  {addOnline.isPending ? <Spinner data-icon="inline-start" /> : null}
                  添加入库
                </Button>
              ) : null}
            </>
          )
        }
        coverOverlay={
          <>
            <MovieRatingPill rating={movie.rating ?? 0} />
            <MovieCoverCaption title={title} subtitle={movie.release_date} />
          </>
        }
      />
    </MovieDetailTrigger>
  )
}

export function MovieGrid({ movies }: { movies: DiscoverMovie[] }) {
  return (
    <MovieGridLayout>
      {movies.map(movie => (
        <DiscoverMovieCard key={movie.id} movie={movie} />
      ))}
    </MovieGridLayout>
  )
}
