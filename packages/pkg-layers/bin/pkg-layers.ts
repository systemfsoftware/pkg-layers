#!/usr/bin/env bun
import { BunRuntime, BunServices } from '@effect/platform-bun'
import { Console, Data, Effect, Runtime } from 'effect'
import { run } from '../src/index.ts'

class ExitStatus extends Data.TaggedError('ExitStatus')<{ readonly code: number }> {
  override readonly [Runtime.errorExitCode] = this.code
  override readonly [Runtime.errorReported] = false
}

const main = Effect.gen(function*() {
  const result = yield* run({
    argv: process.argv.slice(2),
    cwd: process.cwd(),
    githubActions: process.env.GITHUB_ACTIONS === 'true',
  })
  if (result.stdout !== '') yield* Console.log(result.stdout.trimEnd())
  if (result.stderr !== '') yield* Console.error(result.stderr.trimEnd())
  if (result.exitCode !== 0) return yield* Effect.fail(new ExitStatus({ code: result.exitCode }))
})

BunRuntime.runMain(main.pipe(Effect.provide(BunServices.layer)))
