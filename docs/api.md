# Engineering Lab API

Version 1.0.0. The browser workbenches execute the same engines in a dedicated browser Worker. The HTTP API is an additional stateless interface: the browser does not need to upload a dataset to use the workbench. The application stores neither submitted datasets nor results. Hosting request metadata may still be logged by the hosting platform.

Open `/api-console.html` for an editable request console. Its **Send request** button submits the displayed body to this deployment, unlike the local-only analyses in the main workbenches. The console makes no automatic POST requests and displays server errors as returned.

## Start locally

Requires Node.js 22 or later and GNU tar for source packaging. On macOS, install GNU tar and set `LAB_TAR=gtar` when building.

```sh
npm ci
npm run build
npm start
```

The local base URL is `http://localhost:3000`. Set `PORT` to change it. Site deployments follow the Site's access setting; an owner-private URL requires the owner's authenticated session and is not a public API credential.

## Endpoints

| Method | Path | Request |
| --- | --- | --- |
| GET | `/api` | API summary |
| GET | `/api/health` | Version and SHA-256 source fingerprint |
| GET | `/api/examples` | Synthetic records, policies and scenarios |
| POST | `/api/split/audit` | `{ "records": [...], "options": {...} }` |
| POST | `/api/split/repair` | `{ "records": [...], "options": {...} }` |
| POST | `/api/retry/explore` | `{ "options": {...} }` |
| POST | `/api/retry/replay` | `{ "version": "1.0.0", "trace": [...], "options": {...} }` |

`options` may be omitted for audit, repair, and exploration. Replay requires the original report's version, trace, and options; a model-version mismatch is rejected. All POST requests use `Content-Type: application/json`. Unknown top-level fields are rejected. There is no database, account system, outbound fetch, or arbitrary URL execution in these engines.

### Audit and repair

```json
{
  "records": [
    {"id":"a", "text":"The observatory opens at midnight.", "split":"train", "label":"A"},
    {"id":"b", "text":"The observatory opens at midnight.", "split":"test", "label":"A"}
  ],
  "options": {
    "threshold": 0.72,
    "groupByAuthor": true,
    "groupByThread": true,
    "nearDuplicates": true,
    "ratios": {"train":0.7, "validation":0.15, "test":0.15}
  }
}
```

`id`, `text`, and `split` are required. Optional fields: `label`, `author`, `thread`, `locked`. A locked record must remain in its current split. Repair returns both audits, the proposed records, changes, and explicit conflicts. It is a proposal for a new dataset version; it does not rewrite a file or certify a previously used holdout as unbiased.

### Explore and replay

```sh
curl http://localhost:3000/api/retry/explore \
  -H 'Content-Type: application/json' \
  --data '{"options":{"policy":"local-key","requests":2,"maxDepth":14,"maxStates":12000,"maxCrashes":1}}'
```

`requests` denotes concurrent deliveries of **one logical operation**. All deliveries share its key. Exported traces include state snapshots, actions, and original options. Replay validates transitions against this model; it does not call a real external provider. `bounded-safe` is relative to the declared state model, depth, crash bound, and provider assumptions. A state-budget truncation is `inconclusive`.

## Limits and errors

The HTTP body limit is 2 MiB, checked on actual streamed bytes as well as a declared content length. SplitTrace accepts 1–500 records, 8,000 UTF-16 code units per text, 400,000 aggregate text code units, and at most 25,000 relationship edges. Dense graphs that exceed this edge budget are rejected with no partial result. Engine documentation describes any further parser and field limits. Browser parsing may accept a larger file than the HTTP body cap.

Responses use explicit JSON types and no-store caching. Expected errors have the shape:

```json
{"error":{"code":"invalid_input","message":"A description of the rejected field."}}
```

| Status | Meaning |
| --- | --- |
| 400 | Invalid JSON, record, option, or replay |
| 404 | Unknown endpoint or asset |
| 405 | Unsupported HTTP method |
| 413 | Body exceeds 2 MiB |
| 415 | Content type is not JSON |
| 500 | Unexpected internal failure; details are not exposed |

There is no application rate limiter in this private prototype. Public multi-tenant operation would require authentication or quotas, observability, abuse controls, and workload measurements. Keeping input and state-space limits is necessary even after such additions.
