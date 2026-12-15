const developmentFolder = /\/(?:tests?|__tests__|__snapshots__|bench|benchmarks?|fixtures?|__fixtures__|docs|examples?)$/i
const testFile = /\.(?:test|spec|bench|benchmark)\.[cm]?[jt]sx?$/i

export const isRuntimeFile = (path: string) => !developmentFolder.test(path) && !testFile.test(path)

export const isCoreInput = (path: string) => path !== 'apps/android' && path !== 'packages/harness' && isRuntimeFile(path)
