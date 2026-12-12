import { defineComponent } from 'vue'

/** 将 ConfigTable 的自定义渲染函数挂载为 Vue 节点。 */
export const ConfigTableRenderNode = defineComponent({
  name: 'ConfigTableRenderNode',
  props: {
    /** 传给渲染函数的上下文。 */
    params: { type: Object, required: true },
    /** 接收上下文并返回需要显示的内容。 */
    render: { type: Function, required: true },
  },
  setup(props) {
    return () => (props.render as (params: any) => any)(props.params)
  },
})
