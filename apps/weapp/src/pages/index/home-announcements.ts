export interface AnnouncementSlideSource {
  id: string
  title: string | null
  body: string
  imageUrl: string | null
  imageUrls?: string[] | null
}

export interface HeroSlidePhoto {
  src: string
  alt: string
  title?: string
}

export interface HomeHeroSlideEntry<T extends AnnouncementSlideSource> {
  src: string
  alt: string
  title: string
  post: T | null
}

function firstSlideImage(post: AnnouncementSlideSource): string | null {
  return post.imageUrl || post.imageUrls?.[0] || null
}

/** Hero slides show all tournament announcements (1..N). Prefer posts that have their own image. */
export function tournamentHeroSlides<T extends AnnouncementSlideSource>(
  announcements: readonly T[],
): T[] {
  const imaged = announcements.filter((item) => Boolean(firstSlideImage(item)))
  return imaged.length > 0 ? imaged : [...announcements]
}

export function buildHomeHeroSlides<
  T extends AnnouncementSlideSource,
  P extends HeroSlidePhoto,
>(
  imagedTournament: readonly T[],
  allAnnouncements: readonly T[],
  fallbackPhotos: readonly P[],
  resolveImage: (url: string | null) => string | undefined,
): Array<HomeHeroSlideEntry<T>> {
  const imaged = imagedTournament
    .map((post): HomeHeroSlideEntry<T> | null => {
      const src = resolveImage(firstSlideImage(post))
      if (!src) return null
      const title = post.title?.trim() || '赛事公告'
      return { src, alt: title, title, post }
    })
    .filter((item): item is HomeHeroSlideEntry<T> => Boolean(item))

  if (imaged.length > 0) return imaged

  const imagedOther = allAnnouncements
    .map((post): HomeHeroSlideEntry<T> | null => {
      const src = resolveImage(firstSlideImage(post))
      if (!src) return null
      const title = post.title?.trim() || '赛事公告'
      return { src, alt: title, title, post }
    })
    .filter((item): item is HomeHeroSlideEntry<T> => Boolean(item))

  if (imagedOther.length > 0) return imagedOther

  if (!fallbackPhotos.length) return []

  return fallbackPhotos.map((photo) => ({
    src: photo.src,
    alt: photo.alt,
    title: photo.title?.trim() || photo.alt,
    post: null,
  }))
}
