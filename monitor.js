if (Date.now() >= Date.parse("2027-02-01T00:00:00+05:30")) {
  console.log("Assessment period complete");
  process.exit(0);
}
const origin = new URL(process.env.LIVE_URL);
for (let i = 0; i < 3; i++) {
  try {
    const response = await fetch(new URL("/api/health", origin), {
      signal: AbortSignal.timeout(55000),
    });
    if (!response.ok || (await response.json()).status !== "ok")
      throw Error("Service unavailable");
    const read = async () =>
      (
        await (
          await fetch(new URL("/api/matches", origin), {
            signal: AbortSignal.timeout(8000),
          })
        ).json()
      ).matches[0].seq;
    const before = await read();
    await new Promise((resolve) => setTimeout(resolve, 5500));
    if (!((await read()) > before)) throw Error("Simulator stalled");
    console.log("Health and live sequence verified");
    break;
  } catch (error) {
    if (i === 2) throw error;
    console.warn("Retrying", error.message);
  }
}
