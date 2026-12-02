import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'
import { publicConfig, readPhoto } from './catalog'
import type { Recipe } from './model'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {recipe: Pick<Recipe, 'id' | 'revision' | 'image'> & {thumbnail?: string; imageWidth?: number}; thumbnail?: boolean}

export function Photo({recipe, thumbnail, alt = '', className, loading, lang, onError, ...props}: Props) {
  const placeholder = useRef<HTMLSpanElement>(null)
  const [resolved, setResolved] = useState<{key: string; url: string} | null>(null)
  const [unavailable, setUnavailable] = useState('')
  const [connection, setConnection] = useState(0)
  const remote = recipe.image !== '' && !recipe.image.startsWith(import.meta.env.BASE_URL + 'assets/')
  const path = remote && thumbnail && recipe.thumbnail ? recipe.thumbnail : recipe.image
  const key = recipe.id + '/' + recipe.revision + '/' + path
  useEffect(() => {
    if (!remote) return
    const controller = new AbortController()
    const revalidate = () => setConnection(n => n + 1)
    window.addEventListener('online', revalidate)
    window.addEventListener('ricettario:offline-enabled', revalidate)
    let objectUrl: string | null = null
    const config = publicConfig()
    function requestImage() {
      if (!config) return
      void readPhoto(config, path, recipe.revision, controller.signal).then(blob => {
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setUnavailable('')
        setResolved({key, url: objectUrl})
      }).catch(() => { if (!controller.signal.aborted) setUnavailable(key) })
    }
    let observer: IntersectionObserver | undefined
    if (loading === 'lazy' && placeholder.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer?.disconnect()
          requestImage()
        }
      }, {rootMargin: '360px'})
      observer.observe(placeholder.current)
    } else requestImage()
    return () => {
      window.removeEventListener('online', revalidate)
      window.removeEventListener('ricettario:offline-enabled', revalidate)
      observer?.disconnect()
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [loading, remote, key, path, recipe.revision, connection])
  const source = remote ? (resolved?.key === key ? resolved.url : '') : (thumbnail && recipe.thumbnail ? recipe.thumbnail : recipe.image)
  const responsive = !remote && recipe.thumbnail && recipe.image.endsWith('.webp')
  if (source && unavailable !== key) return <img {...props} alt={alt} lang={lang} className={className} src={source} loading={loading}
    srcSet={responsive ? `${recipe.thumbnail} 480w, ${recipe.image} ${recipe.imageWidth ?? 1448}w` : undefined}
    sizes={responsive ? (thumbnail ? '(max-width: 700px) 45vw, 320px' : '(max-width: 700px) 100vw, 60vw') : undefined}
    decoding="async"
    onError={event => { setUnavailable(key); onError?.(event) }}/>

  const failed = unavailable === key && alt
  const label = lang === 'en' ? 'Photo unavailable' : 'Foto non disponibile'
  if (failed) return <span className={className} role="img" lang={lang} aria-label={label + ' · ' + alt}>
    <span className="photo-status">{label}</span>
  </span>
  return <span ref={placeholder} className={className} role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}/>
}
