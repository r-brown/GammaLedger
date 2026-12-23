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

function createGrid<TData>(gridRoot: HTMLElement, options: GridOptions<TData>): GridApi<TData> {
  return createAgGrid(gridRoot, {
    theme: 'legacy',
    ...options,
    onCellKeyDown: rowKeyboardActivation(options)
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
