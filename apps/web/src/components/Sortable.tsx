import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { t } from '../i18n';

interface SortableProps<T> {
  items: T[];
  getId: (item: T) => string;
  /** What each item shows. */
  render: (item: T) => ReactNode;
  /** Name of each item, for the buttons' labels. */
  getName: (item: T) => string;
  /** Called with the ids in their new order, once a move is done. */
  onReorder: (ids: string[]) => void;
  className?: string;
}

/**
 * A list to put in order: drag an item by its handle (mouse or finger), or
 * move it one place with the arrows. Works in a grid too: an item goes where
 * the pointer is.
 */
export function Sortable<T>({ items, getId, render, getName, onReorder, className = '' }: SortableProps<T>) {
  const [order, setOrder] = useState(() => items.map(getId));
  const [dragging, setDragging] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLElement>());
  const start = useRef<string[]>([]);

  // New data from the server, while nothing is being dragged.
  const key = items.map(getId).join();
  useEffect(() => {
    if (!dragging) setOrder(key ? key.split(',') : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const byId = new Map(items.map((item) => [getId(item), item]));
  const changed = (next: string[]) => next.join() !== start.current.join();

  const move = (id: string, by: number) => {
    const from = order.indexOf(id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= order.length) return;
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, id);
    setOrder(next);
    onReorder(next);
  };

  const onDown = (id: string) => (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = order;
    setDragging(id);
  };

  const onMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!dragging) return;
    for (const [id, el] of refs.current) {
      if (id === dragging) continue;
      const box = el.getBoundingClientRect();
      if (
        e.clientX >= box.left &&
        e.clientX <= box.right &&
        e.clientY >= box.top &&
        e.clientY <= box.bottom
      ) {
        setOrder((current) => {
          const next = current.filter((x) => x !== dragging);
          next.splice(current.indexOf(id), 0, dragging);
          return next;
        });
        break;
      }
    }
  };

  const onUp = () => {
    if (!dragging) return;
    setDragging(null);
    if (changed(order)) onReorder(order);
  };

  return (
    <ul className={`m-0 list-none p-0 ${className}`}>
      {order.map((id, index) => {
        const item = byId.get(id);
        if (!item) return null;
        const name = getName(item);
        return (
          <li
            key={id}
            ref={(el) => {
              if (el) refs.current.set(id, el);
              else refs.current.delete(id);
            }}
            className={`flex items-stretch gap-2 rounded-[var(--radius-card)] ${
              dragging === id ? 'opacity-60 shadow-lg ring-2 ring-action' : ''
            }`}
          >
            <div className="min-w-0 flex-1">{render(item)}</div>
            <div className="flex flex-none flex-col items-center justify-center gap-1">
              <button
                type="button"
                aria-label={t('Subir {name}', { name })}
                disabled={index === 0}
                onClick={() => move(id, -1)}
                className="size-9 rounded-full border border-line bg-surface text-base disabled:opacity-30"
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={t('Arrastrar {name}', { name })}
                onPointerDown={onDown(id)}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                className="size-9 cursor-grab touch-none rounded-full text-lg text-ink-muted active:cursor-grabbing"
              >
                ⋮⋮
              </button>
              <button
                type="button"
                aria-label={t('Bajar {name}', { name })}
                disabled={index === order.length - 1}
                onClick={() => move(id, 1)}
                className="size-9 rounded-full border border-line bg-surface text-base disabled:opacity-30"
              >
                ↓
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
