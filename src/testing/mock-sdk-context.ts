import { COIP_PROTOCOL_VERSION, MESSAGE_TYPES } from '../protocol/constants.js';
import type {
	MessageTarget,
	RuntimeEnvelope,
	RuntimeRequestEnvelope,
	RuntimeResponseEnvelope
} from '../protocol/types.js';
import type {
	ColorScheme,
	PageContext,
	PluginAssetId,
	PluginBrand,
	PluginContext,
	PluginStylesheetAsset,
	RouteChangePayload,
	UserCapabilities,
	ViewportUpdatePayload
} from '../public/types.js';
import { extractSubPath } from '../runtime/page-route.js';

const DEFAULT_TARGET_ORIGIN = 'https://mock-app-shell.sailpoint.test';
const DEFAULT_TOKEN = 'mock-sdk-token';

/**
 * Capability flags for the default mock user.
 *
 * All `false` deliberately: the mock is what plugin authors copy, so the default
 * should model a least-privileged user and force an explicit opt-in to any
 * capability the plugin's happy path depends on.
 */
const DEFAULT_CAPABILITIES: UserCapabilities = {
	isOrgAdmin: false,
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
};

const DEFAULT_CONTEXT: MockPluginContext = {
	tenant: {
		id: 'mock-tenant',
		scriptName: 'mock-tenant',
		org: 'mock-tenant',
		name: 'Mock Tenant',
		pod: 'mock-pod',
		region: 'mock-region',
		apiUrl: {
			idn: 'https://mock-tenant.api.identitynow.test'
		},
		products: []
	},
	user: {
		id: 'mock-user',
		displayName: 'Mock User',
		email: 'mock.user@example.com',
		capabilities: DEFAULT_CAPABILITIES
	},
	page: {
		/**
		 * Mirrors the App Shell full-page shape `/ui/plugin/{alias}/{subPath}`
		 * (saas-sp-renderer `plugin-route-sync.ts`), so a default mock exercises
		 * the sub-path parser the way production does.
		 */
		route: 'https://mock-app-shell.sailpoint.test/ui/plugin/mock-plugin/settings'
	},
	slot: {},
	pluginConfiguration: {
		pluginId: 'mock-plugin',
		slotConfiguration: {
			slot: 'mock-slot',
			minimumHeight: 400,
			maximumHeight: 2000
		}
	}
};

/**
 * Plugin context as a test supplies it. `page.subPath` is optional because the
 * SDK derives it from `page.route`; a supplied value is ignored, so the
 * handle's `context` always matches what `sdk.getContext()` resolves to.
 */
export type MockPluginContext = Omit<PluginContext, 'page'> & {
	page: Omit<PageContext, 'subPath'> & Partial<Pick<PageContext, 'subPath'>>;
};

interface MockSourceWindow {
	dispatchEvent(event: Event): boolean;
}

export interface MockSdkContextOptions {
	context?: MockPluginContext;
	token?: string;
	targetOrigin?: string;
	protocolVersion?: string;
	now?: () => number;
	parentWindow?: MessageTarget;
	sourceWindow?: MockSourceWindow;
	osColorScheme?: ColorScheme;
	appShellColorScheme?: ColorScheme;
	brand?: PluginBrand;
	/**
	 * Optional App Shell stylesheet assets, keyed by id, sent on the init
	 * payload. Omit a key (or the whole option) to exercise the asset-omitted
	 * path; `sdk.assets.get(id)` then resolves `undefined` and `load(id)`
	 * resolves `{ loaded: false }`.
	 */
	assets?: Partial<Record<PluginAssetId, PluginStylesheetAsset>>;
}

export interface MockOutboundMessage {
	message: unknown;
	targetOrigin: string;
}

export interface MockSdkContextHandle {
	readonly context: PluginContext;
	readonly messages: readonly MockOutboundMessage[];
	readonly targetOrigin: string;
	/** `subPath` values the SDK sent via `navigation.setRoute`, in order, after SDK normalization. */
	readonly routeChanges: readonly string[];
	emitTokenUpdate(token: string): void;
	emitViewportChange(dimensions: ViewportUpdatePayload): void;
	emitOsColorSchemeChange(colorScheme: ColorScheme): void;
	emitThemeChange(colorScheme: ColorScheme): void;
	restore(): void;
}

const getBrowserWindow = (): Window => {
	if (typeof window === 'undefined') {
		throw new Error('mockSdkContext requires a browser-like window or explicit window mocks.');
	}

	return window;
};

const isEnvelope = (value: unknown): value is RuntimeEnvelope => {
	return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
};

/**
 * Installs a lightweight App Shell mock around the SDK's parent-window transport.
 * The returned handle can emit host events and must be restored after each test.
 */
export const mockSdkContext = (options: MockSdkContextOptions = {}): MockSdkContextHandle => {
	const browserWindow = options.parentWindow && options.sourceWindow ? null : getBrowserWindow();
	const parentWindow = options.parentWindow ?? (browserWindow?.parent as unknown as MessageTarget);
	const sourceWindow = options.sourceWindow ?? (browserWindow as unknown as MockSourceWindow);
	const targetOrigin = options.targetOrigin ?? DEFAULT_TARGET_ORIGIN;
	const protocolVersion = options.protocolVersion ?? COIP_PROTOCOL_VERSION;
	const now = options.now ?? (() => Date.now());
	const timestamp = (): string => new Date(now()).toISOString();
	const suppliedContext = options.context ?? DEFAULT_CONTEXT;
	const brand = options.brand ?? suppliedContext.brand;
	const context: PluginContext = {
		...suppliedContext,
		page: {
			...suppliedContext.page,
			subPath: extractSubPath(suppliedContext.page.route)
		},
		...(brand !== undefined ? { brand } : {})
	};
	const initPayload = {
		...suppliedContext,
		...(options.appShellColorScheme !== undefined ? { colorScheme: options.appShellColorScheme } : {}),
		...(brand !== undefined ? { brand } : {}),
		...(options.assets !== undefined ? { assets: options.assets } : {})
	};
	const messages: MockOutboundMessage[] = [];
	const originalPostMessage = parentWindow.postMessage;
	const mediaWindow = typeof window === 'undefined' ? null : window;
	const matchMediaDescriptor = mediaWindow ? Object.getOwnPropertyDescriptor(mediaWindow, 'matchMedia') : undefined;
	const hadOwnMatchMedia = mediaWindow ? Object.prototype.hasOwnProperty.call(mediaWindow, 'matchMedia') : false;
	let osColorScheme = options.osColorScheme ?? 'light';
	const mediaQueryListeners = new Set<() => void>();
	const mediaQueryList = {
		media: '(prefers-color-scheme: dark)',
		get matches(): boolean {
			return osColorScheme === 'dark';
		},
		onchange: null,
		addEventListener(_type: string, listener: () => void): void {
			mediaQueryListeners.add(listener);
		},
		removeEventListener(_type: string, listener: () => void): void {
			mediaQueryListeners.delete(listener);
		},
		addListener(listener: () => void): void {
			mediaQueryListeners.add(listener);
		},
		removeListener(listener: () => void): void {
			mediaQueryListeners.delete(listener);
		},
		dispatchEvent(): boolean {
			for (const listener of mediaQueryListeners) {
				listener();
			}
			return true;
		}
	} as unknown as MediaQueryList;
	let currentToken = options.token ?? DEFAULT_TOKEN;
	let requestSequence = 0;
	let restored = false;

	const nextRequestId = (): string => {
		requestSequence += 1;
		return `mock-sdk-${requestSequence}`;
	};

	const dispatchIncoming = (message: RuntimeEnvelope): void => {
		sourceWindow.dispatchEvent(
			new MessageEvent('message', {
				data: message,
				origin: targetOrigin
			})
		);
	};

	const dispatchRequest = (type: RuntimeRequestEnvelope['type'], payload: unknown): void => {
		dispatchIncoming({
			type,
			requestId: nextRequestId(),
			timestamp: timestamp(),
			payload
		});
	};

	const dispatchResponse = (type: RuntimeResponseEnvelope['type'], requestId: string, payload: unknown): void => {
		dispatchIncoming({
			type,
			requestId,
			timestamp: timestamp(),
			payload
		});
	};

	const enqueue = (callback: () => void): void => {
		if (typeof queueMicrotask === 'function') {
			queueMicrotask(callback);
			return;
		}

		void Promise.resolve().then(callback);
	};

	const handleOutboundMessage = (message: unknown, outboundOrigin: string): void => {
		messages.push({
			message,
			targetOrigin: outboundOrigin
		});

		if (restored || outboundOrigin !== targetOrigin || !isEnvelope(message)) {
			return;
		}

		switch (message.type) {
			case MESSAGE_TYPES.SP_PLUGIN_READY_REQ:
				enqueue(() => {
					dispatchResponse(MESSAGE_TYPES.SP_PLUGIN_READY_RES, message.requestId, {
						protocolVersion
					});
					enqueue(() => {
						dispatchRequest(MESSAGE_TYPES.SP_AUTH_TOKEN_DELIVERY_REQ, {
							token: {
								accessToken: currentToken,
								refreshInterval: 300
							}
						});
					});
				});
				break;
			case MESSAGE_TYPES.SP_AUTH_TOKEN_DELIVERY_RES:
				enqueue(() => {
					dispatchRequest(MESSAGE_TYPES.SP_PLUGIN_INIT_REQ, initPayload);
				});
				break;
			case MESSAGE_TYPES.SP_GET_CURRENT_TOKEN_REQ:
				enqueue(() => {
					dispatchResponse(MESSAGE_TYPES.SP_GET_CURRENT_TOKEN_RES, message.requestId, {
						token: {
							accessToken: currentToken,
							refreshInterval: 300
						}
					});
				});
				break;
		}
	};

	parentWindow.postMessage = handleOutboundMessage;
	if (mediaWindow) {
		Object.defineProperty(mediaWindow, 'matchMedia', {
			configurable: true,
			writable: true,
			value: () => mediaQueryList
		});
	}

	return {
		context,
		get messages(): readonly MockOutboundMessage[] {
			return [...messages];
		},
		targetOrigin,
		get routeChanges(): readonly string[] {
			return messages
				.filter(entry => entry.targetOrigin === targetOrigin)
				.map(entry => entry.message)
				.filter(isEnvelope)
				.filter(message => message.type === MESSAGE_TYPES.SP_ROUTE_CHANGE_EVT)
				.map(message => (message.payload as RouteChangePayload).subPath);
		},
		emitTokenUpdate(token: string): void {
			currentToken = token;
			dispatchIncoming({
				type: MESSAGE_TYPES.SP_TOKEN_UPDATE_EVT,
				timestamp: timestamp(),
				payload: {
					token: {
						accessToken: token,
						refreshInterval: 300
					}
				}
			});
		},
		emitViewportChange(dimensions: ViewportUpdatePayload): void {
			dispatchIncoming({
				type: MESSAGE_TYPES.SP_VIEWPORT_UPDATE_EVT,
				timestamp: timestamp(),
				payload: dimensions
			});
		},
		emitOsColorSchemeChange(colorScheme: ColorScheme): void {
			osColorScheme = colorScheme;
			mediaQueryList.dispatchEvent(new Event('change'));
		},
		emitThemeChange(colorScheme: ColorScheme): void {
			dispatchIncoming({
				type: MESSAGE_TYPES.SP_COLOR_SCHEME_UPDATE_EVT,
				timestamp: timestamp(),
				payload: { colorScheme }
			});
		},
		restore(): void {
			if (restored) {
				return;
			}

			parentWindow.postMessage = originalPostMessage;
			if (mediaWindow) {
				if (hadOwnMatchMedia && matchMediaDescriptor) {
					Object.defineProperty(mediaWindow, 'matchMedia', matchMediaDescriptor);
				} else {
					delete (mediaWindow as Partial<Window>).matchMedia;
				}
			}
			restored = true;
		}
	};
};
