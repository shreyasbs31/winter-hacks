import type { ClusterChange, Hz, VehicleProfile } from '@kohra/core/contracts';

/** People-facing vehicle type from the beacon profile (FR-PRF-03). */
export function vehicleTypeLabel(profile: VehicleProfile): string {
  return profile === 'HEAVY' ? 'Heavy' : 'Car';
}

/** Unique vehicle types of a cluster's beacons, in Car then Heavy order. */
export function clusterVehicleTypes(
  cluster: Pick<ClusterChange, 'hzs'>,
  profByHz: ReadonlyMap<Hz, VehicleProfile>,
): readonly string[] {
  const seen = new Set<VehicleProfile>();
  for (const hz of cluster.hzs) {
    const profile = profByHz.get(hz);
    if (profile) seen.add(profile);
  }
  const labels: string[] = [];
  if (seen.has('CAR')) labels.push(vehicleTypeLabel('CAR'));
  if (seen.has('HEAVY')) labels.push(vehicleTypeLabel('HEAVY'));
  return labels;
}

export function clusterVehicleTypeText(
  cluster: Pick<ClusterChange, 'hzs'>,
  profByHz: ReadonlyMap<Hz, VehicleProfile>,
): string {
  const labels = clusterVehicleTypes(cluster, profByHz);
  return labels.length > 0 ? labels.join(', ') : 'Unknown';
}
