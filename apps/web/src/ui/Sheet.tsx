import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Drawer } from 'vaul';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** One line under the title, when the title alone is not enough. */
  description?: string;
  children: ReactNode;
  /** Sticks to the bottom, above the keyboard: where the sheet's main action goes. */
  footer?: ReactNode;
}

/**
 * A panel for one task. On phones and tablets it slides up from the bottom, so actions stay in
 * thumb reach. On wide screens it is a box in the middle of the page. Either way it closes with its
 * X, with Escape, or by clicking anywhere outside it.
 */
export function Sheet({ open, onOpenChange, title, description, children, footer }: Props) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} repositionInputs={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-[var(--scrim)]" onClick={() => onOpenChange(false)} />
        <Drawer.Content
          className="over-page bottom-0 z-50 flex max-h-[94dvh] max-w-[30rem] flex-col rounded-t-lg border-t-4 border-ink bg-snow outline-none md:max-w-[34rem] lg:top-0 lg:my-auto lg:h-fit lg:max-h-[88dvh] lg:max-w-[36rem] lg:rounded-lg lg:border-2"
          aria-describedby={description ? undefined : undefined}
        >
          <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-line lg:hidden" aria-hidden />
          <div className="flex shrink-0 items-start gap-2 pb-3 pl-4 pr-2 pt-3 lg:pl-6 lg:pr-3 lg:pt-4">
            <div className="min-w-0 flex-1 pt-1">
              <Drawer.Title className="display text-xl">{title}</Drawer.Title>
              <Drawer.Description className={description ? 'mt-1 text-sm text-ink-soft' : 'sr-only'}>{description ?? title}</Drawer.Description>
            </div>
            <button type="button" onClick={() => onOpenChange(false)} aria-label="Close" className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-wash active:bg-wash">
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 lg:px-6">{children}</div>
          {footer && <div className="shrink-0 border-t border-line bg-snow px-4 pt-3 pb-[max(12px,var(--safe-bottom))] lg:rounded-b-lg lg:px-6">{footer}</div>}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
