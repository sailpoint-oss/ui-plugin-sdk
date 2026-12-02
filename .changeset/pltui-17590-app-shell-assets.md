---
'@sailpoint/ui-plugin-sdk': minor
---

Expose optional App Shell icon and font stylesheet assets to plugins (PLTUI-17590).

App Shell can now share its tenant Font Awesome (`icons`) and font-subset (`fonts`)
stylesheets with plugins over the COIP handshake. The SDK adds a new `sdk.assets`
namespace to read and apply them:

- `assets.get(id)` resolves a validated `PluginStylesheetAsset` descriptor (`{ url }`),
  or `undefined` when App Shell omitted that asset. It never touches the document.
- `assets.load(id)` inserts a single `<link rel="stylesheet">` into the plugin
  document and resolves only after the stylesheet's `load` event fires (no flash of
  unstyled content). It is idempotent per id; the resolved `cleanup()` removes the
  inserted element. It resolves `{ loaded: false }` without inserting when the asset
  is omitted or invalid, and rejects with the new `AssetLoadError` when a present,
  valid stylesheet fails to load.

New public exports: `PluginAssetId`, `PluginStylesheetAsset`, `PluginAssetLoadResult`,
and `AssetLoadError`. Asset descriptors are kept off `PluginContext` and are only
reachable through `sdk.assets`. The testing helper accepts an `assets` option to
cover asset-present and asset-omitted contexts per key.

Loading requires the plugin document's Content Security Policy to permit the asset
host in `style-src` and `font-src`.
