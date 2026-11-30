import { Gherkin, Given, it, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { Environment, fixtures } from './__fixtures__/environment.ts'
import { run } from 'pkg-layers'

const Feature = makeFeature({ it })

const EXIT_ROWS = [
  { outcome: 'a passing tree', argv: ['check', '--root', `${fixtures}/layered-tree`], status: 0 },
  { outcome: 'a refused tree', argv: ['check', '--root', `${fixtures}/forbidden-edge`], status: 1 },
  { outcome: 'an unreadable package.json', argv: ['check', '--root', `${fixtures}/manifest-refused`], status: 1 },
  { outcome: 'an unknown check flag', argv: ['check', '--nope'], status: 2 },
  { outcome: 'a --root that is not a directory', argv: ['check', '--root', `${fixtures}/no-such-tree`], status: 2 },
  { outcome: 'a printed map', argv: ['list', '--root', `${fixtures}/layered-tree`], status: 0 },
  { outcome: 'a printed JSON map', argv: ['list', '--json', '--root', `${fixtures}/layered-tree`], status: 0 },
  { outcome: 'an undecodable map', argv: ['list', '--root', `${fixtures}/map-refused`], status: 1 },
  { outcome: 'an unknown list flag', argv: ['list', '--bogus'], status: 2 },
  { outcome: 'an unknown subcommand', argv: ['frob'], status: 2 },
] as const

Feature('Exit status of the command line')
  .live('reads the fixture trees from the real filesystem through the Node layers')
  .withScenarioLayer(Environment)
  .body(({ scenario }) => {
    for (const { outcome, argv, status } of EXIT_ROWS) {
      scenario(
        `Running on ${outcome} exits ${status}`,
        Gherkin.Do.pipe(
        Given('the fixture trees are available')('fixtures', () => Effect.succeed(fixtures)),
          When(`the command runs on ${outcome}`)('result', () => run({ argv, cwd: fixtures, githubActions: false })),
          Then(`the exit status is ${status}`)((s, expect) =>
            expect(s.result.exitCode).toBe(status)
          ),
        ),
      )
    }
  })
