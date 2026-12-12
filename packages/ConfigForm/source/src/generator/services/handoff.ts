import type { SourceStyleTarget } from '../types'

/** Instructions travel with browser, SDK and CLI exports. */
export function sourceHandoffReadme(kind: 'raw-source' | 'config-bindings', style: SourceStyleTarget): string {
  const raw = kind === 'raw-source'
  return `# ${raw ? 'Vue source project' : 'ConfigForm binding code'}

${raw
  ? 'This is an editable Vue application. It uses Vue, Vue Router and any UI libraries used by the exported pages.'
  : 'This is a ConfigForm integration library for an existing Vue application. It has no app entry or standalone preview page.'}

## ${raw ? 'Run the application' : 'Check and build the library'}

\`\`\`sh
npm install
${raw ? 'npm run dev\n' : ''}npm run typecheck
npm run build
\`\`\`

## Continue development

${raw
  ? '- Start with the generated page Vue components. Their values, validation and supported local interactions are ordinary source code.\n- When copying a page into an existing application, include its imported helpers, resources and styles. Keep the component imports and the style imports from src/main.ts.'
  : '- Start with each page\'s config.ts and Vue component. src/bindings.ts exports field factories, initial values and form configuration.\n- Install the runtime dependencies listed in package.json and import the generated styles. The Vue components demonstrate model creation and field bindings.\n- For pages with navigation or overlays, implement the actions contract from src/host.ts in your application.'}
- ${style === 'tailwind-v4' ? 'This export uses Tailwind CSS v4. Keep the generated Vite plugin and styles, or enable Tailwind v4 in the consuming application.' : 'This export uses regular CSS. Include the generated stylesheet in the consuming application.'}
- Datasets come from the design project. Connect production APIs, authentication, persistence and submit handlers in your application code. A success notification alone does not save visitor submissions.

## 交付前检查

- ${raw ? '这是可运行的 Vue 工程，启动命令见上方。' : '这是给现有 Vue 工程使用的 ConfigForm 绑定代码，需要由宿主应用接入。'}
- “提交成功”提示只显示文字。导出包没有连接业务接口，也不会保存访客填写的数据。请让开发人员接入提交接口，收到成功响应后再提示，并在业务系统核对记录。
- 如果要回到设计器继续编辑，请另存设计 JSON。源码和设计文件请分别保留。

## Keep the editable design

Save the design JSON separately to reopen it in the designer. This source export cannot be imported back into a design project. Regenerating source does not merge manual code changes; compare new output before integrating it.
`
}
