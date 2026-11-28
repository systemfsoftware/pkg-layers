import { NodeFileSystem } from '@effect/platform-node-shared'
import { Effect, Layer, Path } from 'effect'
import { describe, expect, it } from 'vitest'
import { passLines, runCheck } from '../src/cli.ts'

const tree = new URL('./__fixtures__/layered-tree', import.meta.url).pathname

const withLiveFs = <A, E>(effect: Effect.Effect<A, E, import('effect').FileSystem.FileSystem | Path.Path>) =>
  Effect.runPromise(Effect.provide(effect, Layer.mergeAll(NodeFileSystem.layer, Path.layer)))

describe('Accepting a layered tree', () => {
  it('passes and reports a cross-layer devDependency as reported only', async () => {
    const decision = await withLiveFs(runCheck(tree))
    expect(passLines(decision)).toEqual([
      'core (1)',
      '  @f/core',
      'harness (1)',
      '  @f/harness',
      'spec-trace (0)',
      'extracted (0)',
      'frontend (1)',
      '  @f/app',
      'devDependencies across layers, reported only (1)',
      '  @f/core (core) -> @f/harness (harness)',
      'pkg-layers: 3 mapped packages, 3 present, each present package in exactly one of 5 layers; no forbidden edge',
    ])
  })
})
