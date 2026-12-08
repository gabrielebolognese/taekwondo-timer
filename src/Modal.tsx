import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  onClose: () => void;
  children: ReactNode;
  /** Id of the element that names the dialog. */
  labelledBy?: string;
}

/**
 * A sheet that slides up from the bottom on a phone and sits in the middle of the screen on a
 * computer. Escape or a click on the dimmed backdrop closes it.
 */
export function Modal({ onClose, children, labelledBy }: Props) {
  const closeRef = useRef(onClose);
  const sheetRef = useRef<HTMLDivElement>(null);
  // A drag that starts in the sheet (selecting text in a field) and ends on the backdrop is not a close.
  const downOnBackdrop = useRef(false);
  closeRef.current = onClose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    sheetRef.current?.focus({ preventScroll: true });
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return createPortal(
    <div
      className="sheet-backdrop"
      onPointerDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        if (downOnBackdrop.current && e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={sheetRef} className="sheet" role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
