import { Array as Arr, Match, Option } from 'effect'
import {
  DuplicateManifest,
  type Edge,
  type Finding,
  ForbiddenEdge,
  type Manifest,
  type ManifestRefused,
  MissingPackage,
  type PkgLayersDoc,
  UnmappedPackage,
} from './config.schema.ts'

export interface LayerRow {
  readonly layer: string
  readonly names: readonly string[]
  readonly absent: readonly string[]
}

export interface DevEdge {
  readonly from: string
  readonly fromLayer: string
  readonly to: string
  readonly toLayer: string
}

export interface Decision {
  readonly findings: readonly Finding[]
  readonly table: readonly LayerRow[]
  readonly devEdges: readonly DevEdge[]
  readonly present: number
}

export interface CheckInput {
  readonly config: PkgLayersDoc
  readonly manifests: readonly Manifest[]
  readonly refused: readonly ManifestRefused[]
}

interface MappedEdge extends Edge {
  readonly toLayer: string
}

interface Trail {
  readonly to: string
  readonly toLayer: string
  readonly path: readonly string[]
  readonly fields: readonly Edge['field'][]
}

type EdgesOf = (name: string) => readonly MappedEdge[]

const ORDER: Record<Finding['_tag'], number> = {
  MapRefused: 0,
  WorkspacesRefused: 1,
  ManifestRefused: 2,
  DuplicateManifest: 3,
  MissingPackage: 4,
  UnmappedPackage: 5,
  ForbiddenEdge: 6,
}

const compare = (a: string, b: string): number => Number(a > b) - Number(a < b)

const repeats = <A extends { readonly name: string }>(items: readonly A[]): readonly (readonly [A, A])[] =>
  Object.values(Arr.groupBy(items, (item) => item.name)).flatMap(([first, ...again]) =>
    again.map((item) => [first, item] as const)
  )

const firstByName = <A extends { readonly name: string }, B>(
  items: readonly A[],
  value: (item: A) => B,
): Map<string, B> => new Map(items.toReversed().map((item) => [item.name, value(item)]))

const lookup = <A>(map: ReadonlyMap<string, A>, key: string): Option.Option<A> => Option.fromUndefinedOr(map.get(key))

const allLayers = (config: PkgLayersDoc): readonly string[] => Object.keys(config.layers)

const allowMissing = (config: PkgLayersDoc, layer: string): boolean => config.layers[layer]?.allowMissing === true

const targetsOf = (config: PkgLayersDoc, rule: PkgLayersDoc['forbid'][number]): ReadonlySet<string> =>
  rule.to === '*'
    ? new Set(allLayers(config).filter((layer) => layer !== rule.from))
    : new Set(rule.to)

const freshSteps = (steps: readonly Trail[], reached: ReadonlySet<string>): readonly Trail[] =>
  Arr.dedupeWith(steps.filter((step) => !reached.has(step.to)), (a, b) => a.to === b.to)

const sameLayerWalk = (
  edgesOf: EdgesOf,
  layer: string,
  frontier: readonly Trail[],
  reached: ReadonlySet<string>,
): readonly Trail[] => {
  const steps = frontier.flatMap((trail) =>
    edgesOf(trail.to).map((edge) => ({
      to: edge.to,
      toLayer: edge.toLayer,
      path: [...trail.path, edge.to],
      fields: [...trail.fields, edge.field],
    }))
  )
  const fresh = freshSteps(steps, reached)
  const next = fresh.filter((step) => step.toLayer === layer)
  const left = fresh.filter((step) => step.toLayer !== layer)
  return next.length === 0
    ? left
    : [...left, ...sameLayerWalk(edgesOf, layer, next, new Set([...reached, ...fresh.map((step) => step.to)]))]
}

const findingKey = (finding: Finding): string =>
  Match.valueTags(finding, {
    MapRefused: (f) => f.path,
    WorkspacesRefused: (f) => f.path,
    ManifestRefused: (f) => f.path,
    DuplicateManifest: (f) => [f.name, ...f.paths].join('\0'),
    MissingPackage: (f) => `${f.layer}\0${f.name}`,
    UnmappedPackage: (f) => f.path,
    ForbiddenEdge: (f) => [f.fromLayer, f.toLayer, ...f.path, ...f.fields].join('\0'),
  })

const byOrder = (a: Finding, b: Finding): number =>
  ORDER[a._tag] - ORDER[b._tag] || compare(findingKey(a), findingKey(b))

const reachFindings = (
  source: string,
  sourceLayer: string,
  config: PkgLayersDoc,
  edgesOf: EdgesOf,
): readonly ForbiddenEdge[] => {
  const found = config.forbid
    .filter((rule) => rule.from === sourceLayer)
    .flatMap((rule) => {
      const targets = targetsOf(config, rule)
      if (rule.transitive === true) {
        return sameLayerWalk(edgesOf, sourceLayer, [{ to: source, toLayer: sourceLayer, path: [source], fields: [] }], new Set([source]))
          .filter((trail) => targets.has(trail.toLayer))
          .map((trail) => ForbiddenEdge.make({ fromLayer: sourceLayer, toLayer: trail.toLayer, path: trail.path, fields: trail.fields }))
      }
      return edgesOf(source)
        .filter((edge) => targets.has(edge.toLayer))
        .map((edge) => ForbiddenEdge.make({ fromLayer: sourceLayer, toLayer: edge.toLayer, path: [source, edge.to], fields: [edge.field] }))
    })
  return Arr.dedupeWith(found, (a, b) => findingKey(a) === findingKey(b))
}

export const decide = ({ config, manifests, refused }: CheckInput): Decision => {
  const layerOf = new Map(Object.entries(config.packages))
  const manifestOf = firstByName(manifests, (manifest) => manifest)
  const edgesOf: EdgesOf = (name) =>
    Option.match(lookup(manifestOf, name), {
      onNone: () => [],
      onSome: (manifest) =>
        manifest.packed.flatMap((edge) =>
          Option.toArray(lookup(layerOf, edge.to)).map((toLayer) => ({ ...edge, toLayer }))
        ),
    })

  const findings: readonly Finding[] = [
    ...refused,
    ...repeats(manifests).map(([first, again]) =>
      DuplicateManifest.make({ name: again.name, paths: [first.path, again.path] })
    ),
    ...[...layerOf]
      .filter(([name, layer]) => !allowMissing(config, layer) && !manifestOf.has(name))
      .map(([name, layer]) => MissingPackage.make({ name, layer })),
    ...manifests
      .filter((manifest) => !layerOf.has(manifest.name))
      .map((manifest) => UnmappedPackage.make({ name: manifest.name, path: manifest.path })),
    ...[...layerOf].flatMap(([source, layer]) => reachFindings(source, layer, config, edgesOf)),
  ]

  const devEdges = [...layerOf]
    .flatMap(([from, fromLayer]) =>
      Option.toArray(lookup(manifestOf, from)).flatMap((manifest) =>
        manifest.dev.flatMap((to) =>
          Option.toArray(lookup(layerOf, to))
            .filter((toLayer) => toLayer !== fromLayer)
            .map((toLayer): DevEdge => ({ from, fromLayer, to, toLayer }))
        )
      )
    )
    .toSorted((a, b) => compare(a.from, b.from) || compare(a.to, b.to))

  return {
    findings: findings.toSorted(byOrder),
    table: allLayers(config).map((layer) => {
      const names = [...new Set(Object.entries(config.packages).filter(([, assigned]) => assigned === layer).map(([name]) => name))].toSorted()
      return { layer, names, absent: names.filter((name) => !manifestOf.has(name)) }
    }),
    devEdges,
    present: manifests.length,
  }
}

if (import.meta.vitest !== void 0) {
  const { Arbitrary, Result, Schema } = await import('effect')
  const { it } = await import('@systemfsoftware/vitest')
  const { Finding, ForbiddenEdge, ManifestDoc, MissingPackage, PkgLayersDoc, acceptsDoc, toManifest, unknownLayerRefs } =
    await import('./config.schema.ts')

  const LAYERS = ['core', 'harness', 'spec-trace', 'extracted', 'frontend']
  const source = '@t/source'
  const target = '@t/target'
  const mid = '@t/mid'

  const decodeManifest = (input: object) => Result.getOrThrow(Schema.decodeUnknownResult(ManifestDoc)(input))
  const pkg = (name: string, fields: Record<string, Record<string, string>> = {}) =>
    toManifest({ path: `packages/${name}/package.json`, doc: decodeManifest({ name, version: '0.0.0', ...fields }) })
  const edge = (to: string, field: Edge['field'] = 'dependencies') => ({
    key: to,
    to,
    field,
  })
  const config = (
    layers: ReadonlyArray<string>,
    forbid: PkgLayersDoc['forbid'],
    packages: Record<string, string>,
  ): PkgLayersDoc => ({
    layers: Object.fromEntries(layers.map((layer) => [layer, {}])),
    forbid,
    packages,
  })
  const findingKey = (finding: Finding): string =>
    Result.getOrThrow(Schema.encodeUnknownResult(Schema.fromJsonString(Finding))(finding))
  const keysOf = (decision: Decision): ReadonlyArray<string> => decision.findings.map(findingKey).toSorted()
  const forbiddenKey = (
    fromLayer: string,
    toLayer: string,
    path: ReadonlyArray<string>,
    fields: ReadonlyArray<Edge['field']>,
  ): string => findingKey(ForbiddenEdge.make({ fromLayer, toLayer, path: [...path], fields: [...fields] }))
  const sameStrings = (left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean =>
    left.length === right.length && left.every((value, index) => value === right[index])

  const expectedGone = (allowMissing: boolean) => (allowMissing ? 0 : 1)
  const coreSpec = (allowMissing: boolean) => (allowMissing ? { allowMissing: true } : {})
  const layerSchema = () => Schema.Literals(LAYERS)
  const distinctPair = () =>
    Arbitrary.filter(
      Arbitrary.all([Arbitrary.schema(layerSchema()), Arbitrary.schema(layerSchema())] as const),
      ([from, to]) => from !== to,
    )
  const nonCoreLayer = () => Schema.Literals(LAYERS.filter((layer) => layer !== 'core'))
  const edgeField = () => Schema.Literals(['dependencies', 'optionalDependencies', 'peerDependencies'])

  it.prop(
    '∀check_DirectEdge_⊨Refused',
    { of: [distinctPair()], subject: decide, runs: 60 },
    (check, [[from, to]]) => {
      const doc = config([from, to], [{ from, to: [to] }], { [source]: from, [target]: to })
      const manifests = [pkg(source, { dependencies: { [target]: 'workspace:^' } }), pkg(target)]
      const decision = check({ config: doc, manifests, refused: [] })
      return sameStrings(keysOf(decision), [forbiddenKey(from, to, [source, target], ['dependencies'])])
    },
  )

  it.prop(
    '∀check_TransitiveCoreHops_⊨Refused',
    { of: [nonCoreLayer(), edgeField(), edgeField()], subject: decide, runs: 60 },
    (check, [layer, first, second]) => {
      const doc = config(['core', layer], [{ from: 'core', to: [layer], transitive: true }], {
        [source]: 'core',
        [mid]: 'core',
        [target]: layer,
      })
      const manifests = [
        { ...pkg(source), packed: [edge(mid, first)] },
        { ...pkg(mid), packed: [edge(target, second)] },
        pkg(target),
      ]
      const decision = check({ config: doc, manifests, refused: [] })
      return sameStrings(
        keysOf(decision),
        [
          forbiddenKey('core', layer, [mid, target], [second]),
          forbiddenKey('core', layer, [source, mid, target], [first, second]),
        ].toSorted(),
      )
    },
  )

  it.prop(
    '∀check_StarWildcard_⊨Refused',
    { of: [distinctPair()], subject: decide, runs: 60 },
    (check, [[from, to]]) => {
      const doc = config([from, to], [{ from, to: '*' }], { [source]: from, [target]: to })
      const decision = check({
        config: doc,
        manifests: [pkg(source, { dependencies: { [target]: 'workspace:^' } }), pkg(target)],
        refused: [],
      })
      return sameStrings(keysOf(decision), [forbiddenKey(from, to, [source, target], ['dependencies'])])
    },
  )

  it.prop(
    '∀check_MissingPackage_⊨ReportedOnce',
    { of: [Schema.Boolean], subject: decide },
    (check, [allowMissing]) => {
      const doc: PkgLayersDoc = {
        layers: { core: coreSpec(allowMissing) },
        forbid: [],
        packages: { '@f/gone': 'core' },
      }
      const decision = check({ config: doc, manifests: [], refused: [] })
      return decision.findings.length === expectedGone(allowMissing) && decision.findings.every(Schema.is(MissingPackage))
    },
  )

  it.prop(
    '∀unknownLayerRefs_UndeclaredLayers_⊨Named',
    { of: [distinctPair()], subject: unknownLayerRefs, runs: 60 },
    (refs, [[declared, referenced]]) => sameStrings(refs(config([declared], [], { '@f/x': referenced })), [referenced]),
  )

  it.prop(
    '∀acceptsDoc_ExtraKey_⊨Refused',
    { of: [Schema.Literals(LAYERS)], subject: acceptsDoc },
    (accepts, [layer]) => {
      const valid = { layers: { [layer]: {} }, forbid: [], packages: {} }
      const accepted = Result.getOrThrow(accepts(valid))
      return [
        Schema.toEquivalence(PkgLayersDoc)(accepted, valid),
        Result.isFailure(accepts({ ...valid, tooling: {} })),
      ].every(Boolean)
    },
  )
}
