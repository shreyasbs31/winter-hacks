/** A conditional `ver` or `seq` write lost to the Sweeper or a retry (TD 7). The batch is re-read. */
export class ConflictError extends Error {
  constructor() {
    super('conditional write lost');
    this.name = 'ConflictError';
  }
}
