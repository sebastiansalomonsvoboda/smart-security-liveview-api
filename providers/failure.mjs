// Public diagnostics carry only a fixed code and an optional HTTP status.
export class ProviderFailure extends Error {
  constructor(code, upstreamStatus) {
    super(code);
    this.code = code;
    this.upstreamStatus = upstreamStatus;
  }
}
