import ts from 'typescript'

export function documentation(node: ts.Node) {
  const comment = ts.getJSDocCommentsAndTags(node).find(ts.isJSDoc)?.comment
  return typeof comment === 'string' ? comment : null
}

export function modelName(argument: ts.Expression | undefined) {
  if (!argument || ts.isObjectLiteralExpression(argument))
    return 'modelValue'
  if (ts.isStringLiteralLike(argument))
    return argument.text
}

interface EventDeclaration {
  declarations: ts.Node[]
  description: string | null
}

/** 文档和 Manifest 共用同一个 Volar 程序，读取实例类型投影时会遗失的宏信息。 */
export function readVueMacros(program: ts.Program, filePath: string) {
  const source = program.getSourceFile(filePath)
  const checker = program.getTypeChecker()
  const events = new Map<string, EventDeclaration>()
  const annotations: ts.TypeNode[] = []
  let slots: ts.Type | undefined
  let exposed: Set<string> | undefined

  function event(name: string, declaration: ts.Node, description: string | null) {
    const existing = events.get(name)
    if (existing) {
      existing.declarations.push(declaration)
      existing.description ||= description
    }
    else {
      events.set(name, { declarations: [declaration], description })
    }
  }

  function readEvents(emissions: ts.Type) {
    for (const symbol of emissions.getProperties()) {
      const description = ts.displayPartsToString(symbol.getDocumentationComment(checker)) || null
      for (const declaration of symbol.declarations ?? [])
        event(symbol.name, declaration, description)
    }
    for (const signature of emissions.getCallSignatures()) {
      const declaration = signature.declaration
      const parameter = signature.parameters[0]
      if (!declaration || !parameter)
        continue
      const names = checker.getTypeOfSymbol(parameter)
      const description = ts.displayPartsToString(signature.getDocumentationComment(checker)) || null
      for (const name of names.isUnion() ? names.types : [names]) {
        if (name.isStringLiteral())
          event(name.value, declaration, description)
      }
    }
  }

  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const macro = node.expression.text
      if (node.typeArguments && ['defineProps', 'defineEmits', 'defineSlots', 'defineExpose', 'defineModel'].includes(macro))
        annotations.push(...node.typeArguments)
      const annotation = node.typeArguments?.[0]
      if (macro === 'defineEmits' && annotation)
        readEvents(checker.getTypeAtLocation(annotation))
      if (macro === 'defineSlots' && annotation)
        slots = checker.getTypeAtLocation(annotation)
      if (macro === 'defineModel') {
        const name = modelName(node.arguments[0])
        if (name !== undefined)
          event(`update:${name}`, node, documentation(node.parent))
      }
    }
    // __VLS_exposed 保留展开后的公开成员，还没有混入 props、监听器和 $slots。
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === '__VLS_exposed') {
      const type = checker.getTypeAtLocation(node)
      if (!(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
        exposed = new Set(type.getProperties().map(member => member.name))
    }
    ts.forEachChild(node, visit)
  }
  if (source)
    visit(source)
  return { events, exposed, slots, annotations }
}
