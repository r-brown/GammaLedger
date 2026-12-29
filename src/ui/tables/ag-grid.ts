// src/ui/tables/ag-grid.ts — shared AG Grid registration for vanilla table views.

import {
  CellStyleModule,
  ClientSideRowModelApiModule,
  ColumnApiModule,
  DateFilterModule,
  ModuleRegistry,
  NumberEditorModule,
  NumberFilterModule,
  PinnedRowModule,
  RenderApiModule,
  RowApiModule,
  RowStyleModule,
  TextEditorModule,
  TextFilterModule,
  TooltipModule,
  createGrid as createAgGrid,
  type ColumnState,
  type ColDef,
  type GridApi,
  type GridOptions,
  type ICellRendererParams,
  type IRowNode,
  type RowClickedEvent,
  type SortChangedEvent
} from 'ag-grid-community'

// Only the features the tables use, to keep the bundle small. A missing one
// shows up as an AG Grid console error naming the module to add.
export const GRID_MODULES = [
  ClientSideRowModelApiModule,
  ColumnApiModule,
  RenderApiModule,
  RowApiModule,
  PinnedRowModule,
  CellStyleModule,
  RowStyleModule,
  TooltipModule,
  TextFilterModule,
  NumberFilterModule,
  DateFilterModule,
  TextEditorModule,
  NumberEditorModule
];
ModuleRegistry.registerModules(GRID_MODULES);

/** Enter or Space on a focused cell does what clicking the row does. */
function rowKeyboardActivation<TData>(options: GridOptions<TData>): GridOptions<TData>['onCellKeyDown'] {
  const { onRowClicked } = options;
  if (!onRowClicked || options.onCellKeyDown) return options.onCellKeyDown;
  return event => {
    const key = event.event;
    if (!(key instanceof KeyboardEvent) || (key.key !== 'Enter' && key.key !== ' ')) return;
    // Links, buttons and checkboxes inside a cell keep their own behaviour.
    if (key.target instanceof Element && key.target.closest('a, button, input, select, textarea')) return;
    key.preventDefault();
    onRowClicked(event as unknown as RowClickedEvent<TData>);
  };
}

/**
 * A grid created in a hidden tab measures its scrollbar as 0 px high and keeps it that way, so
 * the columns that do not fit look missing. Once it has a width, it is told to size it again.
 */
function scrollbarSizing<TData>(gridRoot: HTMLElement, options: GridOptions<TData>): GridOptions<TData>['onGridSizeChanged'] {
  let pending = gridRoot.clientWidth === 0;
  return event => {
    if (pending && event.clientWidth > 0) {
      pending = false;
      // Changing this option is the public way to make the grid lay out its scrollbar again.
      event.api.setGridOption('suppressHorizontalScroll', true);
      event.api.setGridOption('suppressHorizontalScroll', false);
    }
    options.onGridSizeChanged?.(event);
  };
}

/**
 * The grid unpins the columns it has no room for and never pins them again, though the room is
 * often gone only for a moment, while the menu at the side slides away. With each new width the
 * columns that belong at a side are pinned there again; the grid unpins what still does not fit.
 */
function repinning<TData>(sizeChanged: GridOptions<TData>['onGridSizeChanged']): GridOptions<TData>['onGridSizeChanged'] {
  return event => {
    for (const column of event.api.getColumns() ?? []) {
      const { pinned } = column.getColDef();
      if (pinned && !column.isPinned()) event.api.setColumnsPinned([column], pinned);
    }
    sizeChanged?.(event);
  };
}

function createGrid<TData>(gridRoot: HTMLElement, options: GridOptions<TData>): GridApi<TData> {
  return createAgGrid(gridRoot, {
    theme: 'legacy',
    ...options,
    onCellKeyDown: rowKeyboardActivation(options),
    onGridSizeChanged: repinning(scrollbarSizing(gridRoot, options))
  });
}

export {
  createGrid,
  type ColumnState,
  type ColDef,
  type GridApi,
  type GridOptions,
  type ICellRendererParams,
  type IRowNode,
  type RowClickedEvent,
  type SortChangedEvent
}
