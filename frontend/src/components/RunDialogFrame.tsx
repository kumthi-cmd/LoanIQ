/**
 * components/RunDialogFrame.tsx: the modal frame a desk stage's run dialog sits in.
 *
 * Where it sits: SlottingDialog, BestexDialog -> [RunDialogFrame] (backdrop, focus, keys).
 *
 * BUSINESS: Product Slotting and Best Execution open the same kind of dialog over any
 *   screen, so it behaves the same way for both: keyboard users land inside it, can
 *   Tab around it without falling out, and get back where they were when it closes.
 * TECH:
 *   - A modal dialog: role="dialog" with aria-modal, named by its heading (labelledBy).
 *     Focus moves into it when it opens and whenever `stage` changes, Tab stays inside
 *     it, and focus goes back to what opened it when it closes.
 *   - Escape calls onEscape; each dialog decides what it means (cancel, or "Go now").
 *   - Moved out of SlottingDialog.tsx in Step 6f, unchanged in behaviour.
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

const FOCUSABLE = "button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])";

interface RunDialogFrameProps {
  /** The dialog's stage; focus moves to its first control each time it changes. */
  stage: string;
  /** The id of the heading that names the dialog. */
  labelledBy: string;
  /** What Escape does. */
  onEscape: () => void;
  /** TECH: runs when the dialog opens, after the opener is remembered (e.g. a fetch). */
  onOpen?: (signal: AbortSignal) => void;
  className: string;
  children: ReactNode;
}

/**
 * The frame. TECH: drawn only while the dialog is open; the caller renders null when closed.
 */
export function RunDialogFrame({ stage, labelledBy, onEscape, onOpen, className, children }: RunDialogFrameProps) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  // TECH: the latest onOpen without re-running the open effect when it changes.
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  // TECH: remember what had focus, run onOpen, and give focus back on close.
  useEffect(() => {
    opener.current = document.activeElement;
    const ctrl = new AbortController();
    onOpenRef.current?.(ctrl.signal);
    return () => {
      ctrl.abort();
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);

  // TECH: move focus to the first control each time the stage changes.
  useEffect(() => {
    (ref.current?.querySelector<HTMLElement>(FOCUSABLE) ?? ref.current)?.focus();
  }, [stage]);

  // TECH: Escape and the Tab focus trap; the handler is on the dialog only.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onEscape();
      return;
    }
    if (e.key !== "Tab" || !ref.current) return;
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="modal-backdrop">
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={labelledBy}
        className={className} tabIndex={-1} onKeyDown={onKeyDown}>
        {children}
      </div>
    </div>
  );
}
