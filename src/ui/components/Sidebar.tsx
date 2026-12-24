/**
 * Sidebar container that renders ordered panes, and the drag-and-drop that moves
 * panes within and between the columns (the sidebars and the centre).
 */

import type { JSX } from 'solid-js';
import { canDockIn, movePaneTo, type PaneColumn } from '@/ui/panes.ts';

interface SidebarProps {
  id: string;
  side: 'left' | 'right';
  children?: JSX.Element;
  extra?: JSX.Element;
}

// Shared drag state
let draggedPaneId: string | null = null;

const dropIndicator = document.createElement('div');
dropIndicator.className = 'drop-indicator';

/**
 * Drag-and-drop handlers for one column. Spread them on the element that should
 * accept the drop; `container` is the element whose children are the panes, which
 * may be smaller (the centre column takes a drop anywhere over the screen).
 */
export function paneDropZone(side: PaneColumn, container: () => HTMLElement) {
  function onDragStart(e: DragEvent) {
    const pane = (e.target as HTMLElement).closest('.pane') as HTMLElement;
    if (!pane) return;
    if (!pane.dataset.dragFromLabel) { e.preventDefault(); return; }
    delete pane.dataset.dragFromLabel;
    draggedPaneId = pane.id;
    pane.classList.add('dragging');
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/plain', pane.id);

    // Use a compact drag image (just the label bar) to avoid ghosting all panes
    const label = pane.querySelector('.section-label') as HTMLElement;
    if (label) {
      const ghost = label.cloneNode(true) as HTMLElement;
      ghost.style.cssText = `position:fixed;top:-1000px;width:${label.offsetWidth}px;background:#000;color:#fff;padding:6px 10px;border-radius:4px;font-size:0.85rem;`;
      document.body.appendChild(ghost);
      e.dataTransfer!.setDragImage(ghost, ghost.offsetWidth / 2, ghost.offsetHeight / 2);
      requestAnimationFrame(() => ghost.remove());
    }
  }

  function onDragEnd(e: DragEvent) {
    const pane = (e.target as HTMLElement).closest('.pane') as HTMLElement;
    if (pane) {
      pane.classList.remove('dragging');
      pane.draggable = false;
    }
    draggedPaneId = null;
    dropIndicator.remove();
  }

  function onDragOver(e: DragEvent) {
    e.preventDefault();
    if (!draggedPaneId || !canDockIn(draggedPaneId, side)) return;
    e.stopPropagation();
    e.dataTransfer!.dropEffect = 'move';

    const sidebar = container();

    const panes = Array.from(sidebar.querySelectorAll(':scope > .pane'));
    const y = e.clientY;
    let insertBefore: Element | null = null;
    for (const p of panes) {
      if (p.id === draggedPaneId) continue;
      const rect = p.getBoundingClientRect();
      if (y < rect.top + rect.height / 2) {
        insertBefore = p;
        break;
      }
    }

    if (insertBefore) {
      sidebar.insertBefore(dropIndicator, insertBefore);
    } else {
      sidebar.appendChild(dropIndicator);
    }
  }

  function onDragLeave(e: DragEvent) {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) {
      dropIndicator.remove();
    }
  }

  function onDrop(e: DragEvent) {
    if (!draggedPaneId || !canDockIn(draggedPaneId, side)) return;
    e.preventDefault();
    e.stopPropagation();

    // Figure out which pane we're inserting before
    const indicatorNext = dropIndicator.nextElementSibling;
    const beforeId = indicatorNext?.classList.contains('pane') ? indicatorNext.id : null;

    // Move in the signal store (Solid re-render handles DOM)
    movePaneTo(draggedPaneId, side, beforeId);
    dropIndicator.remove();
  }

  return { onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop };
}

export function Sidebar(props: SidebarProps) {
  let sidebarRef!: HTMLDivElement;

  return (
    <div
      id={props.id}
      class="sidebar"
      ref={sidebarRef}
      {...paneDropZone(props.side, () => sidebarRef)}
    >
      {props.extra}
      {props.children}
    </div>
  );
}

// Global mouseup handler to clear drag-from-label flag and draggable
document.addEventListener('mouseup', () => {
  document.querySelectorAll('.pane[data-drag-from-label]').forEach(p => {
    delete (p as HTMLElement).dataset.dragFromLabel;
    (p as HTMLElement).draggable = false;
  });
});
