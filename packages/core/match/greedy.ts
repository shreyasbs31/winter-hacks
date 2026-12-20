import { config, type KohraConfig, type RoadDir, type RoadTile } from '@kohra/core/contracts';
import { angularDiffDeg } from './geo';
import { encodeGh5 } from './geohash';
import {
  allowedDirsForWay,
  buildRoadMatch,
  createRoadIndexImpl,
  type IndexedWay,
  type RoadIndexData,
  type WayProjection,
} from './index-data';
import { buildLookAheadPathFromData, resolveEntryDirs, trimLookAheadPath } from './path';
import { evaluateStopContextImpl } from './stop-context';
import {
  isInTestArea,
  type GreedyMatcherOptions,
  type LookAheadPath,
  type MatchInput,
  type MatchSnapshot,
  type RoadIndex,
  type RoadMatch,
  type RoadMatcher,
  type TestAreaBox,
} from './index';

interface ScoredCandidate {
  readonly match: RoadMatch;
  readonly cost: number;
}

interface ChallengerState {
  readonly way: number;
  readonly dir: RoadDir;
  readonly count: number;
}

const INITIAL_SNAPSHOT: MatchSnapshot = {
  match: null,
  path: null,
  stopContext: { expected: true, reason: 'off_road' },
  inTestArea: false,
  effectiveCls: null,
  hasTileCoverage: false,
};

export function createGreedyMatcherImpl(options?: GreedyMatcherOptions): RoadMatcher {
  const cfg: KohraConfig = options?.cfg ?? config;
  const testAreas: readonly TestAreaBox[] = options?.testAreas ?? [];
  const testAreasEnabled = options?.testAreasEnabled ?? true;

  let indexState = createRoadIndexImpl(options?.tiles ?? []);
  let heldMatch: RoadMatch | null = null;
  let challenger: ChallengerState | null = null;
  let cachedPath: LookAheadPath | null = null;
  let snapshot: MatchSnapshot = INITIAL_SNAPSHOT;

  const updateTiles = (tiles: readonly RoadTile[]): void => {
    indexState = createRoadIndexImpl(tiles);
    cachedPath = null;
    if (heldMatch && !indexState.data.waysById.has(heldMatch.way)) {
      heldMatch = null;
      challenger = null;
    }
    if (snapshot.match && heldMatch) {
      cachedPath = buildLookAheadPathFromData(indexState.data, heldMatch, cfg).path;
      const stopContext = evaluateStopContextImpl(
        indexState.roadIndex,
        heldMatch,
        snapshot.inTestArea,
        cfg,
      );
      snapshot = {
        ...snapshot,
        match: heldMatch,
        path: cachedPath,
        stopContext,
      };
    } else if (!heldMatch && snapshot.match) {
      snapshot = INITIAL_SNAPSHOT;
    }
  };

  const reset = (): void => {
    heldMatch = null;
    challenger = null;
    cachedPath = null;
    snapshot = INITIAL_SNAPSHOT;
  };

  const matchFix = (input: MatchInput): MatchSnapshot => {
    const { data, roadIndex } = indexState;
    const pos = { lat: input.lat, lon: input.lon };
    const gh5 = encodeGh5(input.lat, input.lon);
    const inTestArea = testAreasEnabled && isInTestArea(pos, testAreas);

    const searchRadiusM = Math.max(
      cfg.match.radiusM,
      cfg.match.radiusAccFactor * Math.max(0, input.accM),
    );
    const wayProjections = data
      .findNearestByWay(pos, searchRadiusM)
      .slice(0, cfg.match.maxCandidates);

    const scored = scoreCandidates(wayProjections, input, heldMatch, data, cfg);

    if (scored.length === 0) {
      heldMatch = null;
      challenger = null;
      cachedPath = null;
      snapshot = {
        match: null,
        path: null,
        stopContext: evaluateStopContextImpl(roadIndex, null, inTestArea, cfg),
        inTestArea,
        effectiveCls: null,
        hasTileCoverage: roadIndex.hasTile(gh5),
      };
      return snapshot;
    }

    const best = findBestCandidate(scored);
    const heldCand = heldMatch ? findHeldCandidate(scored, heldMatch) : null;

    if (!heldMatch || !heldCand) {
      heldMatch = best ? best.match : null;
      challenger = null;
    } else if (best && (best.match.way !== heldMatch.way || best.match.dir !== heldMatch.dir)) {
      if (heldCand.cost - best.cost >= cfg.match.switchMargin) {
        const nextCount =
          challenger && challenger.way === best.match.way && challenger.dir === best.match.dir
            ? challenger.count + 1
            : 1;
        if (nextCount >= cfg.match.switchFixes) {
          heldMatch = best.match;
          challenger = null;
        } else {
          challenger = { way: best.match.way, dir: best.match.dir, count: nextCount };
          heldMatch = heldCand.match;
        }
      } else {
        challenger = null;
        heldMatch = heldCand.match;
      }
    } else {
      challenger = null;
      heldMatch = heldCand.match;
    }

    const path = heldMatch ? resolveLookAheadPath(data, heldMatch, cachedPath, cfg) : null;
    cachedPath = path;

    const effectiveCls = heldMatch ? (inTestArea ? cfg.test.roadClass : heldMatch.cls) : null;
    const stopContext = evaluateStopContextImpl(roadIndex, heldMatch, inTestArea, cfg);

    snapshot = {
      match: heldMatch,
      path,
      stopContext,
      inTestArea,
      effectiveCls,
      // A GPS cell with no tile file still has coverage when a loaded neighbour holds the road.
      hasTileCoverage: roadIndex.hasTile(gh5) || heldMatch !== null,
    };
    return snapshot;
  };

  return {
    updateTiles,
    matchFix,
    current(): MatchSnapshot {
      return snapshot;
    },
    index(): RoadIndex {
      return indexState.roadIndex;
    },
    reset,
  };
}

function scoreCandidates(
  projections: readonly WayProjection[],
  input: MatchInput,
  heldMatch: RoadMatch | null,
  data: RoadIndexData,
  cfg: KohraConfig,
): readonly ScoredCandidate[] {
  const sigma = Math.max(Math.max(0, input.accM), cfg.match.minSigmaM);
  const useHeading =
    input.speedMs > cfg.match.headingMinSpeedMs &&
    input.headingDeg !== null &&
    Number.isFinite(input.headingDeg);
  const linkCosts = heldMatch ? buildLinkCosts(data, heldMatch, cfg) : null;
  const out: ScoredCandidate[] = [];

  for (const proj of projections) {
    const dirs = allowedDirsForWay(proj.way.o);
    for (const dir of dirs) {
      if (heldMatch && proj.way.id === heldMatch.way && dir !== heldMatch.dir && !useHeading) {
        continue;
      }

      let linkTerm = 0;
      if (heldMatch && linkCosts) {
        let linked: boolean;
        if (proj.way.id === heldMatch.way) {
          linkTerm = 0;
          linked = true;
        } else {
          const hopCost = linkCosts.get(`${proj.way.id}:${dir}`);
          if (hopCost !== undefined) {
            linkTerm = hopCost;
            linked = true;
          } else {
            linkTerm = cfg.match.costUnlinked;
            linked = false;
          }
        }
        if (proj.way.layer !== heldMatch.layer && !linked) {
          continue;
        }
      }

      const match = buildRoadMatch(proj, dir);
      const distRatio = match.lateralM / sigma;
      const distTerm = 0.5 * distRatio * distRatio;

      let headingTerm = 0;
      if (useHeading && input.headingDeg !== null) {
        const deltaDeg = angularDiffDeg(input.headingDeg, match.segmentHeadingDeg);
        const hdgRatio = deltaDeg / cfg.match.headingSigmaDeg;
        headingTerm = 0.5 * hdgRatio * hdgRatio;
      }

      out.push({
        match,
        cost: distTerm + headingTerm + linkTerm,
      });
    }
  }

  return out;
}

function buildLinkCosts(
  data: RoadIndexData,
  heldMatch: RoadMatch,
  cfg: KohraConfig,
): ReadonlyMap<string, number> {
  const costs = new Map<string, number>();
  const heldWay = data.waysById.get(heldMatch.way);
  if (!heldWay) return costs;

  const hop1: { readonly way: IndexedWay; readonly dir: RoadDir }[] = [];
  const exitPt1 = heldMatch.dir === 1 ? heldWay.endPoint : heldWay.startPoint;
  if (!exitPt1) return costs;

  const nxIds1 = heldMatch.dir === 1 ? heldWay.nx : heldWay.pv;
  for (const id1 of nxIds1) {
    const way1 = data.waysById.get(id1);
    if (!way1 || way1.segments.length === 0) continue;
    for (const dir1 of resolveEntryDirs(exitPt1, way1)) {
      const key1 = `${way1.id}:${dir1}`;
      if (!costs.has(key1)) {
        costs.set(key1, 0);
        hop1.push({ way: way1, dir: dir1 });
      }
    }
  }

  for (const step1 of hop1) {
    const exitPt2 = step1.dir === 1 ? step1.way.endPoint : step1.way.startPoint;
    if (!exitPt2) continue;
    const nxIds2 = step1.dir === 1 ? step1.way.nx : step1.way.pv;
    for (const id2 of nxIds2) {
      const way2 = data.waysById.get(id2);
      if (!way2 || way2.segments.length === 0) continue;
      for (const dir2 of resolveEntryDirs(exitPt2, way2)) {
        const key2 = `${way2.id}:${dir2}`;
        if (!costs.has(key2)) {
          costs.set(key2, cfg.match.costHop);
        }
      }
    }
  }

  return costs;
}

function findBestCandidate(candidates: readonly ScoredCandidate[]): ScoredCandidate | null {
  let best: ScoredCandidate | null = null;
  for (const cand of candidates) {
    if (!best) {
      best = cand;
      continue;
    }
    if (Math.abs(cand.cost - best.cost) > 1e-9) {
      if (cand.cost < best.cost) best = cand;
      continue;
    }
    if (cand.match.way !== best.match.way) {
      if (cand.match.way < best.match.way) best = cand;
      continue;
    }
    if (cand.match.dir > best.match.dir) best = cand;
  }
  return best;
}

function findHeldCandidate(
  candidates: readonly ScoredCandidate[],
  heldMatch: RoadMatch,
): ScoredCandidate | null {
  for (const cand of candidates) {
    if (cand.match.way === heldMatch.way && cand.match.dir === heldMatch.dir) {
      return cand;
    }
  }
  return null;
}

function resolveLookAheadPath(
  data: RoadIndexData,
  match: RoadMatch,
  cached: LookAheadPath | null,
  cfg: KohraConfig,
): LookAheadPath {
  if (cached) {
    for (const seg of cached.segments) {
      if (
        seg.way === match.way &&
        seg.dir === match.dir &&
        match.sM >= seg.startS - 1e-6 &&
        match.sM <= seg.endS + 1e-6
      ) {
        const offsetAlongM = seg.startAlongM + Math.max(0, match.sM - seg.startS);
        const remainingM = cached.totalLengthM - offsetAlongM;
        if (remainingM >= cfg.path.recomputeBelowM) {
          return trimLookAheadPath(cached, offsetAlongM, match.sM);
        }
        break;
      }
    }
  }

  return buildLookAheadPathFromData(data, match, cfg).path;
}
