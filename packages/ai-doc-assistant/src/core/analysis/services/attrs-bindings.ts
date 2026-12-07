import type { SourceRange } from '../schemas/manifest'
import type { Candidate, ModuleGraph } from './modules'
import type { Project } from './project'
import ts from 'typescript'
import { nodeRange, propertyName, unwrap, walk } from './modules'

export interface AttrsBinding {
  confirmed: boolean
  evidence: SourceRange[]
  reason?: string
}

/** Read only literal component options; dynamic options remain an explicit boundary. */
export function attrsInheritance(module: Candidate['module'], graph: ModuleGraph): { mode: 'enabled' | 'disabled' | 'unknown', evidence: SourceRange[] } {
  let mode: 'enabled' | 'disabled' | 'unknown' = 'enabled'
  const evidence: SourceRange[] = []
  function options(expression: ts.Expression, unit: Candidate['module']['units'][number]) {
    evidence.push(nodeRange(unit, expression))
    let value = unwrap(expression)
    if (ts.isCallExpression(value)) {
      const imported = graph.importedBinding(module, value.expression)
      if (imported?.specifier !== 'vue' || imported.name !== 'defineComponent' || !value.arguments[0]) {
        mode = 'unknown'
        return
      }
      value = unwrap(value.arguments[0])
    }
    if (!ts.isObjectLiteralExpression(value)
      || value.properties.some(prop => ts.isSpreadAssignment(prop) || !propertyName(prop.name) || ['mixins', 'extends'].includes(propertyName(prop.name)!))) {
      mode = 'unknown'
      return
    }
    const inherit = value.properties.filter(prop => propertyName(prop.name) === 'inheritAttrs')
    if (inherit.length) {
      const property = inherit[inherit.length - 1]
      const flag = ts.isPropertyAssignment(property) ? unwrap(property.initializer) : undefined
      mode = flag?.kind === ts.SyntaxKind.TrueKeyword ? 'enabled' : flag?.kind === ts.SyntaxKind.FalseKeyword ? 'disabled' : 'unknown'
    }
  }
  const normal = module.units.find(unit => unit.offset === module.descriptor?.script?.loc.start.offset)
  if (normal) {
    const exported = module.exports.get('default')
    if (exported) {
      if (ts.isExportAssignment(exported.node))
        options(exported.node.expression, normal)
      else
        mode = 'unknown'
    }
  }
  const setup = module.units.find(unit => unit.offset === module.descriptor?.scriptSetup?.loc.start.offset)
  if (setup) {
    const localMacro = declarations(setup.ast.statements).includes('defineOptions')
    for (const statement of setup.ast.statements) {
      const call = ts.isExpressionStatement(statement) ? unwrap(statement.expression) : undefined
      if (call && ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === 'defineOptions') {
        if (localMacro || call.arguments.length !== 1) {
          mode = 'unknown'
          evidence.push(nodeRange(setup, call))
        }
        else {
          options(call.arguments[0], setup)
        }
      }
    }
  }
  return { mode, evidence }
}

function names(binding: ts.BindingName): string[] {
  return ts.isIdentifier(binding)
    ? [binding.text]
    : binding.elements.flatMap(element =>
        ts.isOmittedExpression(element) ? [] : names(element.name),
      )
}

function declarations(statements: readonly ts.Statement[]) {
  return statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement))
      return statement.declarationList.declarations.flatMap(declaration => names(declaration.name))
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name)
      return [statement.name.text]
    if (ts.isImportDeclaration(statement) && statement.importClause) {
      const clause = statement.importClause
      const bindings = clause.namedBindings
      return [
        ...clause.name ? [clause.name.text] : [],
        ...bindings ? ts.isNamespaceImport(bindings) ? [bindings.name.text] : bindings.elements.map(element => element.name.text) : [],
      ]
    }
    return []
  })
}

/** Resolve only script-setup bindings whose runtime identity is proven by Vue imports. */
export function collectAttrsBindings(module: Candidate['module'], graph: ModuleGraph, project: Project) {
  const offset = module.descriptor?.scriptSetup?.loc.start.offset
  const unit = module.units.find(unit => unit.offset === offset)
  const bindings = new Map<string, AttrsBinding>()
  const topLevel = new Map<string, number>()
  if (!unit)
    return { bindings, topLevel }
  for (const name of declarations(unit.ast.statements))
    topLevel.set(name, (topLevel.get(name) ?? 0) + 1)
  const vue = ts.resolveModuleName('vue', module.file, project.configuration(module.file).options, project.host.sys).resolvedModule
  const officialVue = vue?.packageId?.name === 'vue'
    || (!!vue && /[\\/]node_modules[\\/]vue[\\/]/.test(vue.resolvedFileName))
  const origins = new Map<string, string>()

  for (const statement of unit.ast.statements) {
    if (!ts.isVariableStatement(statement))
      continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer || topLevel.get(declaration.name.text) !== 1)
        continue
      const name = declaration.name.text
      const value = unwrap(declaration.initializer)
      const source = nodeRange(unit, declaration)
      let binding: AttrsBinding | undefined
      if (officialVue && ts.isCallExpression(value) && !value.arguments.length) {
        const imported = graph.importedBinding(module, value.expression)
        const root = ts.isIdentifier(value.expression)
          ? value.expression.text
          : ts.isPropertyAccessExpression(value.expression) && ts.isIdentifier(value.expression.expression)
            ? value.expression.expression.text
            : undefined
        if (imported?.specifier === 'vue' && imported.name === 'useAttrs'
          && imported.unit.offset === offset && root && topLevel.get(root) === 1) {
          binding = { confirmed: true, evidence: [imported.source, source] }
        }
      }
      else if (ts.isIdentifier(value) && bindings.has(value.text)) {
        const parent = bindings.get(value.text)!
        binding = { ...parent, evidence: [...parent.evidence, source] }
        origins.set(name, value.text)
      }
      if (binding) {
        if (!(statement.declarationList.flags & ts.NodeFlags.Const)) {
          binding.confirmed = false
          binding.reason = `${name} is a mutable useAttrs binding; its runtime identity was not assumed.`
        }
        bindings.set(name, binding)
      }
    }
  }

  const scopes = new WeakMap<ts.Node, Set<string>>()
  function scopeNames(node: ts.Node) {
    let found = scopes.get(node)
    if (found)
      return found
    found = new Set<string>()
    if (ts.isBlock(node))
      declarations(node.statements).forEach(name => found!.add(name))
    if (ts.isCatchClause(node) && node.variableDeclaration)
      names(node.variableDeclaration.name).forEach(name => found!.add(name))
    if ((ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node))
      && node.initializer && ts.isVariableDeclarationList(node.initializer)) {
      node.initializer.declarations.flatMap(declaration => names(declaration.name)).forEach(name => found!.add(name))
    }
    if (ts.isFunctionLike(node)) {
      node.parameters.flatMap(parameter => names(parameter.name)).forEach(name => found!.add(name))
      if ((ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) && node.name)
        found.add(node.name.text)
      function hoisted(child: ts.Node) {
        if (ts.isFunctionLike(child))
          return
        if (ts.isVariableDeclarationList(child) && !(child.flags & ts.NodeFlags.BlockScoped))
          child.declarations.flatMap(declaration => names(declaration.name)).forEach(name => found!.add(name))
        child.forEachChild(hoisted)
      }
      if ('body' in node && node.body)
        hoisted(node.body as ts.Node)
    }
    scopes.set(node, found)
    return found
  }
  function origin(name: string): string {
    return origins.has(name) ? origin(origins.get(name)!) : name
  }
  function invalidate(expression: ts.Expression, memberWrite = false) {
    const value = unwrap(expression)
    if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
      invalidate(value.expression, true)
      return
    }
    if (ts.isArrayLiteralExpression(value)) {
      value.elements.forEach(element => !ts.isOmittedExpression(element) && invalidate(ts.isSpreadElement(element) ? element.expression : element))
      return
    }
    if (ts.isObjectLiteralExpression(value)) {
      for (const property of value.properties) {
        if (ts.isPropertyAssignment(property))
          invalidate(property.initializer)
        if (ts.isShorthandPropertyAssignment(property))
          invalidate(property.name)
        if (ts.isSpreadAssignment(property))
          invalidate(property.expression)
      }
      return
    }
    if (!ts.isIdentifier(value) || !bindings.has(value.text))
      return
    for (let parent = value.parent; parent && parent !== unit!.ast; parent = parent.parent) {
      if (scopeNames(parent).has(value.text))
        return
    }
    const affected = memberWrite ? [...bindings.keys()].filter(name => origin(name) === origin(value.text)) : [value.text]
    for (const name of affected) {
      const binding = bindings.get(name)!
      binding.confirmed = false
      binding.reason = `${value.text} is written after its useAttrs declaration; forwarding cannot be confirmed.`
      binding.evidence.push(nodeRange(unit!, expression))
    }
  }
  walk(unit.ast, (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment)
      invalidate(node.left)
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)) {
      invalidate(node.operand)
    }
    if (ts.isDeleteExpression(node))
      invalidate(node.expression)
    if ((ts.isForInStatement(node) || ts.isForOfStatement(node)) && !ts.isVariableDeclarationList(node.initializer))
      invalidate(node.initializer)
  })
  for (const [name, parent] of origins) {
    if (!bindings.get(parent)!.confirmed) {
      const binding = bindings.get(name)!
      binding.confirmed = false
      binding.reason = `The useAttrs origin of ${name} is not stable: ${bindings.get(parent)!.reason}`
    }
  }
  return { bindings, topLevel }
}

export function attrsExpressionName(expression: string) {
  const source = ts.createSourceFile('attrs-expression.ts', `(${expression})`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const statement = source.statements.length === 1 ? source.statements[0] : undefined
  const value = statement && ts.isExpressionStatement(statement) ? unwrap(statement.expression) : undefined
  return value && ts.isIdentifier(value) ? value.text : undefined
}

/** Vue already parses v-for boundaries; TypeScript reads only the binding pattern. */
export function templateBindingNames(pattern: string) {
  const source = ts.createSourceFile('attrs-binding.ts', `(${pattern}) => undefined`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  let invalid = false
  walk(source, (node) => {
    invalid ||= !!(node.flags & ts.NodeFlags.ThisNodeHasError)
  })
  const statement = source.statements[0]
  if (invalid || source.statements.length !== 1 || !statement || !ts.isExpressionStatement(statement) || !ts.isArrowFunction(statement.expression))
    return undefined
  return statement.expression.parameters.flatMap(parameter => names(parameter.name))
}
