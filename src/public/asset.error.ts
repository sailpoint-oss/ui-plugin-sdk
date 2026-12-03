import type { PluginAssetId } from './types';

/**
 * Thrown (as a promise rejection from `sdk.assets.load`) when a present, valid
 * stylesheet asset fails to load in the plugin document.
 *
 * This is reserved for a genuine load failure of a real asset — the `<link>`
 * `error` event fired (for example a 404, a network error, or a Content
 * Security Policy block). An omitted or invalid asset is never an error: those
 * resolve with `loaded: false` instead. Ensure the plugin document's CSP permits
 * the asset host in `style-src` and `font-src`, otherwise every load rejects.
 */
export class AssetLoadError extends Error {
	public readonly id: PluginAssetId;
	public readonly url: string;

	public constructor({ id, url }: { id: PluginAssetId; url: string }) {
		super(`Failed to load the "${id}" stylesheet asset from ${url}.`);
		this.name = 'AssetLoadError';
		this.id = id;
		this.url = url;
	}
}
