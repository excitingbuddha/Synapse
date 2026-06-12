import { useEffect, type ReactNode } from 'react'
import '../dialog.css'

interface Props {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
}

export default function Dialog({ title, onClose, children, footer, width = 480 }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" style={{ width }} onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{title}</h2>
          <button className="dialog-close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}
