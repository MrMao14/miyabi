import { ArrowUpRightIcon, PlayIcon } from 'lucide-react'

import type { DiscoverMovieDetail } from '@/api/discover'
import type { LibraryMovieDetail } from '@/api/library'
import { useMissavConfig } from '@/api/missav'
import { useMovieState } from '@/api/movie-states'
import { MovieAdmissionBadge, MovieQualityBadges } from '@/components/movie/movie-badges'
import { MovieCover } from '@/components/movie/movie-cover'
import { MovieStats } from '@/components/movie/movie-stats'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { preloadLibraryPlayer, usePlayMovie } from '@/features/library/player-dialog-lazy'
import { SCRAPE_STATUS_LABELS } from '@/lib/library'
import { MovieMetadata } from './metadata'

function PlayMovieButton({ libraryId }: { libraryId: number }) {
  const playMovie = usePlayMovie()
  return (
    <Button
      size="sm"
      onFocus={preloadLibraryPlayer}
      onMouseEnter={preloadLibraryPlayer}
      onClick={() => playMovie(libraryId)}
    >
      <PlayIcon />
      播放
    </Button>
  )
}

function DiscoverMovieActions({ movie }: { movie: DiscoverMovieDetail }) {
  const { state, library_id } = useMovieState(movie)
  return (
    <>
      <MovieAdmissionBadge state={state} />
      {state === 'in_library' && library_id ? <PlayMovieButton libraryId={library_id} /> : null}
    </>
  )
}

const DEFAULT_MISSAV_URL = 'https://missav.ai'
const DEFAULT_JABLE_URL = 'https://jable.tv/videos/{code}/'

function OnlineJumpButtons({ code }: { code: string }) {
  const config = useMissavConfig()
  const normalized = code.trim().toLowerCase()
  if (!normalized) return null
  const missavBase = (config.data?.site_url || DEFAULT_MISSAV_URL).trim().replace(/\/+$/, '')
  const jableURL = (config.data?.backup_url || DEFAULT_JABLE_URL)
    .trim()
    .replaceAll('{code}', normalized)
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        render={
          <a
            href={`${missavBase}/${encodeURIComponent(normalized)}`}
            target="_blank"
            rel="noreferrer"
          />
        }
      >
        MissAV
        <ArrowUpRightIcon data-icon="inline-end" />
      </Button>
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        render={<a href={jableURL} target="_blank" rel="noreferrer" />}
      >
        Jable
        <ArrowUpRightIcon data-icon="inline-end" />
      </Button>
    </>
  )
}

export function MovieHero({ movie }: { movie: DiscoverMovieDetail | LibraryMovieDetail }) {
  return (
    <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-8">
      <div className="aspect-3/2 overflow-hidden rounded-2xl bg-muted ring-1 ring-foreground/10">
        <MovieCover source={movie.cover} loading="eager" width={960} blurredBackground />
      </div>

      <div className="min-w-0 space-y-5 py-1">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="tabular-nums">
              {movie.code}
            </Badge>
            {'library_id' in movie ? (
              <>
                <MovieQualityBadges movie={movie} variant="outline" />
                <Badge variant={movie.scrape_status === 'done' ? 'library' : 'secondary'}>
                  {SCRAPE_STATUS_LABELS[movie.scrape_status]}
                </Badge>
                {movie.online_url ? <Badge variant="outline">在线播放</Badge> : null}
                <PlayMovieButton libraryId={movie.library_id} />
              </>
            ) : (
              <DiscoverMovieActions movie={movie} />
            )}
            <OnlineJumpButtons code={movie.code} />
          </div>
          <h1 className="text-xl leading-snug font-bold tracking-normal sm:text-2xl">
            {movie.title || movie.code}
          </h1>
        </div>

        <MovieStats movie={movie} />

        <MovieMetadata movie={movie} />
      </div>
    </section>
  )
}
