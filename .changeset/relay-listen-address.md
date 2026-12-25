---
'@transloadit/notify-url-relay': minor
---

The relay now listens on `127.0.0.1` by default instead of on all network interfaces. Use the new `--host` option (`host` in `run()`) to choose another address, for example `--host 0.0.0.0` in Docker. `--host ::` restores the previous behavior.

Requests are now always sent to the scheme, host and port of `target`. A request URL that is not a path starting with a single slash gets a `400` with the error code `FORWARD_INVALID_REQUEST_URL`.

Redirects are no longer followed when polling the Assembly Status or posting to `notifyUrl`. A `3xx` counts as a failed attempt.
