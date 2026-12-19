export type AttachProblemStatus = 400 | 401 | 403 | 500;

export interface ProblemDetail {
  readonly type: string;
  readonly title: string;
  readonly status: AttachProblemStatus;
  readonly detail: string;
  readonly instance?: string;
}

const STATUS_TITLES: Record<AttachProblemStatus, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  500: 'Internal Server Error',
};

export function createProblemDetail(args: {
  readonly status: AttachProblemStatus;
  readonly detail: string;
  readonly instance?: string;
  readonly type?: string;
}): ProblemDetail {
  const base: ProblemDetail = {
    type: args.type ?? 'about:blank',
    title: STATUS_TITLES[args.status],
    status: args.status,
    detail: args.detail,
  };
  return args.instance !== undefined ? { ...base, instance: args.instance } : base;
}

export class DomainHttpError extends Error {
  readonly problem: ProblemDetail;

  constructor(args: {
    readonly status: AttachProblemStatus;
    readonly detail: string;
    readonly instance?: string;
  }) {
    super(args.detail);
    this.name = 'DomainHttpError';
    this.problem = createProblemDetail(args);
  }
}
