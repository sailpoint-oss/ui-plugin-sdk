/**
 * Public package surface.
 * package.json maps the root export (".") to this entrypoint, so only symbols
 * re-exported from this file are part of the supported consumer API.
 * Keep implementation-specific runtime internals private to preserve
 * a plugin-facing abstraction boundary.
 */
export type {
	CapabilityFlagKey,
	ColorScheme,
	PageContext,
	PluginAssetId,
	PluginAssetLoadResult,
	PluginBrand,
	PluginConfiguration,
	PluginContext,
	PluginStylesheetAsset,
	RouteChangePayload,
	SailPointPluginSDK,
	SailPointPluginSDKConfig,
	SailPointWindowConfig,
	SlotConfiguration,
	SlotContext,
	TenantApiUrl,
	TenantContext,
	TenantProduct,
	TenantProductLicense,
	ThemeContext,
	TokenUpdatePayload,
	UserCapabilities,
	UserContext,
	ViewportUpdatePayload
} from './public/types';
export { ApiError } from './public/api.error';
export { AssetLoadError } from './public/asset.error';
export { createSDK } from './public/create-sdk';

export const VERSION = '0.0.0';
