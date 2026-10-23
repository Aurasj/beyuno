import type { ComponentPropsWithRef, ReactNode } from 'react'

export type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  loading?: boolean
}

export function Button({ variant = 'primary', loading = false, disabled, type = 'button', className = '', ...props }: ButtonProps) {
  return <button {...props} type={type} disabled={disabled || loading}
    aria-busy={loading || props['aria-busy']}
    className={`beyuno-button beyuno-button--${variant} ${className}`.trim()} />
}

type IconButtonProps = Omit<ButtonProps, 'children' | 'aria-label'> & { label: string; children: ReactNode }

export function IconButton({ label, variant = 'ghost', className = '', children, ...props }: IconButtonProps) {
  return <Button {...props} variant={variant} aria-label={label} className={`beyuno-icon-button ${className}`.trim()}>
    <span aria-hidden="true">{children}</span>
  </Button>
}
