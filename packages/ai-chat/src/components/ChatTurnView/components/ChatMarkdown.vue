<script setup lang="ts">
import MarkdownRender, { setCustomComponents } from 'markstream-vue'
import { h } from 'vue'
import ChatCodeBlock from './ChatMarkdown/components/ChatCodeBlock.vue'
import 'markstream-vue/index.css'

const props = defineProps<{ text: string, streaming?: boolean }>()
setCustomComponents('moluoxixi-ai-chat', {
  code_block: ChatCodeBlock,
  image: ({ node }: { node: { alt?: string } }) => h('span', node.alt ?? ''),
})
</script>

<template>
  <div class="ai-chat-markdown">
    <MarkdownRender
      :content="props.text"
      :final="!props.streaming"
      custom-id="moluoxixi-ai-chat"
      html-policy="escape"
      :typewriter="false"
      :smooth-streaming="false"
      :viewport-priority="false"
      :node-virtual="false"
      :defer-nodes-until-visible="false"
      :batch-rendering="false"
    />
  </div>
</template>
