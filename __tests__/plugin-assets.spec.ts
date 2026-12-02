import { AssetLoadError, createSDK } from '../src';
import type { PluginStylesheetAsset } from '../src/public/types';
import { projectPluginAssets } from '../src/runtime/plugin-assets';
import { mockSdkContext } from '../src/testing';
import type { MockPluginContext } from '../src/testing';

const NOW = 1_717_600_000_000;
const BASE = 'https://assets.sailpoint.com/cloud-ui-static-assets/perpetual/app-shell-assets/css';
const HASH = 'a'.repeat(64);
const ICONS_URL = `${BASE}/font-awesome.${HASH}.css`;
const FONTS_URL = `${BASE}/fonts.${HASH}.css`;

const CONTEXT: MockPluginContext = {
	tenant: {
		id: 'tenant-1',
		scriptName: 'acme',
		org: 'acme',
		name: 'Acme',
		pod: 'useast1',
		region: 'us-east-1',
		apiUrl: { idn: 'https://acme.api.identitynow.com' },
		products: []
	},
	user: {
		id: 'user-1',
		displayName: 'Test User',
		email: 'test@sailpoint.com',
		capabilities: {
			isOrgAdmin: true,
			isHelpdesk: false,
			isDashboard: false,
			isCertAdmin: false,
			isReportAdmin: false,
			isSourceAdmin: false,
			isSourceSubadmin: false,
			isRoleAdmin: false,
			isRoleSubadmin: false,
			isCloudGovAdmin: false,
			isCloudGovUser: false,
			isSaasManagementAdmin: false,
			isSaasManagementReader: false
		}
	},
	page: {
		route: 'https://acme.identitynow.com/ui/plugin/accounts-plugin/accounts',
		subPath: 'accounts'
	},
	slot: {},
	pluginConfiguration: { pluginId: 'plugin-1' }
};

/** Resolve after a macrotask so the SDK's post-handshake link insertion settles. */
const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

const stylesheetLinks = (): HTMLLinkElement[] => Array.from(document.head.querySelectorAll('link[rel="stylesheet"]'));

const linkFor = (url: string): HTMLLinkElement | undefined => stylesheetLinks().find(link => link.href === url);

afterEach(() => {
	stylesheetLinks().forEach(link => link.remove());
});

describe('projectPluginAssets', () => {
	let warn: jest.SpyInstance;

	beforeEach(() => {
		warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
	});

	afterEach(() => {
		warn.mockRestore();
	});

	it('projects valid https descriptors for each key independently', () => {
		expect(projectPluginAssets({ icons: { url: ICONS_URL }, fonts: { url: FONTS_URL } })).toEqual({
			icons: { url: ICONS_URL },
			fonts: { url: FONTS_URL }
		});
		expect(warn).not.toHaveBeenCalled();
	});

	it('omits a key that App Shell did not send', () => {
		expect(projectPluginAssets({ icons: { url: ICONS_URL } })).toEqual({ icons: { url: ICONS_URL } });
	});

	it('returns an empty map when the payload is absent or not an object', () => {
		expect(projectPluginAssets(undefined)).toEqual({});
		expect(projectPluginAssets('nope')).toEqual({});
	});

	it.each([
		['non-https', { url: 'http://assets.sailpoint.com/font-awesome.css' }],
		['data URL', { url: 'data:text/css,body{}' }],
		['blob URL', { url: 'blob:https://assets.sailpoint.com/abc' }],
		['javascript URL', { url: 'javascript:alert(1)' }],
		['malformed URL', { url: 'not-a-url' }],
		['missing url', { href: ICONS_URL }],
		['non-string url', { url: 42 }],
		['non-object', 'stylesheet']
	])('treats an invalid entry as absent and warns: %s', (_label, value) => {
		expect(projectPluginAssets({ icons: value })).toEqual({});
		expect(warn).toHaveBeenCalled();
	});

	it('keeps a valid key when the other key is invalid (cross-id independence)', () => {
		expect(projectPluginAssets({ icons: { url: ICONS_URL }, fonts: { url: 'http://insecure' } })).toEqual({
			icons: { url: ICONS_URL }
		});
	});
});

describe('sdk.assets', () => {
	const startSdk = (assets?: Partial<Record<'icons' | 'fonts', PluginStylesheetAsset>>) => {
		const appShell = mockSdkContext({ context: CONTEXT, now: () => NOW, assets });
		const sdk = createSDK({ targetOrigin: appShell.targetOrigin, now: () => NOW });
		return { appShell, sdk };
	};

	it('exposes get and load functions and the AssetLoadError class', () => {
		const { appShell, sdk } = startSdk();
		try {
			expect(typeof sdk.assets.get).toBe('function');
			expect(typeof sdk.assets.load).toBe('function');
			expect(typeof AssetLoadError).toBe('function');
		} finally {
			appShell.restore();
		}
	});

	describe('get', () => {
		it('resolves the descriptor for each key when App Shell sends valid data', async () => {
			const { appShell, sdk } = startSdk({ icons: { url: ICONS_URL }, fonts: { url: FONTS_URL } });
			try {
				await expect(sdk.assets.get('icons')).resolves.toEqual({ url: ICONS_URL });
				await expect(sdk.assets.get('fonts')).resolves.toEqual({ url: FONTS_URL });
				expect(stylesheetLinks()).toHaveLength(0);
			} finally {
				appShell.restore();
			}
		});

		it('resolves undefined when a key is omitted, leaving the other intact', async () => {
			const { appShell, sdk } = startSdk({ icons: { url: ICONS_URL } });
			try {
				await expect(sdk.assets.get('icons')).resolves.toEqual({ url: ICONS_URL });
				await expect(sdk.assets.get('fonts')).resolves.toBeUndefined();
			} finally {
				appShell.restore();
			}
		});

		it('resolves undefined for every key when App Shell sends no assets', async () => {
			const { appShell, sdk } = startSdk();
			try {
				await expect(sdk.assets.get('icons')).resolves.toBeUndefined();
				await expect(sdk.assets.get('fonts')).resolves.toBeUndefined();
			} finally {
				appShell.restore();
			}
		});
	});

	describe('load', () => {
		it('inserts exactly one stylesheet and resolves only after the load event', async () => {
			const { appShell, sdk } = startSdk({ icons: { url: ICONS_URL } });
			try {
				await sdk.assets.get('icons');
				const pending = sdk.assets.load('icons');
				await flush();

				const link = linkFor(ICONS_URL);
				expect(link).toBeDefined();
				expect(stylesheetLinks()).toHaveLength(1);
				expect(link?.rel).toBe('stylesheet');

				let settled = false;
				void pending.then(() => {
					settled = true;
				});
				await flush();
				expect(settled).toBe(false);

				link?.dispatchEvent(new Event('load'));
				await expect(pending).resolves.toMatchObject({ loaded: true });
			} finally {
				appShell.restore();
			}
		});

		it('rejects with AssetLoadError and removes the element when the stylesheet errors', async () => {
			const { appShell, sdk } = startSdk({ icons: { url: ICONS_URL } });
			try {
				await sdk.assets.get('icons');
				const pending = sdk.assets.load('icons');
				await flush();

				linkFor(ICONS_URL)?.dispatchEvent(new Event('error'));

				await expect(pending).rejects.toBeInstanceOf(AssetLoadError);
				expect(stylesheetLinks()).toHaveLength(0);
			} finally {
				appShell.restore();
			}
		});

		it('is idempotent per id: repeat and concurrent loads share a single element', async () => {
			const { appShell, sdk } = startSdk({ icons: { url: ICONS_URL } });
			try {
				await sdk.assets.get('icons');
				const first = sdk.assets.load('icons');
				const second = sdk.assets.load('icons');
				await flush();

				expect(stylesheetLinks()).toHaveLength(1);
				linkFor(ICONS_URL)?.dispatchEvent(new Event('load'));

				const [a, b] = await Promise.all([first, second]);
				expect(a.loaded).toBe(true);
				expect(b.loaded).toBe(true);
				expect(stylesheetLinks()).toHaveLength(1);
			} finally {
				appShell.restore();
			}
		});

		it('cleanup removes the element; double cleanup is a safe no-op; a later load re-inserts', async () => {
			const { appShell, sdk } = startSdk({ icons: { url: ICONS_URL } });
			try {
				await sdk.assets.get('icons');
				const first = sdk.assets.load('icons');
				await flush();
				linkFor(ICONS_URL)?.dispatchEvent(new Event('load'));
				const result = await first;

				result.cleanup();
				expect(stylesheetLinks()).toHaveLength(0);
				expect(() => result.cleanup()).not.toThrow();
				expect(stylesheetLinks()).toHaveLength(0);

				const second = sdk.assets.load('icons');
				await flush();
				expect(stylesheetLinks()).toHaveLength(1);
				linkFor(ICONS_URL)?.dispatchEvent(new Event('load'));
				await expect(second).resolves.toMatchObject({ loaded: true });
			} finally {
				appShell.restore();
			}
		});

		it('resolves loaded false and inserts nothing for an omitted asset', async () => {
			const { appShell, sdk } = startSdk({ icons: { url: ICONS_URL } });
			try {
				const result = await sdk.assets.load('fonts');
				expect(result.loaded).toBe(false);
				expect(() => result.cleanup()).not.toThrow();
				expect(stylesheetLinks()).toHaveLength(0);
			} finally {
				appShell.restore();
			}
		});

		it('loads a valid key independently when the other key is invalid', async () => {
			const { appShell, sdk } = startSdk({
				icons: { url: ICONS_URL },
				fonts: { url: 'http://insecure' } as PluginStylesheetAsset
			});
			try {
				const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
				await expect(sdk.assets.get('fonts')).resolves.toBeUndefined();
				const fonts = await sdk.assets.load('fonts');
				expect(fonts.loaded).toBe(false);

				const pending = sdk.assets.load('icons');
				await flush();
				expect(stylesheetLinks()).toHaveLength(1);
				linkFor(ICONS_URL)?.dispatchEvent(new Event('load'));
				await expect(pending).resolves.toMatchObject({ loaded: true });
				warn.mockRestore();
			} finally {
				appShell.restore();
			}
		});
	});
});
