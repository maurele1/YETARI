// Set by the deploy pipeline; falls back to the package version for local runs.
export const API_VERSION: string = process.env.APP_VERSION ?? '0.1.0';
