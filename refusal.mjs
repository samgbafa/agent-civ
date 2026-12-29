/** Something the player should read: an HTTP status and a sentence. */
export class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const refuse = (message, status = 400) => {
  throw new Refusal(status, message);
};
