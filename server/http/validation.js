export function fail(status, message) {
  throw Object.assign(Error(message), { status });
}
export function input(value, max) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    fail(400, "Enter between 1 and " + max + " characters.");
  return value.trim();
}
export function cursor(value = "0") {
  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(+value)
  )
    fail(400, "Invalid sequence.");
  return +value;
}
