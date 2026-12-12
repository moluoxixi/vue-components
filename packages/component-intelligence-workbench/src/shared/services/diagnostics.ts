// The scanner keeps its original diagnostic code, message and source. Display
// labels are shared by the reader and the paginated search endpoint.
const titles: Readonly<Record<string, string>> = {
  TYPE_STRUCTURE_LIMIT: '复杂类型展开受限',
  TYPE_REFERENCE_UNRESOLVED: '未解析出部分引用类型',
  VUE_TYPES_UNAVAILABLE: '无法读取 Vue 类型',
  NO_COMPONENTS: '扫描目录内未发现组件',
  FRAMEWORK_UNSUPPORTED: '暂不支持当前框架',
  COMPONENT_ANALYSIS_FAILED: '组件解析失败',
  COMPONENT_WRAPPER_UNRESOLVED: '未能确认包装组件的实现',
  EXPORT_SOURCE_NOT_FOUND: '未找到导出入口对应的源码',
  UNRESOLVED_REEXPORT: '无法解析转导出的来源',
  AMBIGUOUS_STAR_EXPORT: '多个导出入口包含同名成员',
  MEMBER_SOURCE_UNAVAILABLE: '部分 API 缺少精确的源码位置',
  INVALID_PACKAGE_JSON: '无法解析 package.json',
  EVENT_SIGNATURE_INCOMPLETE: '部分事件参数不完整',
  SLOT_SCOPE_INCOMPLETE: '部分插槽参数的类型不完整',
  EXPOSE_INCOMPLETE: '未能确认全部公开成员',
  GENERIC_PARAMETERS_UNAVAILABLE: '未能读取泛型声明',
  VUE_CONFIG_FEATURE_UNSUPPORTED: '部分 Vue 配置未生效',
}

export function diagnosticTitle(code: string) {
  if (code.startsWith('TSCONFIG_'))
    return 'TypeScript 项目配置异常'
  if (code.startsWith('TYPESCRIPT_'))
    return 'TypeScript 类型检查发现问题'
  return Object.hasOwn(titles, code) ? titles[code] : undefined
}
