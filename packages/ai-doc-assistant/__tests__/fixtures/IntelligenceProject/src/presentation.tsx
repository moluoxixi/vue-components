import { defineComponent } from 'vue'

/** Render a short label. */
export function InlineTag(props: { text: string }) {
  return <span>{props.text}</span>
}

const LocalDot = defineComponent({
  props: { color: { type: String, default: 'blue' } },
  setup(props) {
    return () => <i>{props.color}</i>
  },
})

export const StatusDot = defineComponent({
  name: 'StatusDot',
  props: {
    tone: { type: String, default: 'neutral' },
  },
  emits: {
    change: (_tone: string) => true,
  },
  setup(props) {
    return () => (
      <span>
        {props.tone}
        <LocalDot />
      </span>
    )
  },
})
