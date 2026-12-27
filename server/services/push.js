import { generateVAPIDKeys, sendNotification } from "web-push";
// Only deliver to recognised browser push services.
export function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    return (
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(
        url.hostname,
      ) &&
      /^[A-Za-z0-9_-]{87}$/.test(sub.keys.p256dh) &&
      /^[A-Za-z0-9_-]{22}$/.test(sub.keys.auth)
    );
  } catch {
    return false;
  }
}
export async function notifications(
  { query: q, serial },
  env,
  deliver = sendNotification,
) {
  const keys = generateVAPIDKeys();
  await q(
    "INSERT INTO push_config VALUES(1,?,?) ON CONFLICT(id) DO NOTHING",
    keys.publicKey,
    keys.privateKey,
  );
  const row = (await q("SELECT * FROM push_config WHERE id=1"))[0];
  const vapidDetails = {
    publicKey: row.public_key,
    privateKey: row.private_key,
    subject: env.VAPID_SUBJECT || "https://github.com/jassu2244/krikbuzz-live",
  };
  async function notify(ball) {
    const subscriptions = await serial(() =>
      q("SELECT uid,subscription FROM alerts WHERE game=?", ball.round),
    );
    const payload = JSON.stringify({
      title: "Wicket! " + ball.batter + " is out",
      body:
        ball.bowler +
        " strikes · " +
        (ball.innings === 1 ? "IND" : "AUS") +
        " " +
        ball.score.runs +
        "/" +
        ball.score.wickets +
        " (" +
        ball.score.overs +
        ")",
    });
    for (const { uid, subscription } of subscriptions) {
      try {
        await deliver(JSON.parse(subscription), payload, {
          vapidDetails,
          TTL: 60,
          timeout: 4000,
        });
      } catch (error) {
        if ([404, 410].includes(error.statusCode))
          await serial(() =>
            q(
              "DELETE FROM alerts WHERE uid=? AND subscription=?",
              uid,
              subscription,
            ),
          );
      }
    }
  }
  return { publicKey: row.public_key, notify };
}
