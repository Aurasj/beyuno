import type { HTMLAttributes } from 'react'

type StatusMessageProps = Omit<HTMLAttributes<HTMLDivElement>, 'role'> & { tone?: 'info' | 'success' | 'danger' }

export function StatusMessage({ tone = 'info', className = '', ...props }: StatusMessageProps) {
  return <div {...props} className={`beyuno-status beyuno-status--${tone} ${className}`.trim()}
    role={tone === 'danger' ? 'alert' : 'status'} aria-atomic="true" />
}
