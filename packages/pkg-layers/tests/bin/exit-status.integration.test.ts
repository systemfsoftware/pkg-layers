import { NodeChildProcessSpawner, NodeFileSystem } from '@effect/platform-node-shared'
import { Effect, Layer, Path } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { describe, expect, it } from 'vitest'

const bin = new URL('../../bin/pkg-layers.ts', import.meta.url).pathname
const fixtures = new URL('../__fixtures__', import.meta.url).pathname

const ROWS = [
  { outcome: 'a passing tree', args: ['check', '--root', `${fixtures}/layered-tree`], status: 0 },
  { outcome: 'a refused tree', args: ['check', '--root', `${fixtures}/forbidden-edge`], status: 1 },
  { outcome: 'an unreadable package.json', args: ['check', '--root', `${fixtures}/manifest-refused`], status: 1 },
  { outcome: 'an unknown check flag', args: ['check', '--nope'], status: 2 },
  { outcome: 'a --root that is not a directory', args: ['check', '--root', `${fixtures}/no-such-tree`], status: 2 },
  { outcome: 'a printed map', args: ['list', '--root', `${fixtures}/layered-tree`], status: 0 },
  { outcome: 'a printed JSON map', args: ['list', '--json', '--root', `${fixtures}/layered-tree`], status: 0 },
  { outcome: 'an undecodable map', args: ['list', '--root', `${fixtures}/map-refused`], status: 1 },
  { outcome: 'an unknown list flag', args: ['list', '--bogus'], status: 2 },
  { outcome: 'an unknown subcommand', args: ['frob'], status: 2 },
] as const

const SpawnerLayer = NodeChildProcessSpawner.layer.pipe(Layer.provide([NodeFileSystem.layer, Path.layer]))

const runBin = (args: readonly string[]) =>
  Effect.gen(function*() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    return yield* spawner.exitCode(ChildProcess.make('bun', [bin, ...args]))
  }).pipe(Effect.provide(SpawnerLayer), Effect.scoped)

describe('Reporting the outcome through the exit status', () => {
  it.each(ROWS)('exits with the documented status for $outcome', async ({ args, status }) => {
    const code = await Effect.runPromise(runBin(args))
    expect(Number(code)).toBe(status)
  })
})
