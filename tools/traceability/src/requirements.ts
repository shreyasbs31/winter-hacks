export type Tier = 'P0' | 'P1' | 'P2';

export interface Requirement {
  readonly id: string;
  /** Set for FR and EC rows; NFR rows carry no tier. */
  readonly tier: Tier | null;
  /** FR rows carry an acceptance criterion; those are what TD 21 traceability counts. */
  readonly hasCriterion: boolean;
}

export const ID_PATTERN = /FR-[A-Z]{3}-\d{2}|NFR-\d{2}|EC-\d{2}/;
const ROW = new RegExp(`^\\|\\s*(${ID_PATTERN.source})\\s*\\|(.*)\\|\\s*$`);

/** Reads every requirement row (FR, NFR, EC tables) from the PRD markdown. */
export function parseRequirements(prd: string): Map<string, Requirement> {
  const out = new Map<string, Requirement>();
  for (const line of prd.split('\n')) {
    const match = ROW.exec(line);
    if (!match?.[1] || match[2] === undefined) continue;
    const id = match[1];
    const cells = match[2].split('|').map((c) => c.trim());
    const tierCell = cells.find((c): c is Tier => c === 'P0' || c === 'P1' || c === 'P2');
    out.set(id, {
      id,
      tier: tierCell ?? null,
      hasCriterion: id.startsWith('FR-') && tierCell !== undefined,
    });
  }
  return out;
}

/** The requirement IDs a test title starts with, for example `FR-RLY-06, FR-RLY-09 two-way`. */
export function leadingIds(title: string): string[] {
  const lead = new RegExp(`^(?:(${ID_PATTERN.source})[ ,]*)`);
  const ids: string[] = [];
  let rest = title;
  for (let m = lead.exec(rest); m?.[1]; m = lead.exec(rest)) {
    ids.push(m[1]);
    rest = rest.slice(m[0].length);
  }
  return ids;
}
