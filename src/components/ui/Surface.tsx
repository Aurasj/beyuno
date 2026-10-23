import type { HTMLAttributes } from 'react'

type SurfaceProps = HTMLAttributes<HTMLElement> & { as?: 'div' | 'section'; elevated?: boolean }

export function Surface({ as: Tag = 'div', elevated = false, className = '', ...props }: SurfaceProps) {
  return <Tag {...props} className={`beyuno-surface${elevated ? ' beyuno-surface--elevated' : ''} ${className}`.trim()} />
}
