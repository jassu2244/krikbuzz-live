# Krikbuzz Live delivery plan

Start with the contract, then verify the fan journey. Ship one origin and one simulator. No external cricket feed.

1. Define game rules and test them independently. T20, one-based overs, six legal deliveries, extras, changes of strike, wickets, chase, innings and round rollover. Keep seq increasing across rounds.
2. Store facts in SQL. Use PostgreSQL on a persistent provider and SQLite for local setup. Serialize ball creation and prediction entry. Commit the event and settlement before publishing. Use salted scrypt and random expiring bearer tokens. Bootstrap admin only from server configuration.
3. Serve the specified HTTP routes and /ws. Register sockets before reading history, buffer live events during replay and drop duplicates by seq. Verify 50 listeners and a disconnected fan.
4. Isolate model latency. Publish a factual line immediately, refine asynchronously with constrained AI choices, validate question intents against computed facts and moderate before persisting. Handle provider timeouts. Produce three highlights at innings end.
5. Implement the mobile match centre, desktop split view, probability-free run bucket controls, live standings, chat, accessible account dialog and voice input. Cache a read-only offline scorecard.
6. Run unit, API, restart, concurrency, browser and offline checks. Record observed results and known gaps. Supply setup, rollout, architecture and interview notes. Publish to the provided public repository. Verify deployment separately from localhost.

## Release gates

Use a new account on a clean browser, watch the score change, predict, check settlement, try abusive chat, ask a known and unknown question, reconnect, then reload offline. Check the real origin with the fan-out script and confirm storage survives redeployment. Never commit environment files. Free hosting cold starts, external quotas and account access are release risks.
