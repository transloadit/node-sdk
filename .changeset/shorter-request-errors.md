---
'@transloadit/node': minor
'transloadit': minor
'@transloadit/mcp-server': patch
---

Errors of API requests hold less of the request, so logs of them are shorter. The `request` property, `response.request`, the request body, and the `Authorization` and `extraHeaders` headers are gone. URLs in the message, `options.url` and `response` no longer have a query. `response` is a plain object instead of a stream. `code`, `message`, `response.statusCode`, `response.headers`, `response.body` and the Assembly ID and URL stay available.

With `DEBUG=transloadit`, request URLs are now logged without their query.
