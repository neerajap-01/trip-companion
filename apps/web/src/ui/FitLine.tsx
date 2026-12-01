import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * One line of text that never wraps. If it is too wide for its container, the type is scaled down
 * until it fits (down to `min` pixels); only beyond that is it cut off with an ellipsis.
 */
export function FitLine({ children, max, min = 18, className }: { children: ReactNode; max: number; min?: number; className?: string }) {
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const box = outer.current;
    const text = inner.current;
    if (!box || !text) return;
    const fit = () => {
      text.style.fontSize = `${max}px`;
      const available = box.clientWidth;
      const needed = text.scrollWidth;
      if (needed > available && available > 0) text.style.fontSize = `${Math.max(min, Math.floor((max * available) / needed))}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    // Web fonts arrive after first paint and change the width.
    void document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  }, [children, max, min]);

  return (
    <span ref={outer} className={`block min-w-0 overflow-hidden ${className ?? ''}`}>
      <span ref={inner} className="block truncate whitespace-nowrap" style={{ fontSize: max, lineHeight: 1.15 }}>
        {children}
      </span>
    </span>
  );
}
