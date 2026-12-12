<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Notification channels (spec 13.10)

Telegram stays optional and works as before. Three more channels exist, all **off by default**, each sending only to an address **you** write in `config.json`. There is no built-in address.

```json
"notify": {
  "channels": {
    "ntfy":    { "enabled": true, "url": "https://ntfy.example.org/my-secret-topic", "events": ["problems", "farm"] },
    "discord": { "enabled": true, "url": "https://discord.com/api/webhooks/ID/TOKEN", "events": ["problems"] },
    "webhook": { "enabled": false, "url": "https://hooks.example.org/in/KEY", "events": ["summary"] }
  }
}
```

- `events` (per channel): `problems`, `farm`, `summary`, `system`, `goals`, `test`. Default: `problems`.
- The address is a secret: `vsa-idle vault seal-config` seals it like the bot token. https only (`allowHttp` for a self-hosted ntfy on your own network); a private or local IP/name needs `allowPrivate: true`; no `user:password@` in the address.
- What is sent is the same text the bot messages carry: masked account names, counts and hours (profile names only if you enabled them for the bot messages), as plain text. A webhook gets `{source, kind, at, text}`.
- Limits: at most 30 messages an hour per channel; the same text within 10 minutes is merged into one message with a counter; redirects are never followed; errors never contain the address.
- `vsa-idle notify-test ntfy|discord|webhook` sends one test message. Strict Offline turns every channel off.
- Which events are detected still follows the `notify.telegram.*` switches (problems, farmDone, dailySummary, ...). A channel filters on top of that; turning Telegram itself off (`enabled: false`) does not stop the other channels.

Not built: a panel page for channels, per-channel quiet hours, retry queue across restarts, delivery receipts.
