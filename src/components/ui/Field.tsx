import { useId } from 'react'
import type { ComponentPropsWithRef, ReactNode } from 'react'

type Shared = { label: ReactNode; hint?: ReactNode; error?: string; className?: string }
export type FieldProps = Shared & (
  | (Omit<ComponentPropsWithRef<'input'>, 'className' | 'children'> & { as?: 'input' })
  | (Omit<ComponentPropsWithRef<'textarea'>, 'className'> & { as: 'textarea' })
  | (Omit<ComponentPropsWithRef<'select'>, 'className'> & { as: 'select' })
)

export function Field({ label, hint, error, className = '', ...control }: FieldProps) {
  const generatedId = useId()
  const id = control.id ?? generatedId
  const describedBy = [control['aria-describedby'], hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ')
  const common = { id, className: 'beyuno-control', 'aria-describedby': describedBy || undefined,
    'aria-invalid': error ? true : control['aria-invalid'] } as const
  let field
  if (control.as === 'textarea') {
    const { as: kind, ...attributes } = control
    void kind
    field = <textarea {...attributes} {...common} />
  } else if (control.as === 'select') {
    const { as: kind, ...attributes } = control
    void kind
    field = <select {...attributes} {...common} />
  } else {
    const { as: kind, ...attributes } = control
    void kind
    field = <input {...attributes} {...common} />
  }
  return <div className={`beyuno-field ${className}`.trim()}>
    <label className="beyuno-field-label" htmlFor={id}>{label}</label>
    {field}
    {hint && <p className="beyuno-field-hint" id={`${id}-hint`}>{hint}</p>}
    {error && <p className="beyuno-field-error" id={`${id}-error`} role="alert">{error}</p>}
  </div>
}
