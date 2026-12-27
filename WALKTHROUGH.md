# Twenty-minute walkthrough

Use this as a hands-on rehearsal. Read the code and make sure each decision is one you can explain.

## Minutes 0–3 · Show the product

Open two windows. Sign up in one. Follow the same sequence in both. Open Scorecard and select a bar. The red dot marks an over with a wicket. Follow live resumes the current over. Make a pick, post a chat and check the other window. Show the standings after the predicted over finishes.

## Minutes 3–7 · Trace one ball

Start at draw and play in game.js. Follow tick in server.js through the SQL write, settlement, broadcast and asynchronous commentary. Explain why a wide at 5.0 keeps the overs at 5.0 while opening over six. At 45 runs from 32 legal balls, the board reads 5.2 overs and 8.44 runs per over. Dividing by 5.2 would be wrong.

## Minutes 7–10 · Disconnect a fan

Open the browser network panel, go offline for ten seconds, then reconnect. Find the WebSocket URL and inspect the next few ball frames. If the last saved seq was 80 and the server was at 84, it sends 81 through 84. A new 85 waits in the pending queue. Refresh offline after a successful visit and show the saved scorecard. Explain the distinction between a service worker caching the app and local storage retaining the score.

## Minutes 10–13 · Lock and score predictions

Find market and points in game.js. The unique database key includes the game, fan, innings and over. Two simultaneous submissions race, one insert succeeds. The first delivery closes the market. A 6-10 pick earns 10 for eight runs and 3 for twelve. The same transaction records the final delivery and awards points. Show the parallel POST test in test/contract.test.js.

## Minutes 13–16 · Show the AI boundary

Ask “Who is the top scorer?” and “What will the weather be tomorrow?”. Explain why the first result can report ties and why extras are excluded. Show modelFrom, commentary, blocked and ask in ai.js. The provider can select an allowed fact but cannot write a new statistic. Demonstrate test/integrations.test.js rejecting fabricated output. Acknowledge ambiguity and provider quotas.

## Minutes 16–20 · Discuss load and trade-offs

Run npm run load against a running service. Wait until all 50 clients have synced. Compare arrival spread with server timestamp latency. Explain clock skew and why local results cannot certify the internet path. Discuss socket buffers, egress, the SQL queue and replay cost. Show relay.js and the Redis service in CI. State exactly how many instances are deployed and which integrations were actually verified.

## Three-line submission draft

Krikbuzz Live streams a looping India–Australia T20 with replay, over predictions, live standings and moderated chat.  
Node, WebSockets and PostgreSQL power the match, with grounded AI answers, an offline scorecard and voice input.  
Next I’d load-test regional Redis relays and cache replay segments for reconnect spikes.
