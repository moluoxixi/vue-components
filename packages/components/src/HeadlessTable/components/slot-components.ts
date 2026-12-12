import type { PropType, VNodeChild } from 'vue'
import type { HeadlessTableCellComponentProps, HeadlessTableColumn, HeadlessTableDefaultScope, HeadlessTableHeaderComponentProps, HeadlessTableRow } from '../types'
import { defineComponent, markRaw } from 'vue'

// Keep the component identities stable across renders and the callbacks local to each table.
export function createSlotComponents<TRow extends HeadlessTableRow>(
  renderHeader: (column: HeadlessTableColumn<TRow>, columnIndex: number) => VNodeChild,
  renderCell: (row: TRow, column: HeadlessTableColumn<TRow>, rowIndex: number, columnIndex: number) => VNodeChild,
  renderEmpty: () => VNodeChild,
): Pick<HeadlessTableDefaultScope<TRow>, 'Header' | 'Cell' | 'Empty'> {
  const columnProps = {
    column: { type: Object as PropType<HeadlessTableColumn<TRow>>, required: true },
    columnIndex: { type: Number, required: true },
  } as const

  const Header = markRaw(defineComponent(
    (props: HeadlessTableHeaderComponentProps<TRow>) => () => renderHeader(props.column, props.columnIndex),
    { name: 'HeadlessTableHeader', props: columnProps },
  ))

  const Cell = markRaw(defineComponent(
    (props: HeadlessTableCellComponentProps<TRow>) => () => renderCell(props.row, props.column, props.rowIndex, props.columnIndex),
    {
      name: 'HeadlessTableCell',
      props: {
        ...columnProps,
        row: { type: Object as PropType<TRow>, required: true },
        rowIndex: { type: Number, required: true },
      },
    },
  ))

  const Empty = markRaw(defineComponent<Record<string, never>>(() => renderEmpty, { name: 'HeadlessTableEmpty' }))

  return { Header, Cell, Empty }
}
