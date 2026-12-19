import * as polylineNamespace from '@mapbox/polyline';

type PolylineApi = {
  readonly encode: typeof polylineNamespace.encode;
  readonly decode: typeof polylineNamespace.decode;
};

function hasPolylineMethods(
  candidate: unknown,
): candidate is { readonly encode: unknown; readonly decode: unknown } {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    'encode' in candidate &&
    'decode' in candidate
  );
}

function isPolylineApi(candidate: unknown): candidate is PolylineApi {
  return (
    hasPolylineMethods(candidate) &&
    typeof candidate.encode === 'function' &&
    typeof candidate.decode === 'function'
  );
}

function resolvePolylineApi(): PolylineApi {
  if (isPolylineApi(polylineNamespace)) {
    return polylineNamespace;
  }
  const desc = Object.getOwnPropertyDescriptor(polylineNamespace, 'default');
  if (desc && isPolylineApi(desc.value)) {
    return desc.value;
  }
  throw new Error('Failed to resolve @mapbox/polyline encode/decode exports');
}

const polylineApi = resolvePolylineApi();

export function encodePolyline6(coords: ReadonlyArray<readonly [number, number]>): string {
  return polylineApi.encode(
    coords.map(([lat, lon]) => [lat, lon]),
    6,
  );
}

export function decodePolyline6(encoded: string): Array<[number, number]> {
  return polylineApi.decode(encoded, 6);
}
