/** People-facing visibility: metres under 1 km, kilometres at and above 1 km. */
export function weatherPending(state: { readonly visibilityPending: boolean }): boolean {
  return state.visibilityPending;
}

export function formatVisibilityDisplay(visM: number, metreUnit: string, kmUnit: string): string {
  if (visM < 1000) return `${Math.round(visM)} ${metreUnit}`;
  const km = visM / 1000;
  const rounded = km >= 10 ? Math.round(km) : Math.round(km * 10) / 10;
  const shown = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${shown} ${kmUnit}`;
}
