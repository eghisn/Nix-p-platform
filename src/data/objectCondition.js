export const OBJECT_CONDITIONS = ["New", "Display / Sample", "Pre-owned - Excellent", "Pre-owned - Good", "Pre-owned - Fair", "Damaged / Needs Repair"];

export function objectConditionOptions(current = "") {
  const value = String(current || "").trim();
  return ["", ...(value && !OBJECT_CONDITIONS.includes(value) ? [value] : []), ...OBJECT_CONDITIONS];
}
