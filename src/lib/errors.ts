/** Error surfaced to API clients using the errorId / errorCode convention. */
export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus = 400
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const ERR = {
  BAD_PARAMETERS: "ERROR_BAD_PARAMETERS",
  KEY_DOES_NOT_EXIST: "ERROR_KEY_DOES_NOT_EXIST",
  KEY_INACTIVE: "ERROR_KEY_INACTIVE",
  TASK_NOT_SUPPORTED: "ERROR_TASK_NOT_SUPPORTED",
  TASKID_INVALID: "ERROR_TASKID_INVALID",
  RATE_LIMITED: "ERROR_RATE_LIMITED",
  NOT_CONFIGURED: "ERROR_NOT_CONFIGURED",
  UPSTREAM: "ERROR_UPSTREAM",
  TIMEOUT: "ERROR_TIMEOUT",
  SOLVER_FAILED: "ERROR_SOLVER_FAILED",
  INTERNAL: "ERROR_INTERNAL",
  UNAUTHORIZED: "ERROR_UNAUTHORIZED",
} as const;
