export const FIELD_STATES = Object.freeze(["ABSENT", "UNKNOWN", "NOT_APPLICABLE", "INVALID", "VALUE"]);

export class ContractError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ContractError";
    this.code = code;
    this.details = details;
  }
}
