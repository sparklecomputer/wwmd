// Made-up meetings a visitor can try without a transcript of their own.

import strong from "../../samples/strong.txt?raw";
import weak from "../../samples/weak.txt?raw";

export interface Sample {
  label: string;
  text: string;
  /** The speaker key of the leader. */
  self: string;
  title: string;
}

export const SAMPLES: Sample[] = [
  { label: "a one-on-one that misses the habits", text: weak, self: "ravi", title: "Ravi and Theo, one-on-one (sample)" },
  { label: "a one-on-one that has them", text: strong, self: "maya", title: "Maya and Jon, one-on-one (sample)" },
];
