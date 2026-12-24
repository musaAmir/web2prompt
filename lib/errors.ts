/** An error whose message is written for the visitor and is safe to show. */
export class UserFacingError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "UserFacingError";
    this.status = status;
  }
}
