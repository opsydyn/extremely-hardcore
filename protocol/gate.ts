import type { Risk, TripwireFinding } from "./types";

export function effectiveRisk(declared: Risk, tripwires: TripwireFinding[]): Risk {
  return tripwires.length > 0 ? "high" : declared;
}
