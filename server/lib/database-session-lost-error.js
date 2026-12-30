// The request is over, but the connection cannot be reused.
export default class DatabaseSessionLostError extends Error {
  constructor(cause, message = cause.message) {
    super(message, { cause });
  }
}
