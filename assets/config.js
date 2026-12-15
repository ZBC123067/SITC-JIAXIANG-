// Live API backend base URL.
// Leave empty ("") for same-origin local/self-hosted deployments.
// For GitHub Pages static frontend connected to a cloud backend, set e.g. "https://api.your-domain.com".
window.SITC_API_BASE_URL = "";

window.SITC_CLOUD_CONFIG = {
  // Optional cloud booking config (kept for backward compatibility)
  supabaseUrl: "https://YOUR_PROJECT.supabase.co",
  supabasePublishableKey: "YOUR_PUBLISHABLE_KEY",
  adminPath: "./admin.html",
  bookingFunctionName: "submit-booking"
};

window.SITC_MAP_CONFIG = {
  // CARTO basemaps API key (from https://carto.com/basemaps/apikey/).
  // Leave empty to use OpenStreetMap standard basemap with automatic offline/Mainland fallback.
  cartoApiKey: ""
};
