import { NodeFileSystem } from '@effect/platform-node-shared'
import { Effect, type FileSystem, Path } from 'effect'
import { describe, expect, it } from 'vitest'
import { failureLines, runCheck } from '../src/cli.ts'

const fixtures = new URL('./__fixtures__', import.meta.url).pathname

const withLiveFs = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
  Effect.runPromise(Effect.provide(effect, [NodeFileSystem.layer, Path.layer]))

const ROWS = [
  { tree: 'map-refused', tag: 'MapRefused', fragment: 'pkg-layers.json' },
  { tree: 'unknown-layer', tag: 'MapRefused', fragment: "unknown layer(s) referenced: nowhere" },
  { tree: 'manifest-refused', tag: 'ManifestRefused', fragment: 'packages/broken/package.json' },
  { tree: 'workspaces-refused', tag: 'WorkspacesRefused', fragment: "'workspaces' is neither" },
  { tree: 'duplicate-manifest', tag: 'DuplicateManifest', fragment: 'is declared by both' },
  { tree: 'missing-package', tag: 'MissingPackage', fragment: 'no workspace manifest declares it' },
  { tree: 'unmapped-package', tag: 'UnmappedPackage', fragment: 'is not in pkg-layers.json' },
  { tree: 'forbidden-edge', tag: 'ForbiddenEdge', fragment: 'core @f/source reaches harness @f/target' },
  {
    tree: 'forbidden-edge-transitive',
    tag: 'ForbiddenEdge',
    fragment: '@f/source -[dependencies]-> @f/mid -[peerDependencies]-> @f/target',
  },
  { tree: 'forbid-star', tag: 'ForbiddenEdge', fragment: 'a @f/a reaches b @f/b' },
] as const

describe('Refusing known-bad layer trees', () => {
  it.each(ROWS)('refuses $tree naming the $tag rule', async ({ tree, tag, fragment }) => {
    const report = await withLiveFs(
      runCheck(`${fixtures}/${tree}`).pipe(
        Effect.match({
          onFailure: (refused) => failureLines({ findings: refused.findings, githubActions: false }),
          onSuccess: () => [],
        }),
      ),
    )
    const text = report.join('\n')
    expect(text).toContain(`${tag}:`)
    expect(text).toContain(fragment)
  })

  it('renders GitHub Actions annotations only when asked', async () => {
    const findings = await withLiveFs(
      runCheck(`${fixtures}/forbidden-edge`).pipe(
        Effect.match({ onFailure: (refused) => refused.findings, onSuccess: () => [] }),
      ),
    )
    expect(failureLines({ findings, githubActions: true })[0]).toContain('::error title=pkg-layers-ForbiddenEdge::')
    expect(failureLines({ findings, githubActions: false })[0]).toContain('ForbiddenEdge:')
  })
})

describe('Accepting an allowMissing layer', () => {
  it('passes when a mapped package has no manifest in an allowMissing layer', async () => {
    const decision = await withLiveFs(runCheck(`${fixtures}/allow-missing`))
    expect(decision.present).toBe(1)
    expect(decision.findings).toEqual([])
  })
})

describe('Discovering workspace members', () => {
  it('reads the packages globs from a root package.json workspaces list', async () => {
    const decision = await withLiveFs(runCheck(`${fixtures}/package-json-workspaces`))
    expect(decision.present).toBe(1)
    expect(decision.findings).toEqual([])
  })
})
