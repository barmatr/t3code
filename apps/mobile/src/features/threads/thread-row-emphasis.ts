import type { ThreadTemperature } from "./thread-temperature";

/** Only a cold thread fades; a working one keeps full weight. */
export function shouldRecedeThreadRow(input: {
  readonly temperature: ThreadTemperature;
  readonly selected: boolean;
}): boolean {
  return !input.selected && input.temperature === "cold";
}
