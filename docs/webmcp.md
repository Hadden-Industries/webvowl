# WebMCP integration

[Back to README](../README.md)

On a browser that offers the experimental WebMCP host API, a WebVOWL page registers seventeen tools an agent can call.
They use the same operations as the human interface.

This is experimental and entirely optional.
A browser without the API is an ordinary WebVOWL page with nothing missing and nothing logged, because an absent API is not a fault.
Only a top-level page registers anything: a WebVOWL page inside an iframe does not read the API at all, and never inspects or proxies the document that embeds it.

## Available tools

- Open a source with `load_ontology` or stop a pending load with `cancel_ontology_load`.
- Explore ontology contents with `get_ontology_summary`, `find_ontology_elements` and `get_ontology_element_details`.
- Show or clear a temporary neighborhood with `reveal_ontology_neighborhood` and `clear_ontology_neighborhood`.
- Inspect the drawing with `get_visualization_state` and `get_visualization_arrangement`.
  To select, move or pin elements, use `select_visualization_element` and `set_visualization_arrangement`.
- Change display settings and layout with `set_visualization_view`, `set_visualization_modes` and `set_layout_distances`, or reset the view with `reset_visualization`.
- Create a file with `export_visualization` or retrieve a remote source and view link with `get_visualization_share_link`.

## Change the visualization

Every change a tool makes is one the reader can see in the visualization and undo through the ordinary controls: a language, the visibility filters, which elements are focused, whether automatic layout motion is paused or resumed, and the viewport.

`layout: "pause"` retains the arrangement by stopping motion; `"resume"` restarts it.
Omitting `layout` leaves the current choice alone.
`viewport: "zoom-and-center"` performs the same zoom and pan as the human **Zoom and center graph** button.
It does not rearrange nodes.
The earlier `preserve` and `fit` names have no compatibility aliases.

Selection and focus are separate: selecting an element displays its details; focus highlights the requested entities until changed or cleared.
Arrangement addresses generation-scoped drawn occurrences, including position and pinning.
Experimental ontology editing remains human-only.
Turtle export uses the existing generator; this integration does not certify or rewrite its RDF content.

## Choose an ontology source

- **Load from a URL:** supply an HTTP(S) ontology document IRI or VOWL JSON URL.
- **Load from supplied text:** provide ontology text with its syntax, or provide VOWL JSON text.
  A location using any other scheme, or carrying credentials, is refused.
  Human users can still choose or drop a local file; WebMCP has no filesystem-path access.

### Reuse an OWL parse result

For `load_ontology`, omitting `reuseCachedOntology` or passing `true` lets this page reuse an eligible OWL parse result after the loader checks the current root and import bytes, source identities and applicable limits.
Passing `false` forces a fresh OWL parse.
Every choice uses the operator's acquisition policy, including any configured provider cache.
The page's worker client retains one eligible completed result, and a new client starts without one.

Both **Reload source**, shown for a cached remote visualization, and **Reload original source**, available in **Ontology overview** for a readable remote source, request a fresh parse.

## Privacy and exported files

Parsing takes place in the browser, and the bytes of a local file or supplied root text stay there.
The shipped application enables the Hadden Industries ontology cache for remote OWL, including remote imports in local sources.
WebVOWL can consult the provider catalog and look up a source by digest before trying a credential-omitting direct download.
An unreadable network or CORS response can cause a materialization request containing the exact source URL, including its query and fragment.
A saved-source check sends the URL and check mode.
Use eligible public source addresses free of credentials and secrets.
Remote canonical VOWL JSON uses direct acquisition.
The [ontology cache consumer guide](ontology-cache/consumer.md) explains the provider policy and operator-controlled direct-only mode.

`export_visualization` produces SVG by default.
Its `format` options are `svg`, `vowl-json`, `turtle` and `latex`.
To save the exact artifact identified by the tool result, open **Export** and choose **Save link as** from the browser context menu on the matching format link.
While that link is current, it points to the bytes identified by the reported digest and carries the reported filename.
A regular click creates and downloads a fresh artifact.
A successful replacement or closing the page retires its download link.
Whether an agent can attach the file to its conversation depends on the client.

The tool returns bounded file metadata with the format, filename, media type, byte length, load generation and SHA-256 digest of the downloaded bytes.
SVG results also include viewport dimensions, layout outcome and a page-local view recipe ID.

The source URL or display name can appear in the SVG's embedded view recipe and in LaTeX comments.
A share link can carry the remote source URL, including its query and fragment.
Review the file or link before distributing it.

Use the human **Download original bytes** action in **Export** to retrieve a retained input document as received.

## Application controller

The tools and the human interface call the same `WebVowlController`.
There is no legacy callback route, no compatibility adapter, and no second transport for loading or exporting; an architecture test fails the build if one appears.

For an application-level embedding, `app.getWebVowlController()` returns the controller.
A direct call to `controller.exportVisualization()` saves canonical VOWL JSON.
The concrete renderer and options entry points were removed deliberately and have no aliases.

### Wait for a load or node ordering

Check `get_visualization_state` before retrying a request.
A graph can already be visible while node-count ordering is still in progress.

| Response                             | What is available                                                                                                                                                 | Next action                                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `LOAD_PENDING` (`isRetryable: true`) | Loading status, application resizing, diagnostics and editor preferences. Document reads, view changes, temporary-view actions and captures wait for replacement. | Retry after the load finishes. Human editing has its own `EDIT_REJECTED` response.           |
| `NODE_ORDERING_PENDING`              | The first drawing, search, selection, reads and unrelated view controls. Count changes and reset are pending.                                                     | Wait for `nodeCountStatus.orderingStatus` to change from `preparing` to `ready`, then retry. |
| `NODE_ORDERING_UNAVAILABLE`          | The graph stays visible with ordering status `failed`.                                                                                                            | Reload the ontology to retry ordering.                                                       |

Completing ordering preserves the visible nodes and enables the count controls.
The ordering status field is absent when ordering completes during loading, including saved VOWL views.

Cancelling a view request stops the caller's wait while retaining standing choices that have already been applied.
The published state reports those applied choices.
A superseded operation cannot publish a result, restore an old scene or resume a newer document's layout.

### Inspect a temporary neighborhood

`get_visualization_state` includes `temporaryPresentation`: `null` for the ordinary view, or a `neighborhood` descriptor with `loadGeneration`, `documentRevision` and node/edge/label counts.
Human search and agent reveals publish the same status.
Clearing or replacing the temporary view retires that descriptor; canonical exports and share links retain the ordinary presentation.
The response still obeys the 1,500-character ceiling.

The modules added or materially changed by this work are native ESM with named exports and explicit relative `.js` specifiers.
The root package declares `"type": "module"`; the application and build/test infrastructure use native ESM.
The production CommonJS renderer allowlist is now empty.

See the [design record](designs/2026-09-03-ontology-model-ownership.md) and the [completed qualification](evaluations/2026-09-10-webmcp-completion.md).

## Additional information

### Complete semantic search

`find_ontology_elements` returns unique semantic identities, including elements hidden by visualization filters.
Different kinds sharing an IRI remain distinct; anonymous identities include their load generation.
Labels and relations from repeated occurrences participate in search.

Call with `query`, optional `kinds`, `limit` (1–25, default 10), and `includeNeighborhood` (default true).
If `hasMore` is true, repeat the same inputs with the returned `continuation` string.
The token advances past exactly the matches returned, even when the 1,500-character budget fits fewer than `limit`.
`totalMatchCount` is the exact number of unique matches for that search.
`continuation: null` and `hasMore: false` mark completion.

Tokens bind the inputs, ontology load, document revision and label language.
Edits, replacement loads, language changes, incompatible inputs, page reloads or token expiry require a fresh search.
The page retains only eight continuation records; creating later continuation records evicts the oldest.
No ontology snapshot is retained by the pager.

`optionalFactsTruncated` identifies shortened display text or omitted neighborhood facts.
`isTruncated` also preserves upstream incompleteness and signals remaining matches; it is not the terminal-page indicator.
Exact reference IRIs are never shortened.
A single identity that cannot fit causes an actionable failure, not an empty success or a skipped result.
Search changes neither ontology facts nor selection, layout or viewport.

SVG export captures computed styles into a detached clone through the rendered graph adapter.
CSS changes should be checked against an independently opened export; exporting does not rewrite the live SVG or require regenerated D3 rules.

## Summary sections

`get_ontology_summary({})` returns the full summary when it fits.
Otherwise it preserves the exact ontology IRI and element counts, marks `sectionsOmitted: true`, and lists `availableSections`.
An oversized required core fails explicitly; identity IRIs are never shortened.

Request a section with `{ "section": "ontologyHeader" }`, then repeat that section with the returned `continuation` until it is null.
Concatenate the `jsonFragment` strings in offset order and parse the completed JSON once.

Sections include the header, source, visible graph counts, namespaces, imports, languages, selected language, filters and warnings.
This retrieves complete summary text and collections within the same 1,500-character response ceiling.
`isTruncated` on section pages reports upstream incompleteness, not whether another page exists; use `continuation` for traversal completion.

Continuations belong to one section and bind its content digest, load generation, document revision and language.
Changes, page reload or eviction from the eight-record continuation store require restarting the section.
The store retains only small metadata records, not full ontology snapshots.

## Detail continuation

`get_ontology_element_details` still accepts an initial `{ "reference": ... }` request.
Large descriptions return JSON fragments and `nextOffset`, plus a `continuation` token.
For each following page, supply that token, the exact `nextOffset`, the same reference, and the returned `loadGeneration` and `language`.
Concatenate fragments before parsing; `nextOffset` and `continuation` are both null on the last page.
Small descriptions return `elementDescription` directly.

Each response identifies `documentRevision`.
Tokens bind the element identity, generation, revision, language and next offset.
An edit, ontology replacement, language change, page reload or eviction after eight newer continuation records requires restarting from offset zero without a token.
The tool rejects stale pages and changes during a read; it retains only bounded metadata rather than full descriptions.
