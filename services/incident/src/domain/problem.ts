export type ProblemStatus = 400 | 401 | 403 | 404 | 409 | 500;

export interface ProblemDetail {
  readonly type: string;
  readonly title: string;
  readonly status: ProblemStatus;
  readonly detail: string;
  readonly instance?: string;
}

const STATUS_TITLES: Record<ProblemStatus, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  500: 'Internal Server Error',
};

export function createProblemDetail(args: {
  readonly status: ProblemStatus;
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
    readonly status: ProblemStatus;
    readonly detail: string;
    readonly instance?: string;
  }) {
    super(args.detail);
    this.name = 'DomainHttpError';
    this.problem = createProblemDetail(args);
  }
}

export function formatValidationIssues(
  issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[],
): string {
  return issues
    .map((issue) => {
      const path = issue.path.map((part) => String(part)).join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
}
