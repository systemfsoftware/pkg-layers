import { Result, Schema } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { decide, type Decision } from '../src/layers/check.ts'
import {
  acceptsDoc,
  type Edge,
  Finding,
  type Manifest,
  ManifestDoc,
  type PkgLayersDoc,
  toManifest,
  unknownLayerRefs,
} from '../src/layers/config.schema.ts'

const LAYERS = ['core', 'harness', 'spec-trace', 'extracted', 'frontend'] as const

const decodeManifest = (input: object) => Result.getOrThrow(Schema.decodeUnknownResult(ManifestDoc)(input))

const pkg = (
  name: string,
  fields: Partial<{ dependencies: Record<string, string>; peerDependencies: Record<string, string>; devDependencies: Record<string, string> }> = {},
): Manifest =>
  toManifest({
    path: `packages/${name}/package.json`,
    doc: decodeManifest({ name, version: '0.0.0', ...fields }),
  })

const edge = (to: string, field: Edge['field'] = 'dependencies'): Edge => ({ key: to, to, field })

const config = (
  layers: readonly string[],
  forbid: PkgLayersDoc['forbid'],
  packages: Record<string, string>,
): PkgLayersDoc => ({
  layers: Object.fromEntries(layers.map((layer) => [layer, {}])),
  forbid,
  packages,
})

const findingKey = (finding: Finding): string =>
  Result.getOrThrow(Schema.encodeUnknownResult(Schema.fromJsonString(Finding))(finding))

const keysOf = (decision: Decision): readonly string[] => decision.findings.map(findingKey).toSorted()

const forbiddenKey = (fromLayer: string, toLayer: string, path: readonly string[], fields: readonly Edge['field'][]) =>
  findingKey({ _tag: 'ForbiddenEdge', fromLayer, toLayer, path: [...path], fields: [...fields] })

const source = '@t/source'
const target = '@t/target'
const mid = '@t/mid'

describe('∀ pair of distinct layers, one direct edge yields exactly the rule refusal', () => {
  it('matches the config rule table', () => {
    fc.assert(
      fc.property(fc.constantFrom(...LAYERS), fc.constantFrom(...LAYERS), (from, to) => {
        fc.pre(from !== to)
        const doc = config([from, to], [{ from, to: [to] }], { [source]: from, [target]: to })
        const manifests = [pkg(source, { dependencies: { [target]: 'workspace:^' } }), pkg(target)]
        const decision = decide({ config: doc, manifests, refused: [] })
        expect(keysOf(decision)).toEqual([forbiddenKey(from, to, [source, target], ['dependencies'])])
      }),
      { numRuns: 60 },
    )
  })
})

describe('∀ non-core layer, the core closure refuses the chain into it', () => {
  it('reports both the direct leaf and the transitive hop', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...LAYERS.filter((layer) => layer !== 'core')),
        fc.constantFrom<Edge['field']>('dependencies', 'optionalDependencies', 'peerDependencies'),
        fc.constantFrom<Edge['field']>('dependencies', 'optionalDependencies', 'peerDependencies'),
        (layer, first, second) => {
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
          const decision = decide({ config: doc, manifests, refused: [] })
          expect(keysOf(decision)).toEqual(
            [
              forbiddenKey('core', layer, [mid, target], [second]),
              forbiddenKey('core', layer, [source, mid, target], [first, second]),
            ].toSorted(),
          )
        },
      ),
      { numRuns: 60 },
    )
  })
})

describe('∀ from-layer, a * target forbids every other layer', () => {
  it('refuses a direct edge to any other layer', () => {
    fc.assert(
      fc.property(fc.constantFrom(...LAYERS), fc.constantFrom(...LAYERS), (from, to) => {
        fc.pre(from !== to)
        const doc = config([from, to], [{ from, to: '*' }], { [source]: from, [target]: to })
        const decision = decide({
          config: doc,
          manifests: [pkg(source, { dependencies: { [target]: 'workspace:^' } }), pkg(target)],
          refused: [],
        })
        expect(keysOf(decision)).toEqual([forbiddenKey(from, to, [source, target], ['dependencies'])])
      }),
      { numRuns: 60 },
    )
  })
})

const coreLayer = (allowMissing: boolean): PkgLayersDoc['layers'] => ({
  core: allowMissing ? { allowMissing: true } : {},
})

const expectedGoneTags = (allowMissing: boolean): readonly string[] => (allowMissing ? [] : ['MissingPackage'])

describe('∀ layer, allowMissing decides whether an absent package is a finding', () => {
  it('reports MissingPackage only when allowMissing is not true', () => {
    fc.assert(
      fc.property(fc.boolean(), (allowMissing) => {
        const doc: PkgLayersDoc = {
          layers: coreLayer(allowMissing),
          forbid: [],
          packages: { '@f/gone': 'core' },
        }
        const decision = decide({ config: doc, manifests: [], refused: [] })
        expect(decision.findings.map((finding) => finding._tag)).toEqual(expectedGoneTags(allowMissing))
      }),
      { numRuns: 5 },
    )
  })
})

describe('∀ document, unknownLayerRefs names exactly the undeclared layers', () => {
  it('finds every reference outside the layers record', () => {
    fc.assert(
      fc.property(fc.constantFrom(...LAYERS), fc.constantFrom(...LAYERS), (declared, referenced) => {
        fc.pre(declared !== referenced)
        const doc = config([declared], [], { '@f/x': referenced })
        expect(unknownLayerRefs(doc)).toEqual([referenced])
      }),
      { numRuns: 60 },
    )
  })
})

describe('∀ layer document, acceptsDoc agrees with the exact key set', () => {
  const valid = (layers: readonly string[]) => ({
    layers: Object.fromEntries(layers.map((layer) => [layer, {}])),
    forbid: [],
    packages: {},
  })

  it('accepts a well-formed document and rejects any extra top-level key', () => {
    fc.assert(
      fc.property(fc.constantFrom(...LAYERS), (layer) => {
        expect(acceptsDoc(valid([layer]))._tag).toBe('Success')
        const withExtra = { ...valid([layer]), tooling: {} }
        expect(acceptsDoc(withExtra)._tag).toBe('Failure')
      }),
      { numRuns: 20 },
    )
  })
})

describe('npm alias resolution', () => {
  it('maps an aliased specifier to its installed package', () => {
    const manifest = toManifest({
      path: 'packages/x/package.json',
      doc: decodeManifest({ name: '@f/x', version: '0.0.0', dependencies: { alias: 'npm:@f/real@^1' } }),
    })
    expect(manifest.packed).toEqual([{ key: 'alias', to: '@f/real', field: 'dependencies' }])
  })
})
