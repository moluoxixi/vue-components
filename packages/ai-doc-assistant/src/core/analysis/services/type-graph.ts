import type { SourceRange, TypeDefinition, TypeParameter, TypeReference, TypeShape, TypeUse } from '../schemas/manifest'
import type { ProjectSystem } from './project-files'
import ts from 'typescript'
import { byName } from './project-files'

type DefinitionNode = ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration | ts.ClassDeclaration
type TypeAnnotation = ts.TypeNode | ts.ExpressionWithTypeArguments

function declaration(node: ts.Declaration): node is DefinitionNode {
  return ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)
    || ts.isEnumDeclaration(node) || ts.isClassDeclaration(node)
}

function uniqueReferences(references: TypeReference[]) {
  return Array.from(new Map(references.map(ref => [ref.id ?? `${ref.kind}:${ref.source?.path}:${ref.name}`, ref])).values())
    .sort((a, b) => byName(a.id ?? a.name, b.id ?? b.name))
}

export function createTypeGraph(checker: ts.TypeChecker, host: ProjectSystem) {
  const types = new Map<string, TypeDefinition>()
  const inProgress = new Set<string>()
  const format = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope
  const unresolved = new Set<string>()
  const limited = new Set<TypeUse>()

  function location(node: ts.Node): SourceRange | undefined {
    const file = node.getSourceFile()
    const source = host.sourceFile(file.fileName)
    if (!source)
      return undefined
    const start = node.getStart(file)
    const text = node.getText(file)
    if (source.text.slice(start, start + text.length) === text)
      return source.range(start, start + text.length)
    if (file.fileName.endsWith('.vue') && text) {
      const first = source.text.indexOf(text)
      if (first >= 0 && !source.text.includes(text, first + 1))
        return source.range(first, first + text.length)
    }
  }

  function description(symbol: ts.Symbol | undefined) {
    return symbol ? ts.displayPartsToString(symbol.getDocumentationComment(checker)) || null : null
  }

  function reference(symbol: ts.Symbol | undefined): TypeReference | undefined {
    if (!symbol || symbol.name.startsWith('__'))
      return undefined
    if (symbol.flags & ts.SymbolFlags.Alias) {
      const target = checker.getAliasedSymbol(symbol)
      if (target.name === 'unknown' && !target.declarations?.length) {
        unresolved.add(symbol.name)
        return { kind: 'unresolved', name: symbol.name }
      }
      symbol = target
    }
    const node = symbol.declarations?.find(declaration)
    if (!node)
      return undefined
    const source = location(node)
    if (!source || /(?:^|\/)node_modules\//.test(source.path))
      return { kind: 'external', name: symbol.name, ...(source && { source }) }
    const namespace: string[] = []
    for (let current = node.parent; current; current = current.parent) {
      if (ts.isModuleDeclaration(current))
        namespace.unshift(current.name.text)
    }
    const name = [...namespace, symbol.name].join('.')
    const siblings = node.parent && 'statements' in node.parent ? node.parent.statements : undefined
    const id = `${source.path}#${name}${!siblings && namespace.length === 0 ? `@${source.start.offset}` : ''}`
    if (!types.has(id) && !inProgress.has(id)) {
      inProgress.add(id)
      try {
        const typeParameters = 'typeParameters' in node ? (node.typeParameters ?? []).map(parameter) : []
        const inheritance = 'heritageClauses' in node
          ? node.heritageClauses?.filter(clause => clause.token === ts.SyntaxKind.ExtendsKeyword).flatMap(clause => clause.types.map(annotated)) ?? []
          : []
        const members: readonly (ts.TypeElement | ts.ClassElement | ts.EnumMember)[] = ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)
          ? node.type.members
          : 'members' in node ? node.members : []
        const fields = Array.from(members).flatMap((member) => {
          if (!member.name)
            return []
          const fieldSource = location(member)
          if (!fieldSource)
            return []
          const fieldSymbol = checker.getSymbolAtLocation(member.name)
          const typeNode = ts.isPropertySignature(member) || ts.isPropertyDeclaration(member)
            || ts.isMethodSignature(member) || ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member)
            ? member.type
            : undefined
          return [{
            name: fieldSymbol?.name ?? member.name.getText(),
            optional: 'questionToken' in member && !!member.questionToken,
            description: description(fieldSymbol),
            type: use(checker.getTypeAtLocation(member), typeNode),
            source: fieldSource,
          }]
        })
        const dependencies = [
          ...fields.flatMap(field => field.type.references),
          ...inheritance.flatMap(type => type.references),
          ...typeParameters.flatMap(item => [...item.constraint?.references ?? [], ...item.default?.references ?? []]),
          // Call, construct and index signatures have no named field. Their authored
          // references still belong to the definition, even when inline shapes stop.
          ...ts.isTypeAliasDeclaration(node)
            ? annotationReferences(node.type)
            : ts.isInterfaceDeclaration(node) ? annotationReferences(node) : [],
        ]
        types.set(id, {
          id,
          name: symbol.name,
          source,
          raw: node.getText(),
          description: description(symbol),
          kind: ts.isTypeAliasDeclaration(node)
            ? 'alias'
            : ts.isInterfaceDeclaration(node)
              ? 'interface'
              : ts.isClassDeclaration(node) ? 'class' : 'enum',
          typeParameters,
          extends: inheritance,
          fields,
          references: uniqueReferences(dependencies),
        })
      }
      finally {
        inProgress.delete(id)
      }
    }
    return { kind: 'project', name: symbol.name, id, source }
  }

  function annotationReferences(node: ts.Node) {
    const found: TypeReference[] = []
    const generatedAliases = new Set<ts.Symbol>()
    function visit(child: ts.Node) {
      const name = ts.isTypeReferenceNode(child)
        ? child.typeName
        : ts.isExpressionWithTypeArguments(child)
          ? child.expression
          : ts.isImportTypeNode(child) ? child.qualifier : undefined
      if (name) {
        const symbol = checker.getSymbolAtLocation(name)
        if (symbol && symbol.name.startsWith('__VLS_') && !generatedAliases.has(symbol)) {
          generatedAliases.add(symbol)
          for (const declaration of symbol.declarations ?? []) {
            if (declaration.getSourceFile().fileName.endsWith('.vue') && ts.isTypeAliasDeclaration(declaration))
              visit(declaration.type)
          }
        }
        const resolved = reference(symbol)
        if (resolved)
          found.push(resolved)
        if (!symbol) {
          unresolved.add(name.getText())
          found.push({ kind: 'unresolved', name: name.getText() })
        }
      }
      child.forEachChild(visit)
    }
    visit(node)
    return found
  }

  function use(value: ts.Type | undefined, annotation?: TypeAnnotation, raw = annotation?.getText() ?? null, fallback = 'unknown'): TypeUse {
    const refs: TypeReference[] = annotation ? annotationReferences(annotation) : []
    let remaining = 250
    let truncated = false
    function shape(type: ts.Type, depth: number, seen: Set<ts.Type>): TypeShape {
      const text = checker.typeToString(type, annotation, format)
      if (type.flags & ts.TypeFlags.Any) {
        if ((type as ts.Type & { intrinsicName?: string }).intrinsicName === 'error')
          unresolved.add(raw ?? text)
        return { kind: 'any', text }
      }
      if (type.flags & ts.TypeFlags.Unknown)
        return { kind: 'unknown', text }
      const symbol = type.aliasSymbol ?? type.getSymbol()
      const resolved = reference(symbol)
      if (resolved)
        refs.push(resolved)
      let kind: TypeShape['kind'] = 'other'
      let children: readonly ts.Type[] = type.aliasTypeArguments ?? []
      if (type.isUnionOrIntersection()) {
        kind = type.isUnion() ? 'union' : 'intersection'
        children = type.types
      }
      else if (checker.isTupleType(type) || checker.isArrayType(type)) {
        kind = checker.isTupleType(type) ? 'tuple' : 'array'
        children = checker.getTypeArguments(type as ts.TypeReference)
      }
      else if (type.flags & ts.TypeFlags.TypeParameter) {
        kind = 'parameter'
      }
      else if (type.isLiteral() || type.flags & ts.TypeFlags.BooleanLiteral) {
        kind = 'literal'
      }
      else if (type.flags & (ts.TypeFlags.String | ts.TypeFlags.Number | ts.TypeFlags.Boolean | ts.TypeFlags.BigInt
        | ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Never | ts.TypeFlags.ESSymbolLike)) {
        kind = 'primitive'
      }
      else if (resolved) {
        kind = 'reference'
        if (type.flags & ts.TypeFlags.Object && (type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference)
          children = type.aliasTypeArguments ?? checker.getTypeArguments(type as ts.TypeReference)
      }
      else if (type.getCallSignatures().length) {
        kind = 'function'
      }
      else if (type.flags & ts.TypeFlags.Object) {
        kind = 'object'
      }
      const result: TypeShape = { kind, text }
      if (seen.has(type))
        return result
      if (depth >= 6 || --remaining < 0) {
        truncated ||= children.length > 0 || kind === 'object' || kind === 'function'
        return result
      }
      const next = new Set(seen).add(type)
      if (children.length)
        result.members = children.map(child => shape(child, depth + 1, next))
      if (kind === 'object') {
        const properties = type.getProperties()
        truncated ||= properties.length > 40
        result.fields = properties.slice(0, 40).map(field => ({
          name: field.name,
          optional: !!(field.flags & ts.SymbolFlags.Optional),
          type: shape(checker.getTypeOfSymbol(field), depth + 1, next),
        }))
      }
      if (kind === 'function') {
        result.members = type.getCallSignatures().flatMap(signature => [
          ...signature.parameters.map(parameter => shape(checker.getTypeOfSymbol(parameter), depth + 1, next)),
          shape(signature.getReturnType(), depth + 1, next),
        ])
      }
      return result
    }
    const result: TypeUse = {
      raw,
      shape: value ? shape(value, 0, new Set()) : { kind: fallback === 'unknown' ? 'unknown' : 'other', text: fallback },
      references: uniqueReferences(refs),
    }
    if (truncated)
      limited.add(result)
    return result
  }

  function annotated(node: TypeAnnotation) {
    return use(checker.getTypeAtLocation(node), node)
  }

  function parameter(node: ts.TypeParameterDeclaration): TypeParameter {
    return {
      name: node.name.text,
      constraint: node.constraint ? annotated(node.constraint) : null,
      default: node.default ? annotated(node.default) : null,
    }
  }

  function signatureParameters(signature: ts.Signature, start = 0) {
    return signature.getParameters().slice(start).map((symbol) => {
      const parameter = symbol.valueDeclaration
      const node = parameter && ts.isParameter(parameter) ? parameter : undefined
      return {
        name: symbol.name.startsWith('__') ? null : symbol.name,
        optional: (!!node && (!!node.questionToken || !!node.initializer)) || !!(symbol.flags & ts.SymbolFlags.Optional),
        rest: !!node?.dotDotDotToken,
        type: use(checker.getTypeOfSymbol(symbol), node?.type),
      }
    })
  }

  function tupleParameters(type: ts.Type) {
    if (!checker.isTupleType(type))
      return undefined
    const tuple = type as ts.TupleTypeReference
    return checker.getTypeArguments(tuple).map((argument, index) => {
      const label = tuple.target.labeledElementDeclarations?.[index]
      const name = label && ts.isIdentifier(label.name) ? label.name.text : null
      return {
        name,
        optional: !!(tuple.target.elementFlags[index] & ts.ElementFlags.Optional),
        rest: !!(tuple.target.elementFlags[index] & ts.ElementFlags.Variable),
        type: use(argument, label?.type),
      }
    })
  }

  return {
    use,
    annotated,
    parameter,
    location,
    signatureParameters,
    tupleParameters,
    captureAnnotation: annotationReferences,
    definitions: () => Array.from(types.values()).sort((a, b) => byName(a.id, b.id)),
    unresolved: () => Array.from(unresolved).sort(byName),
    limited,
  }
}
