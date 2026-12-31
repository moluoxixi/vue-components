import type { ConfigFormValues } from '@moluoxixi/config-form-headless'
import type { PublicProps, VNode } from 'vue'
import type { ConfigFormRendererComponentProps } from '../../../renderer'

export interface ConfigFormComponent {
  <TValues extends ConfigFormValues = ConfigFormValues>(
    props: ConfigFormRendererComponentProps<TValues> & PublicProps,
  ): VNode
}
