export type CliErrorCode
  = | "USAGE"
    | "INVALID_OPTION"
    | "MISSING_PLAN_SOURCE"
    | "CONFLICTING_PLAN_SOURCE"
    | "INVALID_PLAN"
    | "MALFORMED_JSON"
    | "NOT_FOUND"
    | "REFERENCE_CONFLICT"
    | "INVALID_STATE"
    | "VALIDATION"
    | "CONFLICT"
    | "REMOTE_ERROR"
    | "IO_ERROR"
    | "CONFIRMATION_REQUIRED"
    | "UNSUPPORTED_COMMAND";

export class CliError extends Error {
  readonly code: CliErrorCode;
  readonly exitCode: number;

  constructor(code: CliErrorCode, message: string, exitCode = 1) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
  }
}
