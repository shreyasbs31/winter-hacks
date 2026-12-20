const ATTACH_KEY = 'kohra-console-iot-attached';

export interface StoragePort {
  readAttachedIdentity(): string | null;
  writeAttachedIdentity(identityId: string): void;
  clearAttachedIdentity(): void;
}

export function createStorageAdapter(): StoragePort {
  return {
    readAttachedIdentity() {
      try {
        return sessionStorage.getItem(ATTACH_KEY);
      } catch {
        return null;
      }
    },
    writeAttachedIdentity(identityId) {
      try {
        sessionStorage.setItem(ATTACH_KEY, identityId);
      } catch {
        // Session storage can be blocked; attach stays idempotent on the server.
      }
    },
    clearAttachedIdentity() {
      try {
        sessionStorage.removeItem(ATTACH_KEY);
      } catch {
        // Ignore storage failures on sign-out.
      }
    },
  };
}
