// Address of the Node service, for example "https://sitc.example.com". Leave it empty when that service delivers the
// pages itself. On static hosting such as GitHub Pages, an empty address hides the live search, vessel calls and
// tracking. The service must list this site in CORS_ALLOWED_ORIGINS.
window.SITC_API_BASE_URL = "";

window.SITC_CLOUD_CONFIG = {
  // Required for cloud schedules, agreement lookup and the admin sign-in.
  supabaseUrl: "https://YOUR_PROJECT.supabase.co",
  supabasePublishableKey: "YOUR_PUBLISHABLE_KEY",
  adminPath: "./admin.html"
};

window.SITC_MAP_CONFIG = {
  // CARTO basemaps API key (from https://carto.com/basemaps/apikey/).
  // Leave empty to use OpenStreetMap standard basemap (Mode B) with no watermark.
  // Set a valid CARTO API key to enable CARTO Voyager and CARTO Dark basemaps (Mode A).
  cartoApiKey: ""
};
