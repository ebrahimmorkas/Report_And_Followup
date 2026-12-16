import { useEffect } from 'react';

/**
 * Phones show each table row as a card (see `.rtable` in index.css). For that every cell needs its
 * column name: this copies the header text of each column onto the cells as data-label.
 * Works for every table under `root` (also ones added later), so pages need no changes.
 * A table can opt out with the class `no-cards`.
 */
function labelTable(table) {
  if (table.classList.contains('no-cards')) return;
  const headRow = table.tHead?.rows[table.tHead.rows.length - 1];
  if (!headRow) return;
  const labels = [];
  for (const th of headRow.cells) {
    const text = th.textContent.replace(/[▲▼↑↓⇅↕]/g, '').trim();
    for (let i = 0; i < (th.colSpan || 1); i++) labels.push(text);
  }
  table.classList.add('rtable');
  for (const body of table.tBodies) {
    for (const row of body.rows) {
      let col = 0;
      for (const cell of row.cells) {
        const label = cell.colSpan > 1 ? '' : labels[col];
        if (label) {
          if (cell.dataset.label !== label) cell.dataset.label = label;
        } else if (cell.hasAttribute('data-label')) cell.removeAttribute('data-label');
        col += cell.colSpan || 1;
      }
    }
  }
}

export function useResponsiveTables(rootRef) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let queued = false;
    const run = () => {
      queued = false;
      root.querySelectorAll('table').forEach(labelTable);
    };
    const schedule = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(run);
    };
    run();
    const obs = new MutationObserver(schedule);
    obs.observe(root, { childList: true, subtree: true, characterData: true });
    return () => obs.disconnect();
  }, [rootRef]);
}
