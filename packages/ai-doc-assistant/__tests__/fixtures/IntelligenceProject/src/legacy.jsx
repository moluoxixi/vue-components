import { h } from 'vue'

/** @param {{ label: string }} props */
export function LegacyBadge(props) {
  return <b>{props.label}</b>
}

export function renderText() {
  return h('span', 'helper')
}
