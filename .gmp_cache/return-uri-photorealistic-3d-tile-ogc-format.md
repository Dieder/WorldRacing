# Return a URI for photorealistic 3D tile in OGC format

This workflow details how to query the Map Tiles API for Photorealistic 3D Tiles
in OGC 3D Tiles format, handle the returned relative URIs and session tokens,
fetch child tilesets or glTF (`.glb`) payloads, and comply with data attribution
requirements when building a custom 3D Tiles renderer.

--------------------------------------------------------------------------------

## 1. Request the Root Tileset

To initiate a 3D Tiles loading session, make an HTTP `GET` request to the
`root.json` endpoint. You must include your Google Maps Platform API key as a
query parameter.

### Endpoint

```http
GET https://tile.googleapis.com/v1/3dtiles/root.json?key=YOUR_API_KEY
```

### Example Request (cURL)

```bash
curl -X GET "https://tile.googleapis.com/v1/3dtiles/root.json?key=YOUR_API_KEY" \
  -H "X-Goog-Maps-Solution-ID: gmp_git_agentskills_v1"
```

--------------------------------------------------------------------------------

## 2. Parse Content URIs and Construct Child Requests

The response from `root.json` (and subsequent `.json` tileset files) follows the
OGC 3D Tiles specification and contains URIs pointing to child tilesets
(`.json`) or 3D geometry payloads (`.glb`).

### Key Rules for Content URIs:

1.  **Relative Paths Only**: Returned URIs are not full URLs. They contain only
    the path and query parameters (e.g.,
    `/v1/3dtiles/datasets/CgA/files/UlRPVEYuYnVs.json?session=CIqhrPOFvdHSYg`).
2.  **Session Parameter (`session`)**: The API automatically generates and
    appends a `session` ID to the returned URIs. Your renderer **must** preserve
    and attach this exact `session` parameter to all subsequent tile requests.
3.  **API Key (`key`)**: The returned URIs do **not** include your API key. You
    must explicitly append `&key=YOUR_API_KEY` to every subsequent request
    constructed from a returned URI.

### URL Construction Example

*   **Returned URI in JSON response:**

    ```text
    /v1/3dtiles/datasets/CgA/files/UlRPVEYuYnVs.json?session=CIqhrPOFvdHSYg
    ```

*   **Constructed Child Tileset Request (.json):**

    ```http
    GET https://tile.googleapis.com/v1/3dtiles/datasets/CgA/files/UlRPVEYuYnVs.json?session=CIqhrPOFvdHSYg&key=YOUR_API_KEY
    ```

*   **Constructed 3D Geometry Payload Request (.glb):**

    ```http
    GET https://tile.googleapis.com/v1/3dtiles/datasets/CgA/files/UlRPVEYubm9k.glb?session=CIqhrPOFvdHSYg&key=YOUR_API_KEY
    ```

--------------------------------------------------------------------------------

## 3. Implementation Example (JavaScript / Fetch)

The following example demonstrates how a custom renderer fetches the root
tileset, resolves a child URI by preserving the `session` parameter and
appending the `key`, and includes the required headers.

```javascript
const API_KEY = 'YOUR_API_KEY';
const BASE_URL = 'https://tile.googleapis.com';
const HEADERS = {
  'X-Goog-Maps-Solution-ID': 'gmp_git_agentskills_v1'
};

/**
 * Resolves a relative 3D Tile URI into a fully qualified, authorized URL.
 * @param {string} relativeUri - The URI returned inside the tileset JSON.
 * @param {string} apiKey - Your Google Maps Platform API Key.
 * @returns {string} The complete URL ready for fetching.
 */
function buildTileUrl(relativeUri, apiKey) {
  const url = new URL(relativeUri, BASE_URL);
  // The session parameter is already part of relativeUri. Append the API key:
  url.searchParams.set('key', apiKey);
  return url.toString();
}

async function fetchRootAndFirstChild() {
  try {
    // 1. Fetch the root tileset
    const rootUrl = `${BASE_URL}/v1/3dtiles/root.json?key=${API_KEY}`;
    const rootResponse = await fetch(rootUrl, { headers: HEADERS });

    if (!rootResponse.ok) {
      throw new Error(`Root request failed: ${rootResponse.status}`);
    }

    const rootJson = await rootResponse.json();

    // 2. Extract a child content URI from the root hierarchy (simplified traversal)
    const childUri = rootJson?.root?.children?.[0]?.content?.uri;
    if (!childUri) {
      throw new Error('No child URI found in root tileset.');
    }
    console.log('Extracted relative URI:', childUri);

    // 3. Construct the full URL (retaining `session` and adding `key`)
    const childTileUrl = buildTileUrl(childUri, API_KEY);
    console.log('Constructed Child Request URL:', childTileUrl);

    // 4. Fetch the child tileset or .glb payload
    const childResponse = await fetch(childTileUrl, { headers: HEADERS });
    if (!childResponse.ok) {
      throw new Error(`Child request failed: ${childResponse.status}`);
    }

    // Handle .json or .glb response appropriately in your renderer
    if (childUri.endsWith('.json')) {
      const childTileset = await childResponse.json();
      console.log('Loaded child tileset JSON:', childTileset);
    } else if (childUri.endsWith('.glb')) {
      const glbBuffer = await childResponse.arrayBuffer();
      console.log('Loaded .glb binary payload, byteLength:', glbBuffer.byteLength);
    }
  } catch (error) {
    console.error('Error loading 3D Tiles:', error);
  }
}

fetchRootAndFirstChild();
```

--------------------------------------------------------------------------------

## 4. Extract and Display Data Attributions

Using the Map Tiles API requires displaying both the **Google brand attribution
(logo)** and **data attributions** for all tiles currently in the viewport.

### Extracting Copyright Data

Every glTF (`.glb`) tile response includes copyright attribution metadata inside
the JSON chunk under `asset.copyright`:

```json
{
  "asset": {
    "version": "2.0",
    "generator": "draco_decoder",
    "copyright": "Data SIO, NOAA, U.S. Navy, NGA, GEBCO;Landsat / Copernicus"
  }
}
```

### Aggregation and Sorting Algorithm

To properly display data attributions on-screen (typically as a single line of
text at the bottom of the viewport):

1.  **Extract** the `asset.copyright` string from every visible tile in the
    current view.
2.  **Split** each string by the semicolon (`;`) delimiter to isolate individual
    copyright sources.
3.  **Count and Sort** the unique sources based on their frequency of occurrence
    across all visible tiles (from most occurrences to least).
4.  **Display** the sorted list of sources joined on a single line.

```javascript
/**
 * Aggregates and sorts copyright attributions from visible glTF tile assets.
 * @param {Array<string>} copyrightStrings - Array of `asset.copyright` strings from visible tiles.
 * @returns {string} Formatted attribution string ordered by occurrence frequency.
 */
function formatTileAttributions(copyrightStrings) {
  const counts = new Map();

  for (const rawString of copyrightStrings) {
    if (!rawString) continue;
    // Separate multiple copyright sources with a semicolon
    const sources = rawString.split(';').map(s => s.trim()).filter(Boolean);

    for (const source of sources) {
      counts.set(source, (counts.get(source) || 0) + 1);
    }
  }

  // Sort sources from most occurrences to least
  const sortedSources = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(entry => entry[0]);

  return sortedSources.join('; ');
}

// Example Usage:
const visibleTileCopyrights = [
  "Data SIO, NOAA, U.S. Navy, NGA, GEBCO;Landsat / Copernicus",
  "Landsat / Copernicus;Maxar Technologies",
  "Landsat / Copernicus"
];

console.log(formatTileAttributions(visibleTileCopyrights));
// Output: "Landsat / Copernicus; Data SIO, NOAA, U.S. Navy, NGA, GEBCO; Maxar Technologies"
```

--------------------------------------------------------------------------------

## 5. Regional Compliance (EEA Developers)

If your billing address is in the European Economic Area (EEA), the Google Maps
Platform EEA Terms of Service apply to your use of the Services, and certain
content from the Map Tiles API may not be returned. Ensure your renderer
gracefully handles empty or restricted tile regions when operating under EEA
billing accounts.
