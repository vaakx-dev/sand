abstract class ContractError extends Error {
  declare static readonly brand: symbol

  constructor(message?: string, options?: ErrorOptions) {
    super(message, options)
    Object.defineProperty(this, new.target.brand, { value: true })
  }

  static override [Symbol.hasInstance](value: unknown) {
    if (!Object.hasOwn(this, 'brand')) return super[Symbol.hasInstance](value)
    return value instanceof Error && this.brand in value
  }
}

export { ContractError }
