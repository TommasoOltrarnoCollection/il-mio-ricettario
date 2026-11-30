import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'
import { publicConfig, readPhoto } from './catalog'
import type { Recipe } from './model'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {recipe: Pick<Recipe, 'id' | 'revision' | 'image'> & {thumbnail?: string}; thumbnail?: boolean}

export function Photo({recipe, thumbnail, alt = '', className, loading, ...props}: Props) {
  const placeholder = useRef<HTMLSpanElement>(null)
  const [resolved, setResolved] = useState<{key: string; url: string} | null>(null)
  const remote = recipe.image !== '' && !recipe.image.startsWith(import.meta.env.BASE_URL + 'assets/')
  const key = recipe.id + '/' + recipe.revision + '/' + recipe.image
  useEffect(() => {
    if (!remote) return
    const controller = new AbortController()
    let objectUrl: string | null = null
    const config = publicConfig()
    function requestImage() {
      if (!config) return
      void readPhoto(config, recipe.image, recipe.revision, controller.signal).then(blob => {
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setResolved({key, url: objectUrl})
      }).catch(() => { /* Keep the neutral graphic when a photo is unavailable. */ })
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
      observer?.disconnect()
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [loading, remote, key, recipe.image, recipe.revision])
  const source = remote ? (resolved?.key === key ? resolved.url : '') : (thumbnail && recipe.thumbnail ? recipe.thumbnail : recipe.image)
  if (source) return <img {...props} alt={alt} className={className} src={source} loading={loading}/>
  return <span ref={placeholder} className={className} role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}/>
}
