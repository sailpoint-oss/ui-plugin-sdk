import { AssetLoadError } from '../public/asset.error';
import type { PluginAssetId, PluginAssetLoadResult, PluginStylesheetAsset } from '../public/types';
import { isRecord } from './engine.utils';

/** Supported stylesheet asset keys, exhaustive against {@link PluginAssetId}. */
export const PLUGIN_ASSET_IDS = ['icons', 'fonts'] as const satisfies readonly PluginAssetId[];

/** Validated descriptors projected from the untrusted COIP `assets` payload, keyed by id. */
export type PluginAssetMap = Partial<Record<PluginAssetId, PluginStylesheetAsset>>;

const noopCleanup = (): void => undefined;

/** Surfaces an ignored invalid asset without failing the handshake; aids plugin debugging. */
const warnInvalidAsset = (id: PluginAssetId, reason: string): void => {
	// eslint-disable-next-line no-console -- intentional developer-facing diagnostic for ignored assets
	console.warn(`[ui-plugin-sdk] Ignoring "${id}" asset: ${reason}`);
};

const projectAsset = (id: PluginAssetId, value: unknown): PluginStylesheetAsset | undefined => {
	if (value === undefined) {
		return undefined;
	}

	if (!isRecord(value) || typeof value.url !== 'string') {
		warnInvalidAsset(id, 'expected an object with a string "url".');
		return undefined;
	}

	const { url } = value;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		warnInvalidAsset(id, `"${url}" is not a valid absolute URL.`);
		return undefined;
	}

	if (parsed.protocol !== 'https:') {
		warnInvalidAsset(id, `only https URLs are supported, received "${url}".`);
		return undefined;
	}

	return { url };
};

/**
 * Projects the public stylesheet-asset allowlist from an untrusted App Shell
 * payload. Each key is validated independently, so one asset's absence or
 * invalidity never affects the other. Validation is structural — an absolute
 * `https:` URL — because the plugin-iframe CSP is the authoritative host gate;
 * anything off that allowlist fails the `<link>` load instead. Malformed or
 * non-https entries are treated as absent (and logged) rather than throwing, so
 * an invalid optional asset never fails the plugin handshake.
 */
export const projectPluginAssets = (value: unknown): PluginAssetMap => {
	if (!isRecord(value)) {
		return {};
	}

	const assets: PluginAssetMap = {};
	for (const id of PLUGIN_ASSET_IDS) {
		const asset = projectAsset(id, value[id]);
		if (asset !== undefined) {
			assets[id] = asset;
		}
	}

	return assets;
};

interface TrackedAsset {
	element: HTMLLinkElement;
	promise: Promise<PluginAssetLoadResult>;
}

/**
 * Owns the DOM side of on-demand stylesheet loading for a single plugin
 * document. The SDK keeps the raw payload internal; this loader inserts and
 * tracks at most one `<link>` per id so repeat loads are idempotent and the
 * plugin never has to touch the DOM itself.
 */
export class PluginAssetLoader {
	private readonly tracked = new Map<PluginAssetId, TrackedAsset>();

	public constructor(
		private readonly assets: PluginAssetMap,
		private readonly doc: Document | undefined
	) {}

	public get(id: PluginAssetId): PluginStylesheetAsset | undefined {
		return this.assets[id];
	}

	public load(id: PluginAssetId): Promise<PluginAssetLoadResult> {
		const asset = this.assets[id];
		if (!asset) {
			return Promise.resolve({ loaded: false, cleanup: noopCleanup });
		}

		const existing = this.tracked.get(id);
		if (existing) {
			return existing.promise;
		}

		if (!this.doc) {
			return Promise.reject(new AssetLoadError({ id, url: asset.url }));
		}

		const doc = this.doc;
		const element = doc.createElement('link');
		element.rel = 'stylesheet';
		element.href = asset.url;

		const cleanup = (): void => {
			if (this.tracked.get(id)?.element === element) {
				this.tracked.delete(id);
			}
			element.remove();
		};

		const promise = new Promise<PluginAssetLoadResult>((resolve, reject) => {
			element.addEventListener('load', () => resolve({ loaded: true, cleanup }), { once: true });
			element.addEventListener(
				'error',
				() => {
					cleanup();
					reject(new AssetLoadError({ id, url: asset.url }));
				},
				{ once: true }
			);
		});

		this.tracked.set(id, { element, promise });
		doc.head.appendChild(element);
		return promise;
	}
}
