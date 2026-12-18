import { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, GripVertical } from 'lucide-react';

/** The list with the item at `from` moved to `to`. */
export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * Drag and drop sorting for a list (no library). Only the grip handle starts a drag, so text boxes inside
 * a row still work normally. Use with <ReorderButtons> for phones (touch screens do not drag).
 * @param {any[]} list
 * @param {(next: any[]) => void} onChange
 * @returns {{ rowProps: (i: number) => object, handleProps: (i: number) => object, rowClass: (i: number) => string }}
 */
export function useDragSort(list, onChange) {
  const [armed, setArmed] = useState(null); // row whose handle is pressed (may start a drag)
  const [from, setFrom] = useState(null);
  const [over, setOver] = useState(null);
  const reset = () => {
    setArmed(null);
    setFrom(null);
    setOver(null);
  };
  return {
    handleProps: (i) => ({
      onMouseDown: () => setArmed(i),
      onMouseUp: () => from === null && setArmed(null),
    }),
    rowProps: (i) => ({
      draggable: armed === i,
      onDragStart: (e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(i)); // Firefox needs data to start a drag
        setFrom(i);
      },
      onDragOver: (e) => {
        if (from === null) return;
        e.preventDefault();
        if (over !== i) setOver(i);
      },
      onDrop: (e) => {
        e.preventDefault();
        if (from !== null) onChange(moveItem(list, from, i));
        reset();
      },
      onDragEnd: reset,
    }),
    rowClass: (i) => (from === i ? 'opacity-40' : over === i && from !== null && from !== i ? 'ring-2 ring-brand-400 rounded-md' : ''),
  };
}

/** Grip handle (drag) plus up / down (or left / right) buttons for one item. */
export function ReorderButtons({ index, count, onMove, handleProps, horizontal = false, label = 'item' }) {
  const [Back, Fwd] = horizontal ? [ChevronLeft, ChevronRight] : [ChevronUp, ChevronDown];
  const btn = 'rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <span className="flex shrink-0 items-center">
      <span {...handleProps} className="cursor-grab p-0.5 text-slate-400 hover:text-slate-700 active:cursor-grabbing" title="Drag to move">
        <GripVertical className="h-4 w-4" />
      </span>
      <button type="button" className={btn} disabled={index === 0} onClick={() => onMove(index, index - 1)} aria-label={`Move ${label} ${horizontal ? 'left' : 'up'}`}>
        <Back className="h-4 w-4" />
      </button>
      <button type="button" className={btn} disabled={index === count - 1} onClick={() => onMove(index, index + 1)} aria-label={`Move ${label} ${horizontal ? 'right' : 'down'}`}>
        <Fwd className="h-4 w-4" />
      </button>
    </span>
  );
}
