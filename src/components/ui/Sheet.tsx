import { useEffect, useId, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { IconButton } from './Button'

export interface SheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  placement?: 'bottom' | 'center'
  initialFocusRef?: RefObject<HTMLElement | null>
}

// Native showModal supplies the top layer, inert background and keyboard trap.
// This primitive owns presentation only: it performs no requests or application actions.
export function Sheet({ open, onOpenChange, title, description, children, placement = 'bottom', initialFocusRef }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const titleId = useId(), descriptionId = useId()
  useEffect(() => {
    const element = dialog.current
    if (!open || !element) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    element.showModal()
    const target = initialFocusRef?.current
    if (target && element.contains(target)) target.focus()
    else heading.current?.focus()
    return () => {
      if (element.open) element.close()
      // Do not steal focus from another open modal; native restoration handles nesting.
      if (previous?.isConnected && !document.querySelector('dialog:modal')) previous.focus()
    }
  }, [open, initialFocusRef])
  return <dialog ref={dialog} className={`beyuno-sheet beyuno-sheet--${placement}`}
    aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}
    onKeyDown={event => {
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]')]
        .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
        .sort((a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity))
      const first = controls[0], last = controls.at(-1)
      if (!first) { event.preventDefault(); heading.current?.focus(); return }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) {
        event.preventDefault(); last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus()
      }
    }}
    onCancel={event => { event.preventDefault(); onOpenChange(false) }}
    onClose={event => { if (!event.currentTarget.open && open) onOpenChange(false) }}>
    <div className="beyuno-sheet-header">
      <h2 ref={heading} id={titleId} tabIndex={-1}>{title}</h2>
      <IconButton label="Close" onClick={() => onOpenChange(false)}>×</IconButton>
    </div>
    {description && <p className="beyuno-sheet-description" id={descriptionId}>{description}</p>}
    <div className="beyuno-sheet-content">{children}</div>
  </dialog>
}
