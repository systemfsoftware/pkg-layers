import { Gherkin, Given, it, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { Environment, fixtures } from './__fixtures__/environment.ts'
import { run } from 'pkg-layers'

const Feature = makeFeature({ it })

const REFUSED_TREES = [
  { tree: 'map-refused', tag: 'MapRefused', fragment: 'pkg-layers.json' },
  { tree: 'unknown-layer', tag: 'MapRefused', fragment: 'unknown layer(s) referenced: nowhere' },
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

Feature('Refusing known-bad layer trees')
  .live('reads the fixture trees from the real filesystem through the Node layers')
  .withScenarioLayer(Environment)
  .body(({ scenario }) => {
    for (const { tree, tag, fragment } of REFUSED_TREES) {
      scenario(
        `A ${tree} tree is refused and its finding is named`,
        Gherkin.Do.pipe(
        Given('the fixture trees are available')('fixtures', () => Effect.succeed(fixtures)),
          When(`the check runs on the ${tree} tree`)(
            'result',
            () => run({ argv: ['check', '--root', `${fixtures}/${tree}`], cwd: fixtures, githubActions: false }),
          ),
          Then('it exits 1, names the rule on stderr and carries the offending detail')((s, expect) =>
            expect({
              exitCode: s.result.exitCode,
              named: s.result.stderr.includes(`${tag}:`),
              detail: s.result.stderr.includes(fragment),
            }).toEqual({ exitCode: 1, named: true, detail: true })
          ),
        ),
      )
    }

    scenario(
      'A refused tree is rendered as GitHub annotations when running in Actions',
      Gherkin.Do.pipe(
        Given('the fixture trees are available')('fixtures', () => Effect.succeed(fixtures)),
        When('the check runs on the forbidden-edge tree with GitHub Actions on')(
          'result',
          () => run({ argv: ['check', '--root', `${fixtures}/forbidden-edge`], cwd: fixtures, githubActions: true }),
        ),
        Then('stderr carries the error annotation')((s, expect) =>
          expect(s.result.stderr).toContain('::error title=pkg-layers-ForbiddenEdge::')
        ),
      ),
    )
  })
