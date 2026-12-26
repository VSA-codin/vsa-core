<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Module message protocol, version 1 (0.45.0)

The main program and each panel module's process talk through `src/ipc-protocol.js`. This page is what the code enforces.

## Transport

- The module's **standard input** (program to module) and **standard output** (module to program) carry **frames**: 4 bytes (unsigned, big endian) with the payload length, then one JSON object (UTF-8).
- The length is read **before** anything is buffered. A frame larger than 1 MiB, an empty frame, a frame that is not a JSON object, or a frame that is started and not finished within 10 s is a **protocol violation**. The program therefore never holds or parses more than one frame (at most 1 MiB, plus the chunk being read) per module, in either direction.
- The old Node message channel (`fork` with `ipc`) is not used: it has no size limit before parsing.
- A module's own `console.log` or `process.stdout.write` is turned into a log line by the child script and cannot damage the channel by accident. A module that writes raw bytes to file descriptor 1 can only make itself stop.

## Messages

Every message has `"v": 1` and a `"t"` (type). Keys are exactly the listed ones; types, ranges and lengths are checked; JSON values are limited to depth 12, 20000 values, texts of 262144 characters, lists of 5000, objects of 500 keys, and no `__proto__` key.

| Direction | Type | Keys |
|---|---|---|
| module to program | `ready` | none |
| | `init-error` | `message` (up to 300) |
| | `log` | `level` (`info`/`warn`), `text` (up to 500) |
| | `cap` | `id` (1 to 2^31-1, strictly increasing), `name` (up to 64), `args` (a list of up to 16; more than 4 or more than 4 KB is answered 413) |
| | `res` | `id`, `ok`, then `value` or `error {message, status?}` |
| program to module | `init` | `entry`, `options`, `caps`, `moduleData` |
| | `req` | `id`, `method`, `route`, `body` |
| | `cap-res` | `id`, `ok`, then `value` or `error {message, status?, code?, retryAt?}` |
| | `cancel` | `id` |
| | `stop` | none |

A capability name outside the host's list of methods is answered 404 (not a violation); it is never looked up on an object.

## Limits (cannot be raised by a module)

| What | Limit | When exceeded |
|---|---|---|
| frame size | 1 MiB | violation, module stopped |
| messages from a module | 3000 per 10 s | violation |
| a repeated or older call id, an answer to a request that does not exist | | violation |
| requests running in the module | 4 | the rest wait in a queue |
| requests running + waiting | 32 | 429 |
| capability calls being answered | 8 at once | 429 |
| capability calls per capability | 400 per 10 s | 429 |
| one capability call | 60 s | 504 |
| one request (queue + run) | 90 s | 504, the module is sent `cancel`, a late answer is dropped |
| capability answer | 512 KB | 502 |
| log lines from a module | 100 per 10 s | the rest are dropped |
| restarts | 5 in 10 minutes | the module stays off for a while |

An answer that is not plain JSON (a cycle, a text over the limit) is turned into an error for that request; `undefined` properties vanish and dates become text, as in JSON.

## Closing

`stop()` sends `stop`; the module exits, and is ended after one second if it has not. A module that crashes, breaks the protocol or does not read its input affects only itself: its pending requests fail with 503 and the program and other modules go on.

## Logs

The program logs the module, a capability name (only if it looks like one), the status and the time, and fixed protocol-violation reasons. Never arguments, answers, or the text of a bad name.

## Tests

`test/ipc-protocol.test.js`: property tests (any split of a stream gives the same messages), fuzzing of the frame reader (2000 random streams) and of both validators (20000 mutated messages), and a real module process that sends oversized frames, garbage, bad JSON, wrong versions, repeated ids, floods and secret-looking names.
