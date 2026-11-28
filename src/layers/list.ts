import type { PkgLayersDoc } from './config.schema.ts'

export interface Assignment {
  readonly package: string
  readonly category: string
}

export const assignments = (config: PkgLayersDoc): readonly Assignment[] =>
  Object.keys(config.layers).flatMap((category) =>
    Object.entries(config.packages)
      .filter(([, assigned]) => assigned === category)
      .map(([name]) => name)
      .toSorted()
      .map((name) => ({ package: name, category }))
  )
