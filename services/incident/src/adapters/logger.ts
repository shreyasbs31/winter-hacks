export interface LogFields {
  readonly level: 'info' | 'error';
  readonly msg: string;
  readonly stage?: string;
  readonly requestId?: string;
  readonly eventType?: string;
  readonly incidentId?: string;
  readonly clusterId?: string;
  readonly home?: string;
  readonly status?: string;
  readonly statusCode?: number;
  readonly route?: string;
  readonly errorName?: string;
}

export interface ServiceLogger {
  info(fields: Omit<LogFields, 'level'>): void;
  error(fields: Omit<LogFields, 'level'>): void;
}

export function createServiceLogger(sink?: {
  readonly info: (line: string) => void;
  readonly error: (line: string) => void;
}): ServiceLogger {
  const writeInfo = sink?.info ?? ((line: string) => console.info(line));
  const writeError = sink?.error ?? ((line: string) => console.error(line));

  const format = (level: 'info' | 'error', fields: Omit<LogFields, 'level'>): string =>
    JSON.stringify({
      level,
      msg: fields.msg,
      ...(fields.stage !== undefined ? { stage: fields.stage } : {}),
      ...(fields.requestId !== undefined ? { requestId: fields.requestId } : {}),
      ...(fields.eventType !== undefined ? { eventType: fields.eventType } : {}),
      ...(fields.incidentId !== undefined ? { incidentId: fields.incidentId } : {}),
      ...(fields.clusterId !== undefined ? { clusterId: fields.clusterId } : {}),
      ...(fields.home !== undefined ? { home: fields.home } : {}),
      ...(fields.status !== undefined ? { status: fields.status } : {}),
      ...(fields.statusCode !== undefined ? { statusCode: fields.statusCode } : {}),
      ...(fields.route !== undefined ? { route: fields.route } : {}),
      ...(fields.errorName !== undefined ? { errorName: fields.errorName } : {}),
    });

  return {
    info(fields) {
      writeInfo(format('info', fields));
    },
    error(fields) {
      writeError(format('error', fields));
    },
  };
}
